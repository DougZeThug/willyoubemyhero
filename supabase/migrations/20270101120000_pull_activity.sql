-- The server deal, not the flip, is the only source. No change to open_pack,
-- its JSON, its randomness, or any inventory table. No backfill on rollout.
CREATE SCHEMA IF NOT EXISTS pull_activity;
REVOKE ALL ON SCHEMA pull_activity FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS pull_activity.rollout (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false,
  since timestamptz,
  CHECK (NOT enabled OR since IS NOT NULL)
);
INSERT INTO pull_activity.rollout (singleton) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS pull_activity.preferences (
  participant_id uuid PRIMARY KEY REFERENCES public.participants ON DELETE CASCADE,
  -- Opting out destroys the generation. Opting back in creates a different one.
  consent uuid,
  indicator boolean NOT NULL DEFAULT true,
  notify_after timestamptz NOT NULL DEFAULT '-infinity',
  invited boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS pull_activity.links (
  generation uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id uuid NOT NULL REFERENCES public.secret_cards ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES public.participants ON DELETE CASCADE,
  UNIQUE (card_id, subject_id)
);
CREATE INDEX IF NOT EXISTS pull_links_subject ON pull_activity.links(subject_id, card_id);

-- The deal is shared within one pack. Each subject gets an unrelated random
-- receipt so two people cannot compare URLs or keys to identify a pack.
-- open_pack already holds FOR UPDATE on the collector. Do not lock the other
-- player's row here (two players drawing one another would deadlock).
CREATE TABLE IF NOT EXISTS pull_activity.moments (
  receipt uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  collector_id uuid NOT NULL REFERENCES public.participants ON DELETE CASCADE,
  happened_at timestamptz NOT NULL,
  consent uuid,
  seen boolean NOT NULL DEFAULT false,
  UNIQUE (deal_id, subject_id),
  CHECK (subject_id <> collector_id)
);
CREATE INDEX IF NOT EXISTS pull_subject_history ON pull_activity.moments(subject_id, happened_at DESC, receipt DESC);
CREATE INDEX IF NOT EXISTS pull_collector_history ON pull_activity.moments(collector_id);
CREATE INDEX IF NOT EXISTS pull_unseen ON pull_activity.moments(happened_at, subject_id) WHERE NOT seen;

CREATE TABLE IF NOT EXISTS pull_activity.slots (
  deal_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal > 0),
  roster_id uuid REFERENCES public.event_participants ON DELETE CASCADE,
  generation uuid REFERENCES pull_activity.links ON DELETE CASCADE,
  tier text,
  PRIMARY KEY (deal_id, subject_id, ordinal),
  FOREIGN KEY (deal_id, subject_id) REFERENCES pull_activity.moments(deal_id, subject_id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CHECK ((roster_id IS NULL) <> (generation IS NULL))
);
CREATE INDEX IF NOT EXISTS pull_generation_slots ON pull_activity.slots(generation);
CREATE INDEX IF NOT EXISTS pull_roster_slots ON pull_activity.slots(roster_id);

ALTER TABLE pull_activity.rollout ENABLE ROW LEVEL SECURITY;
ALTER TABLE pull_activity.preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE pull_activity.links ENABLE ROW LEVEL SECURITY;
ALTER TABLE pull_activity.moments ENABLE ROW LEVEL SECURITY;
ALTER TABLE pull_activity.slots ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE VIEW pull_activity.members AS
  SELECT p.id, p.name, p.is_collector
  FROM public.participants p
  WHERE p.active AND (
    (NOT p.is_collector AND EXISTS (
      SELECT 1 FROM public.member_codes c WHERE c.participant_id=p.id AND c.claimed_at IS NOT NULL
    )) OR (p.is_collector AND EXISTS (
      SELECT 1 FROM public.account_identities a WHERE a.participant_id=p.id
    )));
CREATE OR REPLACE VIEW pull_activity.live AS
  SELECT since FROM pull_activity.rollout WHERE enabled AND since <= now();

-- A card may have no set. An unknown non-empty set is not safe to assume public.
-- Keep the launch column late-bound like the deal RPCs. Its migration
-- can rebuild the column while the rest of the catalogue stays in place.
CREATE OR REPLACE FUNCTION pull_activity.public_cards() RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT c.id
  FROM public.secret_cards c
  WHERE c.active AND c.art_path IS NOT NULL AND public.card_is_out(c.goes_live_at)
    AND (nullif(c.collection,'') IS NULL OR EXISTS (
      SELECT 1 FROM public.secret_collections sc WHERE sc.id=c.collection AND sc.active))
    AND NOT EXISTS (SELECT 1 FROM public.party_sets s WHERE s.collection=c.collection);
$$;

-- Roster rows remain public when their event is over. A retired participant
-- does not (Drizzle 0012). Only a fresh deal requires the active event.
CREATE OR REPLACE VIEW pull_activity.prints AS
  SELECT ep.participant_id AS subject_id, ep.id AS card_id, ep.event_id, NULL::uuid AS generation
    FROM public.event_participants ep
    JOIN pull_activity.members m ON m.id=ep.participant_id AND NOT m.is_collector
  UNION ALL
  SELECT l.subject_id, l.card_id, NULL::uuid, l.generation
    FROM pull_activity.links l
    JOIN pull_activity.members m ON m.id=l.subject_id
    JOIN pull_activity.public_cards() c ON c.id=l.card_id;

CREATE OR REPLACE VIEW pull_activity.eligible AS
  SELECT DISTINCT subject_id FROM pull_activity.prints WHERE EXISTS (SELECT FROM pull_activity.live);

-- The same read-time checks protect badges, the receipt, counts and delivery.
CREATE OR REPLACE VIEW pull_activity.visible_slots AS
  SELECT m.subject_id, m.collector_id, m.deal_id, m.receipt, m.happened_at, m.seen,
         (m.happened_at AT TIME ZONE 'America/New_York')::date AS day,
         CASE WHEN m.consent=p.consent THEN nullif(btrim(c.name),'') END AS name,
         s.ordinal, s.roster_id, ep.event_id, l.card_id AS secret_id, s.tier
    FROM pull_activity.moments m
    JOIN pull_activity.slots s USING (deal_id,subject_id)
    JOIN pull_activity.live r ON m.happened_at>=r.since
    JOIN pull_activity.members c ON c.id=m.collector_id
    JOIN pull_activity.members subject ON subject.id=m.subject_id
    LEFT JOIN pull_activity.preferences p ON p.participant_id=m.collector_id
    LEFT JOIN public.event_participants ep ON ep.id=s.roster_id AND ep.participant_id=s.subject_id
    LEFT JOIN pull_activity.links l ON l.generation=s.generation AND l.subject_id=s.subject_id
    LEFT JOIN pull_activity.public_cards() card ON card.id=l.card_id
   WHERE (ep.id IS NOT NULL AND NOT subject.is_collector) OR card.id IS NOT NULL;

CREATE OR REPLACE FUNCTION pull_activity.record_deal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  _deal uuid := gen_random_uuid();
  _at timestamptz := transaction_timestamp(); -- same league day as open_pack
BEGIN
  IF NOT EXISTS (SELECT FROM pull_activity.live)
     OR NOT EXISTS (SELECT FROM pull_activity.members WHERE id=NEW.participant_id) THEN
    RETURN NEW;
  END IF;
  WITH credited AS MATERIALIZED (
    SELECT p.subject_id, slot.n, p.generation,
           CASE WHEN p.event_id IS NOT NULL THEN p.card_id END AS roster_id,
           CASE WHEN p.generation IS NOT NULL THEN slot.card->>'tier' END AS tier
      FROM jsonb_array_elements(NEW.cards) WITH ORDINALITY slot(card,n)
      JOIN pull_activity.prints p ON p.card_id=(slot.card->>'id')::uuid
     WHERE p.subject_id<>NEW.participant_id AND (
       (slot.card->>'kind'='roster' AND p.event_id=NEW.event_id
          AND EXISTS (SELECT FROM public.events e WHERE e.id=NEW.event_id AND e.active))
       OR (slot.card->>'kind'='secret' AND p.generation IS NOT NULL))
  ), written AS (
    INSERT INTO pull_activity.moments(deal_id,subject_id,collector_id,happened_at,consent)
    SELECT DISTINCT _deal, c.subject_id, NEW.participant_id, _at, pref.consent
      FROM credited c LEFT JOIN pull_activity.preferences pref ON pref.participant_id=NEW.participant_id
    RETURNING subject_id
  )
  INSERT INTO pull_activity.slots(deal_id,subject_id,ordinal,roster_id,generation,tier)
    SELECT _deal,c.subject_id,c.n,c.roster_id,c.generation,c.tier FROM credited c JOIN written USING(subject_id);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Do not turn a failed secondary write into a failed pack, or log its contents.
  RAISE WARNING 'Pull activity unavailable for one deal (%)', SQLSTATE;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER record_pull_activity
AFTER UPDATE OF cards ON public.pack_opens FOR EACH ROW
WHEN (OLD.cards IS NULL AND NEW.cards IS NOT NULL AND OLD.participant_id IS NOT NULL
      AND NEW.participant_id=OLD.participant_id AND NEW.guest_id IS NULL)
EXECUTE FUNCTION pull_activity.record_deal();

-- Retire old consent on identity loss. Links are private even while dormant.
CREATE OR REPLACE FUNCTION pull_activity.retire_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  DELETE FROM pull_activity.preferences WHERE participant_id=OLD.id;
  IF TG_OP='DELETE' THEN
    DELETE FROM pull_activity.moments WHERE subject_id=OLD.id;
  END IF;
  RETURN OLD;
END $$;
CREATE OR REPLACE TRIGGER forget_pull_identity BEFORE DELETE ON public.participants
  FOR EACH ROW EXECUTE FUNCTION pull_activity.retire_identity();
CREATE OR REPLACE TRIGGER retire_pull_identity AFTER UPDATE OF active ON public.participants
  FOR EACH ROW WHEN (OLD.active AND NOT NEW.active) EXECUTE FUNCTION pull_activity.retire_identity();

-- An old attribution must never reappear after a code or account
-- changes hands, even if another person later reclaims the same id.
CREATE OR REPLACE FUNCTION pull_activity.clear_consent() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  UPDATE pull_activity.preferences SET consent=NULL WHERE participant_id=OLD.participant_id;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER reset_pull_account AFTER DELETE OR UPDATE OF user_id,participant_id
  ON public.account_identities FOR EACH ROW EXECUTE FUNCTION pull_activity.clear_consent();
CREATE OR REPLACE TRIGGER reset_pull_code AFTER DELETE OR UPDATE OF code_hash,created_at,participant_id
  ON public.member_codes FOR EACH ROW EXECUTE FUNCTION pull_activity.clear_consent();

-- Operator-only, inside a separately verified identity consolidation. The app
-- currently implements guest handoff only. A phone or display name is not proof.
-- Preserve one credit per original slot; never move enrollment or consent.
CREATE OR REPLACE FUNCTION pull_activity.consolidate(_from uuid,_into uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  PERFORM 1 FROM public.participants WHERE id IN (_from,_into) ORDER BY id FOR UPDATE;
  IF NOT EXISTS (SELECT FROM public.participants WHERE id=_from AND is_collector AND NOT active)
     OR NOT EXISTS (SELECT FROM pull_activity.members WHERE id=_into AND NOT is_collector) THEN
    RAISE EXCEPTION 'Expected retired collector and verified player';
  END IF;
  DELETE FROM pull_activity.moments WHERE (collector_id=_from AND subject_id=_into)
                                      OR (collector_id=_into AND subject_id=_from);
  UPDATE pull_activity.moments SET collector_id=_into, consent=NULL WHERE collector_id=_from;
  -- The destination may have been linked only after the deal. Repoint
  -- historical slots to its surviving approval before the old link cascades.
  -- Only an existing credit for the very same deal and slot is a duplicate.
  UPDATE pull_activity.slots s SET generation=b.generation
    FROM pull_activity.links a JOIN pull_activity.links b ON a.card_id=b.card_id
    WHERE a.subject_id=_from AND b.subject_id=_into AND s.generation=a.generation
      AND NOT EXISTS (
        SELECT FROM pull_activity.slots d
        WHERE d.deal_id=s.deal_id AND d.subject_id=_into AND d.ordinal=s.ordinal);
  DELETE FROM pull_activity.links a USING pull_activity.links b
    WHERE a.subject_id=_from AND b.subject_id=_into AND a.card_id=b.card_id;
  UPDATE pull_activity.links SET subject_id=_into WHERE subject_id=_from;
  -- A team pack can contain both a roster print and an approved special.
  UPDATE pull_activity.slots s SET subject_id=_into
    WHERE s.subject_id=_from AND EXISTS (
      SELECT FROM pull_activity.moments m WHERE m.subject_id=_into AND m.deal_id=s.deal_id);
  DELETE FROM pull_activity.moments a USING pull_activity.moments b
    WHERE a.subject_id=_from AND b.subject_id=_into AND a.deal_id=b.deal_id;
  UPDATE pull_activity.moments SET subject_id=_into, receipt=gen_random_uuid(), seen=true
    WHERE subject_id=_from;
END $$;

-- This aggregate uses the card_pulls projection of current positive copies.
-- The UNION deduplicates a holder across all seasons, prints and secret copies.
CREATE OR REPLACE FUNCTION pull_activity.holders(_me uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT count(*) FROM (
    SELECT cp.participant_id AS id
      FROM pull_activity.prints p JOIN public.card_pulls cp ON cp.event_participant_id=p.card_id
     WHERE p.subject_id=_me AND p.event_id IS NOT NULL AND cp.pull_count>0
    UNION
    SELECT sp.participant_id
      FROM pull_activity.prints p JOIN public.secret_card_pulls sp ON sp.secret_card_id=p.card_id
     WHERE p.subject_id=_me AND p.generation IS NOT NULL
  ) h JOIN pull_activity.members m USING(id) WHERE h.id<>_me;
$$;

CREATE OR REPLACE FUNCTION public.pull_summary(_me uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET timezone='America/New_York' AS $$
  WITH profile AS (
    SELECT m.id, p.consent IS NOT NULL AS sharing, coalesce(p.indicator,true) AS indicator,
           coalesce(p.notify_after,'-infinity') AS notify_after
      FROM pull_activity.members m
      LEFT JOIN pull_activity.preferences p ON p.participant_id=m.id
     WHERE m.id=_me AND EXISTS (SELECT FROM pull_activity.live)
  ), facts AS MATERIALIZED (
    SELECT s.day, s.name, s.receipt, s.happened_at,
           p.indicator AND NOT s.seen AND s.happened_at>p.notify_after AS unread
      FROM profile p JOIN pull_activity.visible_slots s ON s.subject_id=p.id
  ), latest AS (
    -- After the first page is read, preview the newest remaining unread
    -- moment, never an invented anonymous version of the one just read.
    SELECT day, CASE WHEN unread THEN name END AS name, count(*) AS count FROM facts
    GROUP BY receipt,happened_at,day,name,unread
    ORDER BY unread DESC,happened_at DESC,receipt DESC LIMIT 1
  )
  SELECT jsonb_build_object(
    'eligible',EXISTS (SELECT FROM pull_activity.eligible WHERE subject_id=_me),
    'showName',p.sharing,'indicator',p.indicator,
    'unread',EXISTS (SELECT FROM facts WHERE unread),
    'today',current_date,
    'latest',(SELECT to_jsonb(l) FROM latest l),
    'week',(SELECT count(*) FROM facts WHERE day BETWEEN current_date-6 AND current_date)
  ) FROM profile p;
$$;

-- Opaque, subject-scoped receipt keys. A cursor anchors time without disclosing
-- time of day. A vanished cursor fails closed instead of restarting the list.
CREATE OR REPLACE FUNCTION public.pull_history(_me uuid, _cursor uuid, _head uuid, _one uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog SET timezone='America/New_York' AS $$
DECLARE
  _anchor uuid := coalesce(_one,_cursor,_head);
  _time timestamptz;
  _result jsonb;
BEGIN
  IF NOT EXISTS (SELECT FROM pull_activity.eligible WHERE subject_id=_me) THEN RETURN NULL; END IF;
  IF _anchor IS NOT NULL THEN
    SELECT happened_at INTO _time FROM pull_activity.moments WHERE subject_id=_me AND receipt=_anchor;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid pull receipt'; END IF;
  END IF;
  WITH facts AS MATERIALIZED (
    SELECT v.*, own.edition, own.pull_count, held.secret_card_id AS owned
      FROM pull_activity.visible_slots v
      LEFT JOIN public.card_pulls own ON own.participant_id=_me
           AND own.event_participant_id=v.roster_id AND own.pull_count>0
      LEFT JOIN public.secret_card_pulls held ON held.participant_id=_me
           AND held.secret_card_id=v.secret_id AND NOT held.is_duplicate
     WHERE v.subject_id=_me AND (_one IS NULL OR v.receipt=_one)
  ), page AS MATERIALIZED (
    SELECT receipt,happened_at,name,day,seen,count(*) AS count,
           coalesce(jsonb_agg(CASE
             WHEN edition IS NOT NULL THEN jsonb_build_object(
               'kind','roster','id',roster_id,'eventId',event_id,'edition',edition,'count',pull_count)
             WHEN owned IS NOT NULL THEN jsonb_build_object('kind','secret','id',owned)
           END ORDER BY ordinal) FILTER (WHERE edition IS NOT NULL OR owned IS NOT NULL),'[]') AS cards
      FROM facts
     WHERE _anchor IS NULL OR (happened_at,receipt)<(_time,_anchor)
        OR (_cursor IS NULL AND receipt=_anchor)
     GROUP BY receipt,happened_at,name,day,seen
     ORDER BY happened_at DESC,receipt DESC LIMIT 4
  ), shown AS (SELECT * FROM page ORDER BY happened_at DESC,receipt DESC LIMIT 3)
  SELECT jsonb_build_object(
    'since',(SELECT since::date FROM pull_activity.live),
    'today',current_date,
    'total',count(*),'collectors',count(DISTINCT collector_id),
    'holders',pull_activity.holders(_me),
    'week',count(*) FILTER (WHERE day BETWEEN current_date-6 AND current_date),
    'best',(SELECT jsonb_build_object('id',owned,'tier',tier) FROM facts
      WHERE owned IS NOT NULL AND public.secret_tier_rank(tier)<99
      ORDER BY public.secret_tier_rank(tier) LIMIT 1),
    'moments',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'key',receipt,'day',day,'name',name,'count',count,'seen',seen,'cards',cards)
      ORDER BY happened_at DESC,receipt DESC) FROM shown),'[]'),
    'next',CASE WHEN (SELECT count(*) FROM page)>3
        THEN (SELECT receipt FROM shown ORDER BY happened_at,receipt LIMIT 1) END
  ) INTO _result FROM facts;
  RETURN _result;
END $$;

CREATE OR REPLACE FUNCTION public.pull_change(_me uuid, _action text, _value boolean, _receipts uuid[])
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM pull_activity.members WHERE id=_me)
     OR NOT EXISTS (SELECT FROM pull_activity.live) THEN RETURN false; END IF;
  IF _action='invite' THEN
    INSERT INTO pull_activity.preferences(participant_id,invited) VALUES(_me,true)
      ON CONFLICT (participant_id) DO UPDATE SET invited=true
        WHERE NOT pull_activity.preferences.invited AND pull_activity.preferences.consent IS NULL;
    RETURN FOUND;
  ELSIF _action='showName' AND _value IS NOT NULL THEN
    INSERT INTO pull_activity.preferences(participant_id,consent)
      VALUES(_me,CASE WHEN _value THEN gen_random_uuid() END)
      ON CONFLICT (participant_id) DO UPDATE SET consent=excluded.consent
        WHERE (pull_activity.preferences.consent IS NOT NULL) IS DISTINCT FROM _value;
  ELSIF NOT EXISTS (SELECT FROM pull_activity.eligible WHERE subject_id=_me) THEN
    RETURN false;
  ELSIF _action='indicator' AND _value IS NOT NULL THEN
    INSERT INTO pull_activity.preferences(participant_id,indicator) VALUES(_me,_value)
      ON CONFLICT (participant_id) DO UPDATE SET indicator=_value,notify_after=clock_timestamp()
        WHERE pull_activity.preferences.indicator IS DISTINCT FROM _value;
  ELSIF _action='seen' AND cardinality(_receipts) BETWEEN 1 AND 30 THEN
    UPDATE pull_activity.moments m SET seen=true
     WHERE m.subject_id=_me AND NOT m.seen AND m.receipt=ANY(_receipts)
       AND EXISTS (SELECT FROM pull_activity.visible_slots s WHERE s.subject_id=_me AND s.receipt=m.receipt);
  ELSE
    RAISE EXCEPTION 'Invalid pull change';
  END IF;
  RETURN true;
