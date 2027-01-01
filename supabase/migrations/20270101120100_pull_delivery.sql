-- No pack trigger here. The scheduler consumes committed, still-visible moments.
-- A per-member lock and cutoff survive the deletion of every device. Neither
-- a vacated account link nor a just-rotated code can authorize a late request.
CREATE TABLE IF NOT EXISTS pull_activity.device_authority (
  subject_id uuid PRIMARY KEY REFERENCES public.participants(id) ON DELETE CASCADE,
  changed_at timestamptz NOT NULL DEFAULT '-infinity'
);
ALTER TABLE pull_activity.device_authority ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pull_activity.device_authority FROM public, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS pull_activity.devices (
  installation text PRIMARY KEY CHECK (installation ~ '^[0-9a-f]{64}$'),
  subject_id uuid NOT NULL REFERENCES public.participants(id) ON DELETE CASCADE,
  alias text NOT NULL UNIQUE CHECK (alias ~ '^pull_[0-9a-f]{64}$'),
  subscription text NOT NULL UNIQUE CHECK (subscription ~ '^[0-9a-f]{64}$'),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  enrolled_at timestamptz,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS pull_device_subject ON pull_activity.devices(subject_id);

-- A receipt survives opt-out, re-enrollment and loss of every phone.
CREATE TABLE IF NOT EXISTS pull_activity.digests (
  subject_id uuid NOT NULL REFERENCES public.participants(id) ON DELETE CASCADE,
  league_day date NOT NULL,
  cutoff timestamptz NOT NULL,
  PRIMARY KEY(subject_id, league_day)
);

CREATE TABLE IF NOT EXISTS pull_activity.deliveries (
  subject_id uuid NOT NULL,
  league_day date NOT NULL,
  alias text NOT NULL REFERENCES pull_activity.devices(alias) ON DELETE CASCADE,
  PRIMARY KEY(subject_id, league_day, alias),
  FOREIGN KEY(subject_id, league_day) REFERENCES pull_activity.digests ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'ready'
    CHECK (state IN ('ready','leased','unknown','accepted','failed','skipped')),
  lease uuid UNIQUE,
  due timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS pull_delivery_due ON pull_activity.deliveries(due)
  WHERE state IN ('ready','leased');

ALTER TABLE pull_activity.devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE pull_activity.digests ENABLE ROW LEVEL SECURITY;
ALTER TABLE pull_activity.deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pull_activity.devices, pull_activity.digests, pull_activity.deliveries
  FROM public, anon, authenticated, service_role;

-- Account links and code authority cannot move a subscription with the collection.
CREATE OR REPLACE FUNCTION pull_activity.invalidate_device()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  previous_id uuid;
  next_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'participants' THEN
    previous_id := OLD.id;
  ELSE
    IF TG_OP <> 'INSERT' THEN previous_id := OLD.participant_id; END IF;
    IF TG_OP <> 'DELETE' THEN next_id := NEW.participant_id; END IF;
  END IF;
  -- Lock both ends of a move in stable order. During a cascading delete
  -- the parent may already be gone and must not be re-created.
  INSERT INTO pull_activity.device_authority(subject_id, changed_at)
    SELECT id, clock_timestamp() FROM public.participants
      WHERE id IN (previous_id, next_id) ORDER BY id
    ON CONFLICT(subject_id) DO UPDATE SET changed_at = clock_timestamp();
  DELETE FROM pull_activity.devices WHERE subject_id IN (previous_id, next_id);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pull_activity.invalidate_device() FROM public, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER pull_device_member
  AFTER UPDATE OF active, is_collector ON public.participants
  FOR EACH ROW WHEN (OLD.active IS DISTINCT FROM NEW.active OR OLD.is_collector IS DISTINCT FROM NEW.is_collector)
  EXECUTE FUNCTION pull_activity.invalidate_device();
CREATE OR REPLACE TRIGGER pull_device_account
  AFTER INSERT OR DELETE OR UPDATE OF user_id, participant_id ON public.account_identities
  FOR EACH ROW EXECUTE FUNCTION pull_activity.invalidate_device();
CREATE OR REPLACE TRIGGER pull_device_code
  AFTER INSERT OR DELETE OR UPDATE OF created_at, participant_id, code_hash ON public.member_codes
  FOR EACH ROW EXECUTE FUNCTION pull_activity.invalidate_device();

-- installation is the SHA-256 of a revocation capability, never the provider id.
-- The service verifies the session, generates the alias and verifies the binding.
CREATE OR REPLACE FUNCTION public.pull_device(
  p_action text, p_installation text, p_participant uuid, p_expiry timestamptz,
  p_alias text, p_subscription text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  d pull_activity.devices;
  t timestamptz;
  changed timestamptz;
BEGIN
  IF p_action = 'revoke' THEN
    DELETE FROM pull_activity.devices
      WHERE installation = p_installation AND (p_alias IS NULL OR alias = p_alias);
    RETURN '{"status":"off"}';
  END IF;
  -- Bootstrap members present before rollout. Serialize start and confirm
  -- with the rotation trigger even when no installation exists yet.
  IF p_action = 'start' THEN
    -- The account attach path locks participants first. Take the same
    -- parent lock order before inserting either foreign key.
    INSERT INTO pull_activity.device_authority(subject_id)
      SELECT id FROM public.participants WHERE id = p_participant FOR KEY SHARE
      ON CONFLICT DO NOTHING;
  END IF;
  SELECT changed_at INTO changed FROM pull_activity.device_authority
    WHERE subject_id = p_participant FOR UPDATE;
  t := clock_timestamp();
  IF p_expiry IS NULL OR p_expiry <= t
    OR (p_action = 'start' AND changed IS NULL)
    OR changed > p_expiry - interval '2160 hours' OR NOT EXISTS (
    SELECT 1 FROM pull_activity.eligible WHERE subject_id = p_participant
  ) OR EXISTS (
    SELECT 1 FROM public.member_codes WHERE participant_id = p_participant
      AND created_at > p_expiry - interval '2160 hours'
  ) THEN
    RETURN '{"status":"unavailable"}';
  END IF;

  IF p_action = 'start' THEN
    DELETE FROM pull_activity.devices
      WHERE installation = p_installation;
    INSERT INTO pull_activity.devices (installation, subject_id, alias, subscription, expires_at)
      VALUES(p_installation, p_participant, p_alias, p_subscription, least(p_expiry, t + interval '30 days'))
      ON CONFLICT (subscription) DO NOTHING;
    IF NOT FOUND THEN RETURN '{"status":"off"}'; END IF;
    RETURN jsonb_build_object('status','pending','alias',p_alias);
  END IF;

  SELECT * INTO d FROM pull_activity.devices WHERE installation = p_installation
    AND subject_id = p_participant AND subscription = p_subscription AND expires_at > t
    AND (enrolled_at IS NOT NULL OR requested_at > t - interval '5 minutes') FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"status":"off"}'; END IF;

  IF p_action = 'lookup' THEN
    RETURN jsonb_build_object('status',CASE WHEN d.enrolled_at IS NULL THEN 'pending' ELSE 'on' END,
      'alias',d.alias);
  END IF;
  IF p_action = 'confirm' AND p_alias = d.alias THEN
    UPDATE pull_activity.devices SET enrolled_at = coalesce(enrolled_at, t)
      WHERE alias = d.alias;
    RETURN '{"status":"on"}';
  END IF;
  RETURN '{"status":"off"}';
END $$;

-- Only the owner (including local DB tests) can pass a clock. A grace period
-- crossing 21:00 is due the following morning. After a digest, later daytime
-- activity remains in-app only. A 24-hour elapsed-time cap also applies at DST.
CREATE OR REPLACE FUNCTION pull_activity.dispatch(
  p_action text, p_lease uuid, p_result text, t timestamptz
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  local_now timestamp := t AT TIME ZONE 'America/New_York';
  today date := local_now::date;
  awake boolean := local_now::time >= time '09:00' AND local_now::time < time '21:00';
  opening timestamptz := ((today - 1) + time '20:45') AT TIME ZONE 'America/New_York';
  job pull_activity.deliveries;
  binding pull_activity.devices;
BEGIN
  IF p_action = 'claim' THEN
    DELETE FROM pull_activity.devices WHERE expires_at <= t
      OR (enrolled_at IS NULL AND requested_at <= t - interval '5 minutes');
    DELETE FROM pull_activity.digests WHERE league_day < today - 2;
    IF NOT awake THEN RETURN '{}'; END IF;

    -- A single transaction elects the digest and freezes its target set.
    WITH targets AS MATERIALIZED (
      SELECT d.subject_id, d.alias
      FROM pull_activity.devices d JOIN pull_activity.eligible e USING(subject_id)
      WHERE d.enrolled_at IS NOT NULL AND d.expires_at > t
        AND NOT EXISTS (SELECT 1 FROM pull_activity.digests g
          WHERE g.subject_id = d.subject_id AND g.league_day = today)
        AND EXISTS (
          SELECT 1 FROM pull_activity.visible_slots s
          WHERE s.subject_id = d.subject_id AND NOT s.seen
            AND s.happened_at >= opening AND s.happened_at > t - interval '24 hours'
            AND s.happened_at > d.enrolled_at AND s.happened_at <= t - interval '15 minutes'
        )
    ), made AS (
      INSERT INTO pull_activity.digests(subject_id, league_day, cutoff)
        SELECT DISTINCT x.subject_id, today, t FROM targets x ORDER BY x.subject_id
        ON CONFLICT DO NOTHING RETURNING subject_id
    )
    INSERT INTO pull_activity.deliveries(subject_id, league_day, alias, due)
      SELECT DISTINCT subject_id, today, x.alias, t FROM targets x JOIN made USING(subject_id);

    SELECT * INTO job FROM pull_activity.deliveries
      WHERE league_day = today AND state IN ('ready','leased') AND due <= t
      ORDER BY due, alias LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN '{}'; END IF;
    UPDATE pull_activity.deliveries SET state = 'leased', lease = gen_random_uuid(),
      due = t + interval '2 minutes', attempts = attempts + 1
      WHERE alias = job.alias AND league_day = today RETURNING * INTO job;
    SELECT * INTO binding FROM pull_activity.devices WHERE alias = job.alias;
    RETURN jsonb_build_object('lease',job.lease,'alias',job.alias,'subscription',binding.subscription);
  END IF;

  SELECT * INTO job FROM pull_activity.deliveries WHERE lease = p_lease FOR UPDATE;
  IF NOT FOUND THEN RETURN '{}'; END IF;
  IF p_action = 'prepare' AND job.state = 'leased' AND job.due > t THEN
    IF awake AND job.league_day = today AND EXISTS (
      SELECT 1 FROM pull_activity.devices d
      JOIN pull_activity.eligible e USING(subject_id)
      JOIN pull_activity.visible_slots s USING(subject_id)
      JOIN pull_activity.digests g USING(subject_id)
      WHERE d.alias = job.alias AND d.subject_id = job.subject_id AND d.expires_at > t
        AND g.league_day = today AND NOT s.seen AND s.happened_at > d.enrolled_at
        AND s.happened_at >= opening AND s.happened_at > t - interval '24 hours'
        AND s.happened_at <= g.cutoff - interval '15 minutes'
    ) THEN
      -- Commit before I/O. A crash after this point has an ambiguous result:
      -- never recycle it on a lease timeout (Progressier gives no dedup key).
      UPDATE pull_activity.deliveries SET state = 'unknown' WHERE lease = p_lease;
      RETURN jsonb_build_object('alias',job.alias);
    END IF;
    UPDATE pull_activity.deliveries SET state = 'skipped', lease = NULL WHERE lease = p_lease;
  ELSIF p_action = 'finish' THEN
    IF p_result = 'revoked' AND job.state = 'leased' THEN
      DELETE FROM pull_activity.devices WHERE alias = job.alias;
    ELSIF (job.state = 'unknown' AND p_result IN ('accepted','failed','limited','unknown'))
       OR (job.state = 'leased' AND p_result = 'unverified') THEN
      UPDATE pull_activity.deliveries SET
        state = CASE
          WHEN p_result IN ('limited','unverified') AND attempts < 3 THEN 'ready'
          WHEN p_result IN ('accepted','unknown') THEN p_result ELSE 'failed' END,
        lease = NULL, due = t + CASE WHEN attempts = 1 THEN interval '5 minutes' ELSE interval '20 minutes' END
        WHERE lease = p_lease;
    END IF;
  END IF;
  RETURN '{}';
END $$;
REVOKE ALL ON FUNCTION pull_activity.dispatch(text,uuid,text,timestamptz)
  FROM public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.pull_dispatch(p_action text, p_lease uuid, p_result text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT pull_activity.dispatch(p_action, p_lease, p_result, clock_timestamp())
$$;
REVOKE ALL ON FUNCTION public.pull_device(text,text,uuid,timestamptz,text,text),
  public.pull_dispatch(text,uuid,text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pull_device(text,text,uuid,timestamptz,text,text),
  public.pull_dispatch(text,uuid,text) TO service_role;
