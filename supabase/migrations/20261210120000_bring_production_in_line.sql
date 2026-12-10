-- Brings production in line with the repo. Safe to run more than once.
--
-- On 2026-12-10 a schema fingerprint of production, compared object by object
-- with a replay of the migrations, found pieces that never reached it. Most come
-- from 20260727130000_member_identity_and_social, which production got in
-- another form. create_manual_run comes from 20261009120000. Production's
-- migration history does not track repo filenames, so a file in the repo is no
-- proof that it ran there. On a database built from these migrations, every
-- statement below is a no-op except the search_path pin on secret_sell_value.

-- Live updates for reactions, trash talk and superlatives.
DO $$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['awards', 'card_comments', 'card_reactions'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = _t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', _t);
    END IF;
  END LOOP;
END
$$;

CREATE INDEX IF NOT EXISTS awards_event_idx ON public.awards (event_id);
CREATE INDEX IF NOT EXISTS card_comments_card_idx ON public.card_comments (event_participant_id, created_at);
CREATE INDEX IF NOT EXISTS card_reactions_card_idx ON public.card_reactions (event_participant_id);

-- The server already refuses a comment outside 1..280 characters; this is the
-- backstop under it. If an older row breaks the rule, this fails and nothing
-- else in the file is kept, so fix that row first.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.card_comments'::regclass AND conname = 'card_comments_body_len') THEN
    ALTER TABLE public.card_comments
      ADD CONSTRAINT card_comments_body_len CHECK (char_length(body) BETWEEN 1 AND 280);
  END IF;
END
$$;

CREATE OR REPLACE TRIGGER award_votes_updated
  BEFORE UPDATE ON public.award_votes
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

CREATE OR REPLACE TRIGGER member_codes_updated
  BEFORE UPDATE ON public.member_codes
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

-- Production has this pin and the repo did not. Keep it: a function without a
-- fixed search_path is what Supabase's linter flags.
ALTER FUNCTION public.secret_sell_value(text) SET search_path = public;

-- Manual results. The server function calls this, so without it typing in a
-- result the clock missed fails.
CREATE OR REPLACE FUNCTION public.create_manual_run(
  _event_id       uuid,
  _participant_id uuid,
  _raw_time_ms    int,
  _penalty_ms     int,
  _started_at     timestamptz,
  _finished_at    timestamptz,
  _splits         jsonb,
  _penalties      jsonb
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _run_id  uuid;
  _attempt int;
  _foreign int;
BEGIN
  -- The roster row doubles as the lock: two typed-in results for one athlete
  -- serialise here, so the attempt number below cannot be handed out twice.
  PERFORM 1 FROM public.event_participants
   WHERE event_id = _event_id AND participant_id = _participant_id
     FOR UPDATE;
  IF NOT FOUND THEN
    -- Same words the handler's roster check raises.
    RAISE EXCEPTION 'Player is not in this event';
  END IF;

  -- Every station named, in either list, must be this event's. A NULL penalty
  -- station is a penalty with no station and is fine.
  SELECT count(*) INTO _foreign FROM (
    SELECT s.station_id
      FROM jsonb_to_recordset(COALESCE(_splits, '[]'::jsonb)) AS s(station_id uuid)
    UNION
    SELECT p.station_id
      FROM jsonb_to_recordset(COALESCE(_penalties, '[]'::jsonb)) AS p(station_id uuid)
  ) AS named
  WHERE named.station_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.stations st
       WHERE st.id = named.station_id AND st.event_id = _event_id
    );
  IF _foreign > 0 THEN
    -- Same words as notInEventMessage("station") in the handler.
    RAISE EXCEPTION 'That station is not part of this event.';
  END IF;

  SELECT count(*)::int + 1 INTO _attempt FROM public.runs
   WHERE event_id = _event_id AND participant_id = _participant_id;

  INSERT INTO public.runs (
    event_id, participant_id, attempt_number, started_at, finished_at,
    raw_time_ms, paused_duration_ms, penalty_ms, status, is_official, client_key
  )
  VALUES (
    _event_id, _participant_id, _attempt, _started_at, _finished_at,
    _raw_time_ms, 0, _penalty_ms, 'official', true,
    'manual:' || gen_random_uuid()::text
  )
  RETURNING id INTO _run_id;

  -- Keys derived from the run, as the handler always derived them, so the
  -- stored values read the same as the ones already in the books.
  INSERT INTO public.splits (
    run_id, station_id, cumulative_time_ms, segment_time_ms,
    recorded_at, entry_method, client_key
  )
  SELECT _run_id, s.station_id, s.cumulative_time_ms, s.segment_time_ms,
         s.recorded_at, 'admin_manual', 'manual:' || _run_id::text || ':' || s.station_id::text
    FROM jsonb_to_recordset(COALESCE(_splits, '[]'::jsonb)) AS s(
      station_id         uuid,
      cumulative_time_ms int,
      segment_time_ms    int,
      recorded_at        timestamptz
    );

  -- WITH ORDINALITY cannot sit on jsonb_to_recordset, so the elements are
  -- numbered first and unpacked after. The index is the position the penalty
  -- arrived in, zero-based, as the handler always keyed them.
  INSERT INTO public.penalties (run_id, station_id, penalty_ms, reason, created_by, client_key)
  SELECT _run_id, p.station_id, p.penalty_ms, p.reason, 'admin',
         'manual:' || _run_id::text || ':' || (e.ord - 1)::text
    FROM jsonb_array_elements(COALESCE(_penalties, '[]'::jsonb)) WITH ORDINALITY AS e(elem, ord),
         LATERAL jsonb_to_record(e.elem) AS p(station_id uuid, penalty_ms int, reason text);

  UPDATE public.event_participants
     SET participation_status = 'finished', on_clock_since = NULL
   WHERE event_id = _event_id AND participant_id = _participant_id;

  INSERT INTO public.audit_logs (
    event_id, entity_type, entity_id, action, new_value, performed_by
  )
  VALUES (
    _event_id, 'runs', _run_id, 'manual_run_entry',
    jsonb_build_object('raw_time_ms', _raw_time_ms, 'penalty_ms', _penalty_ms),
    'admin'
  );

  RETURN _run_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_manual_run(uuid, uuid, int, int, timestamptz, timestamptz, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_manual_run(uuid, uuid, int, int, timestamptz, timestamptz, jsonb, jsonb)
  TO service_role;