END $$;

-- Approval is separate from the card's freely editable search words. Deleting
-- a generation cascades to its slots. Re-adding cannot revive a mistaken credit.
CREATE OR REPLACE FUNCTION public.pull_subjects() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object(
    'people',coalesce((SELECT jsonb_agg(jsonb_build_object(
       'id',id,'name',name,'collector',is_collector) ORDER BY name,id) FROM pull_activity.members),'[]'),
    'links',coalesce((SELECT jsonb_agg(jsonb_build_object(
       'cardId',card_id,'subjectId',subject_id,'generation',generation)) FROM pull_activity.links),'[]'));
$$;
CREATE OR REPLACE FUNCTION public.pull_link(_card uuid,_ids uuid[],_expected uuid[],_approved boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  _current uuid[];
BEGIN
  PERFORM 1 FROM public.secret_cards WHERE id=_card FOR UPDATE;
  IF NOT FOUND OR _ids IS NULL OR cardinality(_ids)>50 THEN RAISE EXCEPTION 'Invalid card'; END IF;
  SELECT coalesce(array_agg(generation),'{}') INTO _current FROM pull_activity.links WHERE card_id=_card;
  IF _expected IS NULL OR NOT (_current @> _expected AND _expected @> _current) THEN
    RAISE EXCEPTION 'Links changed. Refresh and check again.';
  END IF;
  IF cardinality(_ids)>0 AND (_approved IS NOT true
     OR NOT EXISTS (SELECT FROM pull_activity.public_cards() WHERE id=_card)
     OR EXISTS (SELECT FROM unnest(_ids) x WHERE NOT EXISTS (SELECT FROM pull_activity.members m WHERE m.id=x)))
    THEN RAISE EXCEPTION 'Only verified members on public cards can be linked'; END IF;
  DELETE FROM pull_activity.links WHERE card_id=_card AND NOT (subject_id=ANY(_ids));
  INSERT INTO pull_activity.links(card_id,subject_id) SELECT DISTINCT _card,x FROM unnest(_ids) x
    ON CONFLICT (card_id,subject_id) DO NOTHING;
  RETURN true;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA pull_activity FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA pull_activity FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pull_summary(uuid), public.pull_history(uuid,uuid,uuid,uuid),
  public.pull_change(uuid,text,boolean,uuid[]), public.pull_subjects(), public.pull_link(uuid,uuid[],uuid[],boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pull_summary(uuid), public.pull_history(uuid,uuid,uuid,uuid),
  public.pull_change(uuid,text,boolean,uuid[]), public.pull_subjects(), public.pull_link(uuid,uuid[],uuid[],boolean)
  TO service_role;
