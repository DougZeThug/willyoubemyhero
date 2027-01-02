-- A member can publish one proven sentence. No stage-one receipts or preferences,
-- backfill, media, or calls to a provider. Lovable applies the Drizzle journal.
CREATE SCHEMA IF NOT EXISTS community;
REVOKE ALL ON SCHEMA community FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS community.rollout (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  enabled boolean NOT NULL DEFAULT false,
  since timestamptz,
  reactions boolean NOT NULL DEFAULT false,
  trades boolean NOT NULL DEFAULT false,
  pilot uuid[], -- NULL for all verified members, empty for nobody
  audience uuid NOT NULL DEFAULT gen_random_uuid(),
  CHECK(NOT enabled OR since IS NOT NULL)
);
INSERT INTO community.rollout(singleton) VALUES(true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS community.approvals (
  collection text PRIMARY KEY CHECK(collection <> ''),
  label text CHECK(length(label) BETWEEN 1 AND 80 AND label=btrim(label) AND label !~ '[[:cntrl:]]'),
  hero boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS community.retired (
  actor uuid PRIMARY KEY REFERENCES public.participants ON DELETE CASCADE,
  cutover timestamptz NOT NULL, verify_account boolean NOT NULL
);
CREATE TABLE IF NOT EXISTS community.preferences (
  actor uuid PRIMARY KEY REFERENCES public.participants ON DELETE CASCADE,
  audience uuid NOT NULL, version integer NOT NULL, consent uuid, saved_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS community.limits (
  actor uuid PRIMARY KEY REFERENCES public.participants ON DELETE CASCADE,
  began timestamptz NOT NULL, attempts integer NOT NULL
);

-- An unposted invitation expires at the next local midnight. Only its publication
-- starts the seven-date window. A hidden source still consumes its unique slot.
CREATE TABLE IF NOT EXISTS community.stories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audience uuid NOT NULL,
  actor uuid NOT NULL REFERENCES public.participants ON DELETE CASCADE,
  partner uuid REFERENCES public.participants ON DELETE CASCADE,
  consent uuid, partner_consent uuid,
  event_id uuid, day date NOT NULL,
  kind text NOT NULL CHECK(kind IN ('set','mythic','legendary','hero','trade')),
  pull_id uuid UNIQUE, trade_id uuid UNIQUE,
  source_digest bytea NOT NULL, secrets uuid[] NOT NULL, roster uuid[] NOT NULL,
  collection text, preview uuid UNIQUE, wording bytea,
  captured_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz,
  expires_at timestamptz NOT NULL,
  hidden text CHECK(hidden IN ('removed','safety','retired','consent','source','rollout')),
  CHECK(CASE WHEN kind='trade' THEN partner IS NOT NULL AND partner<>actor
    AND trade_id IS NOT NULL AND pull_id IS NULL AND (hidden IS NOT NULL OR (consent IS NOT NULL AND partner_consent IS NOT NULL))
    ELSE partner IS NULL AND trade_id IS NULL AND pull_id IS NOT NULL END)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pack ON community.stories(actor,day) WHERE partner IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS one_swap ON community.stories(least(actor,partner),greatest(actor,partner),day)
  WHERE partner IS NOT NULL;
CREATE INDEX IF NOT EXISTS community_order ON community.stories(published_at DESC,id DESC) WHERE hidden IS NULL;
CREATE INDEX IF NOT EXISTS community_author ON community.stories(actor,day);
CREATE INDEX IF NOT EXISTS community_partner ON community.stories(partner,day);
CREATE INDEX IF NOT EXISTS community_expiry ON community.stories(expires_at);

-- A null choice keeps the version until the story dies. A delayed phone cannot
-- create the row again at version zero after a successful withdrawal.
CREATE TABLE IF NOT EXISTS community.reactions (
  story uuid REFERENCES community.stories ON DELETE CASCADE,
  actor uuid REFERENCES public.participants ON DELETE CASCADE,
  choice text CHECK(choice IN ('cheer','frame','sign')),
  version integer NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(story,actor)
);
CREATE INDEX IF NOT EXISTS community_reactor ON community.reactions(actor);
-- Keep positions independently of stories, including withdrawn anchors. Identical
-- refreshes reuse a position, so repeated reads cannot grow storage without bound.
CREATE TABLE IF NOT EXISTS community.positions (
  token uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor uuid NOT NULL REFERENCES public.participants ON DELETE CASCADE,
  scope uuid NOT NULL, is_head boolean NOT NULL, stamp timestamptz NOT NULL, story uuid NOT NULL,
  expires_at timestamptz NOT NULL, UNIQUE(actor,scope,is_head,stamp,story)
);
CREATE INDEX IF NOT EXISTS position_expiry ON community.positions(expires_at);
ALTER TABLE community.rollout ENABLE ROW LEVEL SECURITY;
ALTER TABLE community.approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE community.retired ENABLE ROW LEVEL SECURITY;
ALTER TABLE community.preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE community.limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE community.stories ENABLE ROW LEVEL SECURITY;
ALTER TABLE community.reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE community.positions ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION community.midnight(_day date) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT _day::timestamp AT TIME ZONE 'America/New_York';
$$;
CREATE OR REPLACE FUNCTION community.digest(_value text) RETURNS bytea
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
  SELECT sha256(convert_to(_value,'UTF8'));
$$;
CREATE OR REPLACE VIEW community.current_event AS
  SELECT e.id, NOT ('trade'=ANY(e.nav_hidden)) AND e.status<>'archived'
    AND NOT EXISTS(SELECT FROM public.event_archive_snapshots a WHERE a.event_id=e.id) AS trade_open
  FROM public.events e WHERE e.active ORDER BY e.year DESC LIMIT 1;

CREATE OR REPLACE VIEW community.members AS
  SELECT m.id, btrim(m.name) AS name, coalesce(t.cutover,'-infinity') AS cutover,
    r.enabled AND r.since<=now() AND (r.pilot IS NULL OR m.id=ANY(r.pilot)) AS live,
    r.audience, r.reactions, r.trades AND coalesce(e.trade_open,false) AS trades,
    p.consent, p.saved_at, p.version, e.id AS event_id
  FROM pull_activity.members m CROSS JOIN community.rollout r
  LEFT JOIN community.current_event e ON true
  LEFT JOIN community.retired t ON t.actor=m.id
  LEFT JOIN community.preferences p ON p.actor=m.id AND p.audience=r.audience;

CREATE OR REPLACE FUNCTION community.headline(_kind text,_name text,_partner text,_label text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT CASE WHEN _name<>'' AND _name !~ '[[:cntrl:]]' THEN _name || CASE _kind
    WHEN 'set' THEN ' completed the '||_label||' set.'
    WHEN 'mythic' THEN ' pulled a Mythic.'
    WHEN 'legendary' THEN ' pulled a Legendary.'
    WHEN 'hero' THEN ' found a Hero Art card.'
    WHEN 'trade' THEN CASE WHEN _partner<>'' AND _partner !~ '[[:cntrl:]]'
      THEN ' and '||_partner||' traded cards.' END
  END END;
$$;

-- Order and multiplicity of references do not convey any additional rights.
-- An unknown slot vetoes the entire source. Nothing here depends on a held copy.
CREATE OR REPLACE FUNCTION community.safe(_event uuid,_secrets uuid[],_roster uuid[],_trade boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT (_event IS NULL OR EXISTS (SELECT FROM community.current_event e
    WHERE e.id=_event AND (NOT _trade OR e.trade_open)))
  AND NOT EXISTS (
    SELECT FROM unnest(_roster) x WHERE NOT EXISTS (
      SELECT FROM public.event_participants ep JOIN public.participants p ON p.id=ep.participant_id
      WHERE ep.id=x AND ep.event_id=_event AND p.active AND NOT p.is_collector))
  AND NOT EXISTS (
    SELECT FROM unnest(_secrets) x WHERE NOT EXISTS (
      SELECT FROM pull_activity.public_cards() ok JOIN public.secret_cards c ON c.id=ok.id
      WHERE ok.id=x AND (_trade OR c.weight>0) AND nullif(btrim(c.art_path),'') IS NOT NULL));
$$;

-- The original NULL -> cards transition only. The participant lock is already
-- held by open_pack. Never acquire a depicted person's lock here.
CREATE OR REPLACE FUNCTION community.capture_pack() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog SET timezone='America/New_York' AS $$
DECLARE
  _audience uuid;
  _winner record;
  _secrets uuid[];
  _roster uuid[];
BEGIN
  IF NOT EXISTS(SELECT FROM community.rollout WHERE enabled AND since<=now())
     OR NEW.opened_on<>current_date OR NEW.created_at<>now() OR NEW.card_count<=0
     OR cardinality(NEW.late_pull_ids)>0 OR NEW.card_count<>jsonb_array_length(NEW.cards)
    THEN RETURN NEW; END IF;
  SELECT audience INTO _audience FROM community.members WHERE id=NEW.participant_id AND live;
  IF NOT FOUND THEN RETURN NEW; END IF;
  -- Check the mint while it still exists. Promotion can already have changed
  -- is_duplicate, so the original duplicate flag comes from the deal.
  WITH slots AS (
    SELECT s->>'kind' AS kind,(s->>'id')::uuid AS id,s
      FROM jsonb_array_elements(NEW.cards) s
  )
  SELECT ARRAY(SELECT id FROM slots WHERE kind='secret'),
         ARRAY(SELECT id FROM slots WHERE kind='roster') INTO _secrets,_roster
    WHERE NOT EXISTS(SELECT FROM slots WHERE (CASE kind
      WHEN 'roster' THEN s ?& ARRAY['edition','editionBefore','heldBefore']
        AND jsonb_typeof(s->'heldBefore')='number' AND NOT (s ? 'adopted') AND s->>'edition' IN
        ('standard','bronze','silver','gold','platinum')
      WHEN 'secret' THEN jsonb_typeof(s->'duplicate')='boolean'
        AND jsonb_typeof(s->'tierBefore') IN ('null','string')
        AND (s->'completedCollection'='null'::jsonb OR
          (jsonb_typeof(s->'completedCollection')='object'
           AND jsonb_typeof(s#>'{completedCollection,collection}')='string'))
        AND s->>'tier' IN
        ('mythic','legendary','epic','rare','common') AND EXISTS (
          SELECT FROM public.secret_card_pulls sp WHERE sp.id=(s->>'pullId')::uuid
            AND sp.secret_card_id=slots.id AND sp.participant_id=NEW.participant_id
            AND sp.pulled_on=current_date AND sp.created_at=now() AND NOT sp.granted
            AND sp.event_id IS NOT DISTINCT FROM NEW.event_id AND sp.tier=s->>'tier')
    END) IS NOT TRUE)
    AND (SELECT count(DISTINCT id) FROM slots)=NEW.card_count;
  IF NOT FOUND OR cardinality(_secrets)=0 OR NOT community.safe(NEW.event_id,_secrets,_roster,false)
    THEN RETURN NEW; END IF;

  WITH prizes AS (
    SELECT (s->>'pullId')::uuid AS pull_id, c.collection, n,
      CASE WHEN a.label IS NOT NULL AND s->'duplicate'='false'::jsonb
        AND s#>>'{completedCollection,collection}'=c.collection
        AND EXISTS(SELECT FROM public.collection_trophies t WHERE t.participant_id=NEW.participant_id
          AND t.collection_id=c.collection AND t.completed_on=NEW.opened_on AND t.created_at=now() AND t.via='pull')
        THEN 'set'
        WHEN s->>'tier' IN ('mythic','legendary') THEN s->>'tier'
        WHEN a.hero AND s->'duplicate'='false'::jsonb THEN 'hero'
      END AS kind
    FROM jsonb_array_elements(NEW.cards) WITH ORDINALITY slot(s,n)
    JOIN public.secret_cards c ON c.id=(s->>'id')::uuid
    LEFT JOIN community.approvals a ON a.collection=c.collection
    WHERE s->>'kind'='secret'
  )
  SELECT * INTO _winner FROM prizes WHERE kind IS NOT NULL
    ORDER BY array_position(ARRAY['set','mythic','legendary','hero'],kind),n LIMIT 1;
  IF FOUND THEN
    INSERT INTO community.stories(audience,actor,event_id,day,kind,pull_id,source_digest,secrets,roster,collection,expires_at)
    VALUES(_audience,NEW.participant_id,NEW.event_id,current_date,_winner.kind,_winner.pull_id,
      community.digest(NEW.cards::text),_secrets,_roster,_winner.collection,community.midnight(current_date+1))
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Community capture unavailable for a deal (%)',SQLSTATE;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER community_deal AFTER UPDATE OF cards ON public.pack_opens FOR EACH ROW
WHEN (OLD.cards IS NULL AND NEW.cards IS NOT NULL AND OLD.participant_id=NEW.participant_id
  AND OLD.guest_id IS NULL AND NEW.guest_id IS NULL AND OLD.opened_on=NEW.opened_on)
EXECUTE FUNCTION community.capture_pack();

-- accept_trade_offer has both participants locked in id order. Save/opt-out
-- takes its own participant lock first, so settlement sees one consent order.
CREATE OR REPLACE FUNCTION community.capture_swap() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog SET timezone='America/New_York' AS $$
DECLARE
  _a community.members;
  _b community.members;
  _items jsonb := NEW.proposer_gave || NEW.recipient_gave;
  _secrets uuid[];
  _roster uuid[];
BEGIN
  -- A concurrent pause must either see this insert and retire it, or win
  -- outright. Never let an operator lock hold up a settlement.
  PERFORM 1 FROM community.rollout WHERE singleton AND enabled AND trades AND since<=now() FOR SHARE NOWAIT;
  IF NOT FOUND OR NEW.event_id IS NULL OR NEW.executed_at<>now() OR NEW.proposer_id=NEW.recipient_id
    OR jsonb_array_length(NEW.proposer_gave) NOT BETWEEN 1 AND 4
    OR jsonb_array_length(NEW.recipient_gave) NOT BETWEEN 1 AND 4
    THEN RETURN NEW; END IF;
  SELECT * INTO _a FROM community.members WHERE id=NEW.proposer_id AND live AND trades AND consent IS NOT NULL;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT * INTO _b FROM community.members WHERE id=NEW.recipient_id AND live AND trades AND consent IS NOT NULL;
  IF NOT FOUND OR _a.audience<>_b.audience OR greatest(_a.saved_at,_b.saved_at)>=NEW.executed_at
     OR NOT EXISTS(SELECT FROM public.trade_offers o WHERE o.id=NEW.offer_id AND o.status='accepted'
       AND o.proposer_id=_a.id AND o.recipient_id=_b.id AND o.event_id=NEW.event_id
       AND o.resolved_at=now() AND NEW.proposer_gave=public.trade_summary(o.id,'proposer')
       AND NEW.recipient_gave=public.trade_summary(o.id,'recipient'))
     THEN RETURN NEW; END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(_items) i WHERE (CASE i->>'kind'
    WHEN 'roster' THEN i-ARRAY['kind','eventParticipantId']='{}'::jsonb
    WHEN 'secret' THEN jsonb_typeof(i->'name')='string' AND i-ARRAY['kind','secretCardId','name']='{}'::jsonb
  END) IS NOT TRUE) THEN RETURN NEW; END IF;
  _secrets:=ARRAY(SELECT (i->>'secretCardId')::uuid FROM jsonb_array_elements(_items) i WHERE i->>'kind'='secret');
  _roster:=ARRAY(SELECT (i->>'eventParticipantId')::uuid FROM jsonb_array_elements(_items) i WHERE i->>'kind'='roster');
  IF NOT community.safe(NEW.event_id,_secrets,_roster,true) THEN RETURN NEW; END IF;
  INSERT INTO community.stories(audience,actor,partner,consent,partner_consent,event_id,day,kind,trade_id,
    source_digest,secrets,roster,wording,published_at,expires_at)
  VALUES(_a.audience,_a.id,_b.id,_a.consent,_b.consent,NEW.event_id,current_date,'trade',NEW.id,
    community.digest(_items::text),_secrets,_roster,community.digest(community.headline('trade',_a.name,_b.name,NULL)),
    statement_timestamp(),community.midnight(current_date+7))
  ON CONFLICT DO NOTHING;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Community capture unavailable for a swap (%)',SQLSTATE;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER community_settlement AFTER INSERT ON public.trades FOR EACH ROW
EXECUTE FUNCTION community.capture_swap();

-- Withdrawal has the same effect for the owner, either trader or a commissioner.
-- Retain a tombstone through the retry window. Discard details and votes now.
CREATE OR REPLACE FUNCTION community.suppress() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog AS $$
BEGIN
  NEW.preview:=NULL;
  NEW.wording:=NULL;
  NEW.secrets:='{}';
  NEW.roster:='{}';
  NEW.collection:=NULL;
  NEW.consent:=NULL;
  NEW.partner_consent:=NULL;
  DELETE FROM community.reactions WHERE story=NEW.id;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER community_suppress BEFORE UPDATE OF hidden ON community.stories
  FOR EACH ROW WHEN(OLD.hidden IS NULL AND NEW.hidden IS NOT NULL) EXECUTE FUNCTION community.suppress();

CREATE OR REPLACE FUNCTION community.hide(_id uuid,_reason text) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  UPDATE community.stories SET hidden=_reason WHERE id=_id AND hidden IS NULL AND _reason IS NOT NULL;
  RETURN FOUND;
END $$;

-- A pause leaves an authenticated withdrawal path. Resuming, changing the
-- audience or resetting the start boundary always starts a fresh generation.
CREATE OR REPLACE FUNCTION community.rotate() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog AS $$
BEGIN
  IF (NOT OLD.enabled AND NEW.enabled) OR NEW.pilot IS DISTINCT FROM OLD.pilot
    OR NEW.audience<>OLD.audience OR (NEW.enabled AND NEW.since IS DISTINCT FROM OLD.since) THEN
    NEW.audience:=gen_random_uuid();
    UPDATE community.stories SET hidden='rollout' WHERE hidden IS NULL;
    DELETE FROM community.preferences WHERE audience<>NEW.audience;
  ELSIF OLD.trades AND NOT NEW.trades THEN
    UPDATE community.stories SET hidden='rollout' WHERE kind='trade' AND hidden IS NULL;
  END IF;
  IF OLD.reactions AND NOT NEW.reactions THEN
    UPDATE community.reactions SET choice=NULL,version=version+1 WHERE choice IS NOT NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER community_rollout BEFORE UPDATE ON community.rollout FOR EACH ROW
EXECUTE FUNCTION community.rotate();

CREATE OR REPLACE FUNCTION community.retire() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog AS $$
DECLARE
  _id uuid;
BEGIN
  IF TG_TABLE_NAME='participants' THEN
    _id:=OLD.id;
    IF NOT NEW.active OR NEW.is_collector THEN
      UPDATE community.stories SET hidden='source' WHERE hidden IS NULL AND roster && ARRAY(
        SELECT id FROM public.event_participants WHERE participant_id=_id);
    END IF;
    IF OLD.active=NEW.active AND OLD.is_collector=NEW.is_collector THEN
      UPDATE community.stories SET hidden='source'
        WHERE hidden IS NULL AND published_at IS NOT NULL AND (actor=_id OR partner=_id);
      UPDATE community.stories SET wording=NULL,preview=NULL
        WHERE hidden IS NULL AND published_at IS NULL AND actor=_id;
      RETURN NULL;
    END IF;
  ELSE
    _id:=OLD.participant_id;
  END IF;
  IF _id IS NULL OR NOT EXISTS(SELECT FROM public.participants WHERE id=_id) THEN RETURN NULL; END IF;
  -- The code/account row is not the participant row. Serialize this cutover
  -- with a concurrent save without taking any gameplay locks in reverse order.
  PERFORM pg_advisory_xact_lock(hashtextextended('community|'||_id::text,0));
  INSERT INTO community.retired VALUES(_id,clock_timestamp(),TG_TABLE_NAME='account_identities')
    ON CONFLICT(actor) DO UPDATE SET cutover=excluded.cutover,
      verify_account=community.retired.verify_account OR excluded.verify_account;
  UPDATE community.stories SET hidden='retired' WHERE hidden IS NULL AND (actor=_id OR partner=_id);
  DELETE FROM community.preferences WHERE actor=_id;
  DELETE FROM community.reactions WHERE actor=_id;
  DELETE FROM community.positions WHERE actor=_id;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER community_member AFTER UPDATE OF active,is_collector,name ON public.participants
  FOR EACH ROW WHEN((OLD.active,OLD.is_collector,OLD.name) IS DISTINCT FROM (NEW.active,NEW.is_collector,NEW.name))
  EXECUTE FUNCTION community.retire();
CREATE OR REPLACE TRIGGER community_account AFTER DELETE ON public.account_identities
  FOR EACH ROW EXECUTE FUNCTION community.retire();
CREATE OR REPLACE TRIGGER community_account_change AFTER UPDATE OF user_id,participant_id ON public.account_identities
  FOR EACH ROW WHEN((OLD.user_id,OLD.participant_id) IS DISTINCT FROM (NEW.user_id,NEW.participant_id))
  EXECUTE FUNCTION community.retire();
CREATE OR REPLACE TRIGGER community_code AFTER DELETE ON public.member_codes
  FOR EACH ROW EXECUTE FUNCTION community.retire();
CREATE OR REPLACE TRIGGER community_code_change AFTER UPDATE OF code_hash,created_at,participant_id,claimed_at ON public.member_codes
  FOR EACH ROW WHEN((OLD.code_hash,OLD.created_at,OLD.participant_id) IS DISTINCT FROM
    (NEW.code_hash,NEW.created_at,NEW.participant_id) OR (OLD.claimed_at IS NOT NULL AND NEW.claimed_at IS NULL))
  EXECUTE FUNCTION community.retire();

-- Rechecking safety on every read is mandatory. Also tombstone when sources
-- change so reversing an edit never restores an old consented sentence.
CREATE OR REPLACE FUNCTION community.invalidate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog AS $$
DECLARE
  _set text;
BEGIN
  IF TG_TABLE_NAME='pack_opens' THEN
    UPDATE community.stories SET hidden='source'
      WHERE actor=OLD.participant_id AND day=OLD.opened_on AND partner IS NULL AND hidden IS NULL;
  ELSIF TG_TABLE_NAME='trades' THEN
    UPDATE community.stories SET hidden='source' WHERE trade_id=OLD.id AND hidden IS NULL;
  ELSIF TG_TABLE_NAME='events' THEN
    UPDATE community.stories SET hidden='source' WHERE event_id=OLD.id AND hidden IS NULL
      AND (NOT NEW.active OR NEW.status='archived' OR (kind='trade' AND 'trade'=ANY(NEW.nav_hidden)));
  ELSIF TG_TABLE_NAME='event_archive_snapshots' THEN
    UPDATE community.stories SET hidden='source' WHERE event_id=NEW.event_id AND kind='trade' AND hidden IS NULL;
  ELSIF TG_TABLE_NAME='event_participants' THEN
    UPDATE community.stories SET hidden='source' WHERE OLD.id=ANY(roster) AND hidden IS NULL;
  ELSIF TG_TABLE_NAME='secret_cards' THEN
    IF TG_OP='DELETE' OR NOT NEW.active OR nullif(btrim(NEW.art_path),'') IS NULL OR NEW.weight=0
      OR OLD.collection IS DISTINCT FROM NEW.collection OR (to_jsonb(NEW)->>'goes_live_at')::timestamptz>now()
    THEN
      UPDATE community.stories SET hidden='source' WHERE OLD.id=ANY(secrets) AND hidden IS NULL;
    END IF;
  ELSIF TG_TABLE_NAME='approvals' THEN
    UPDATE community.stories SET hidden='source' WHERE collection=OLD.collection AND kind IN ('hero','set')
      AND hidden IS NULL AND (published_at IS NOT NULL OR TG_OP='DELETE');
    UPDATE community.stories SET wording=NULL,preview=NULL
      WHERE collection=OLD.collection AND kind IN ('hero','set') AND hidden IS NULL AND published_at IS NULL;
  ELSIF TG_TABLE_NAME='collection_trophies' THEN
    UPDATE community.stories SET hidden='source' WHERE actor=OLD.participant_id AND collection=OLD.collection_id
      AND kind='set' AND hidden IS NULL;
  ELSE
    IF TG_TABLE_NAME='party_sets' THEN _set:=NEW.collection; ELSE _set:=OLD.id; END IF;
    UPDATE community.stories SET hidden='source' WHERE hidden IS NULL AND secrets &&
      ARRAY(SELECT id FROM public.secret_cards WHERE collection=_set);
  END IF;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER community_pack_change AFTER UPDATE ON public.pack_opens FOR EACH ROW
  WHEN (OLD.cards IS NOT NULL AND (OLD.* IS DISTINCT FROM NEW.*)) EXECUTE FUNCTION community.invalidate();
CREATE OR REPLACE TRIGGER community_pack_deleted AFTER DELETE ON public.pack_opens
  FOR EACH ROW EXECUTE FUNCTION community.invalidate();
CREATE OR REPLACE TRIGGER community_swap_change AFTER DELETE OR UPDATE ON public.trades
  FOR EACH ROW EXECUTE FUNCTION community.invalidate();
CREATE OR REPLACE TRIGGER community_event_change AFTER UPDATE OF active,status,nav_hidden ON public.events
  FOR EACH ROW EXECUTE FUNCTION community.invalidate();
CREATE OR REPLACE TRIGGER community_archive AFTER INSERT ON public.event_archive_snapshots
  FOR EACH ROW EXECUTE FUNCTION community.invalidate();
CREATE OR REPLACE TRIGGER community_roster AFTER DELETE OR UPDATE OF event_id,participant_id ON public.event_participants
  FOR EACH ROW EXECUTE FUNCTION community.invalidate();
CREATE OR REPLACE TRIGGER community_secret AFTER DELETE OR UPDATE ON public.secret_cards
  FOR EACH ROW EXECUTE FUNCTION community.invalidate();
CREATE OR REPLACE TRIGGER community_hidden_set AFTER DELETE OR UPDATE OF id,active ON public.secret_collections
  FOR EACH ROW EXECUTE FUNCTION community.invalidate();
CREATE OR REPLACE TRIGGER community_party AFTER INSERT OR UPDATE OF collection ON public.party_sets
  FOR EACH ROW EXECUTE FUNCTION community.invalidate();
CREATE OR REPLACE TRIGGER community_approval AFTER DELETE OR UPDATE ON community.approvals
  FOR EACH ROW EXECUTE FUNCTION community.invalidate();
CREATE OR REPLACE TRIGGER community_trophy AFTER DELETE OR UPDATE OF participant_id,collection_id,completed_on,via ON public.collection_trophies
  FOR EACH ROW EXECUTE FUNCTION community.invalidate();

CREATE OR REPLACE VIEW community.eligible AS
  SELECT s.id,s.kind,s.actor,s.partner,s.day,s.published_at,s.preview,s.wording,h.headline
  FROM community.stories s JOIN community.members a ON a.id=s.actor AND a.live AND a.audience=s.audience
  LEFT JOIN community.members b ON b.id=s.partner AND b.live AND b.audience=s.audience
  LEFT JOIN community.approvals cfg ON cfg.collection=s.collection
  CROSS JOIN LATERAL (SELECT community.headline(s.kind,a.name,b.name,cfg.label) AS headline) h
  WHERE s.hidden IS NULL AND s.expires_at>now() AND s.captured_at>=a.cutover
    AND h.headline IS NOT NULL AND (s.published_at IS NULL OR s.wording=community.digest(h.headline))
    AND community.safe(s.event_id,s.secrets,s.roster,s.kind='trade')
    AND CASE WHEN s.kind='trade' THEN a.trades AND b.trades AND s.captured_at>=b.cutover
      AND s.consent=a.consent AND s.partner_consent=b.consent
      AND EXISTS(SELECT FROM public.trades t WHERE t.id=s.trade_id AND t.event_id=s.event_id
        AND t.proposer_id=a.id AND t.recipient_id=b.id
        AND community.digest((t.proposer_gave||t.recipient_gave)::text)=s.source_digest)
    ELSE (s.kind<>'hero' OR cfg.hero) AND (s.kind<>'set' OR EXISTS(
      SELECT FROM public.collection_trophies t WHERE t.participant_id=s.actor
        AND t.collection_id=s.collection AND t.completed_on=s.day AND t.via='pull'))
      AND EXISTS(SELECT FROM public.pack_opens p WHERE p.participant_id=s.actor AND p.opened_on=s.day
        AND p.event_id IS NOT DISTINCT FROM s.event_id AND cardinality(p.late_pull_ids)=0
        AND community.digest(p.cards::text)=s.source_digest) END;

-- Filter before paginating, then count choices for just this page. The
-- timestamp for the return cue and the pagination tuple never cross the RPC.
CREATE OR REPLACE FUNCTION community.page(_me uuid,_enabled boolean,_key uuid,_mine boolean,
  _head community.positions,_cursor community.positions)
RETURNS TABLE(payload jsonb,stamp timestamptz,id uuid,mine boolean,total bigint,latest timestamptz)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  WITH page AS MATERIALIZED (
    SELECT s.*, _me=s.actor OR _me IS NOT DISTINCT FROM s.partner AS mine
    FROM community.eligible s
    WHERE s.published_at IS NOT NULL AND (_key IS NULL OR s.id=_key)
      AND (NOT _mine OR _me IN (s.actor,s.partner))
      AND (_head.token IS NULL OR (s.published_at,s.id)<=(_head.stamp,_head.story))
      AND (_cursor.token IS NULL OR (s.published_at,s.id)<(_cursor.stamp,_cursor.story))
    ORDER BY s.published_at DESC,s.id DESC LIMIT CASE WHEN NOT _mine THEN 13 END
  ), votes AS (
    SELECT r.* FROM community.reactions r JOIN community.members a ON a.id=r.actor AND a.live
      JOIN page p ON p.id=r.story WHERE _enabled AND r.changed_at>=a.cutover
  )
  SELECT jsonb_build_object('key',p.id,'headline',p.headline,'kind',p.kind,'day',p.day,'mine',p.mine,
    'reaction',CASE WHEN _enabled THEN jsonb_build_object(
      'cheer',count(*) FILTER(WHERE v.choice='cheer'),'frame',count(*) FILTER(WHERE v.choice='frame'),
      'sign',count(*) FILTER(WHERE v.choice='sign'),'choice',max(v.choice) FILTER(WHERE v.actor=_me),
      'version',coalesce(max(v.version) FILTER(WHERE v.actor=_me),0)) END),
    p.published_at,p.id,p.mine,count(v.choice),max(v.changed_at) FILTER(WHERE v.choice IS NOT NULL)
    FROM page p LEFT JOIN votes v ON v.story=p.id
    GROUP BY p.id,p.published_at,p.kind,p.day,p.mine,p.headline
    ORDER BY p.published_at DESC,p.id DESC;
$$;
CREATE OR REPLACE FUNCTION community.position(_me uuid,_scope uuid,_head boolean,_stamp timestamptz,_id uuid)
RETURNS uuid LANGUAGE sql SET search_path=pg_catalog AS $$
  INSERT INTO community.positions(actor,scope,is_head,stamp,story,expires_at)
    VALUES(_me,_scope,_head,_stamp,_id,now()+interval '1 hour')
    ON CONFLICT(actor,scope,is_head,stamp,story) DO UPDATE SET expires_at=excluded.expires_at
    RETURNING token;
$$;

CREATE OR REPLACE FUNCTION public.community_request(_me uuid,_issued timestamptz,_request jsonb,_account uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='America/New_York' AS $$
DECLARE
  _action text:=_request->>'action';
  _member community.members;
  _scope uuid;
  _privacy boolean;
  _version integer;
  _value boolean;
  _choice text;
  _token uuid;
  _key uuid;
  _story community.eligible;
  _head community.positions;
  _cursor community.positions;
  _item record;
  _page jsonb:='[]';
  _detail text;
  _next uuid;
  _newer boolean:=false;
BEGIN
  IF _me IS NULL OR _issued IS NULL OR _issued<=clock_timestamp()-interval '2160 hours'
    OR _action IS NULL OR _action NOT IN ('list','summary','sharing','save','withdraw','post','preview','react','remove')
    THEN RETURN NULL; END IF;

  -- Lock order for writes: viewer (same as the game), rollout, limit, story,
  -- reaction. No second player lock. A conflicting writer rechecks after waiting.
  IF _action NOT IN ('list','summary','sharing') THEN
    PERFORM 1 FROM public.participants WHERE id=_me FOR NO KEY UPDATE;
  END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('community|'||_me::text,0));
  PERFORM 1 FROM community.rollout WHERE singleton FOR SHARE;
  SELECT * INTO _member FROM community.members WHERE id=_me;
  IF NOT FOUND OR _issued<_member.cutover
    OR EXISTS(SELECT FROM public.member_codes c WHERE c.participant_id=_me
      AND date_trunc('milliseconds',c.created_at)>_issued)
    -- A verified bearer must agree with the pass, even on the first claim.
    OR (_account IS NOT NULL AND NOT EXISTS(
      SELECT FROM public.account_identities a WHERE a.user_id=_account AND a.participant_id=_me))
    OR (_account IS NULL AND EXISTS(SELECT FROM community.retired t
      JOIN public.participants p ON p.id=t.actor WHERE t.actor=_me AND t.verify_account AND p.is_collector))
    THEN RETURN NULL; END IF;

  _privacy:=_member.consent IS NOT NULL OR EXISTS(SELECT FROM community.stories s
    WHERE _me IN (s.actor,s.partner) AND s.hidden IS NULL AND s.published_at IS NOT NULL AND s.expires_at>now());
  IF _member.live IS NOT TRUE AND (NOT _privacy OR _action NOT IN ('summary','sharing','save','withdraw'))
    THEN RETURN NULL; END IF;
  _scope:=left(encode(community.digest(concat_ws('|',_me,_member.audience,_member.cutover,
    _member.event_id,_member.trades,_member.reactions,_member.live)),'hex'),32)::uuid;
  _version:=coalesce(_member.version,hashtext(_scope::text) & 1073741823);

  IF _action NOT IN ('list','summary','sharing') THEN
    INSERT INTO community.limits AS l VALUES(_me,clock_timestamp(),1)
    ON CONFLICT(actor) DO UPDATE SET
      began=CASE WHEN l.began<=now()-interval '1 minute' THEN excluded.began ELSE l.began END,
      attempts=CASE WHEN l.began<=now()-interval '1 minute' THEN 1 ELSE l.attempts+1 END
    WHERE l.attempts<45 OR l.began<=now()-interval '1 minute';
    IF NOT FOUND THEN RAISE EXCEPTION 'Wait before trying again'; END IF;
  END IF;

  IF _action='summary' THEN
    IF _member.live THEN
      WITH first_page AS (
        SELECT * FROM community.page(_me,_member.reactions,NULL,false,NULL,NULL)
          ORDER BY stamp DESC,id DESC LIMIT 12
      )
      SELECT id, CASE WHEN mine THEN total || CASE WHEN total=1 THEN ' reaction' ELSE ' reactions' END
          || ' to your ' || CASE payload->>'kind' WHEN 'set' THEN 'set' WHEN 'trade' THEN 'trade' ELSE 'pull' END
        ELSE payload->>'headline' END INTO _key,_detail FROM first_page
        WHERE NOT mine OR latest>now()-interval '24 hours'
        ORDER BY mine DESC,CASE WHEN mine THEN latest END DESC,stamp DESC,id DESC LIMIT 1;
    END IF;
    RETURN jsonb_build_object('enabled',_member.live,'privacy',_privacy,'scope',_scope,'key',_key,
      'trades',_member.live AND _member.trades,'reactions',_member.live AND _member.reactions,'detail',_detail);
  ELSIF _action='list' THEN
    IF _request ? 'head' THEN
      -- A foreground reader can keep an anchor for longer than one hour.
      UPDATE community.positions SET expires_at=now()+interval '1 hour'
        WHERE token=(_request->>'head')::uuid AND is_head AND actor=_me AND scope=_scope
          AND expires_at>now() RETURNING * INTO _head;
      IF NOT FOUND THEN RETURN NULL; END IF;
      _newer:=EXISTS(SELECT FROM community.eligible s WHERE (s.published_at,s.id)>(_head.stamp,_head.story));
    END IF;
    IF _request ? 'cursor' THEN
      SELECT * INTO _cursor FROM community.positions WHERE token=(_request->>'cursor')::uuid
        AND NOT is_head AND actor=_me AND scope=_scope AND expires_at>now();
      IF NOT FOUND THEN RETURN NULL; END IF;
    END IF;
    FOR _item IN SELECT * FROM community.page(_me,_member.reactions,NULL,false,_head,_cursor)
         ORDER BY stamp DESC,id DESC LOOP
      IF jsonb_array_length(_page)=12 THEN
        _next:=community.position(_me,_scope,false,_cursor.stamp,_cursor.story);
        EXIT;
      END IF;
      IF _head.token IS NULL THEN _head.token:=community.position(_me,_scope,true,_item.stamp,_item.id); END IF;
      _page:=_page||jsonb_build_array(_item.payload);
      _cursor.stamp:=_item.stamp;
      _cursor.story:=_item.id;
    END LOOP;
    RETURN jsonb_build_object('today',current_date,'stories',_page,'next',_next,'head',_head.token,'newer',_newer);

  ELSIF _action IN ('save','sharing','withdraw') THEN
    IF _action='withdraw' THEN
      UPDATE community.stories SET hidden='removed' WHERE hidden IS NULL AND _me IN (actor,partner);
      UPDATE community.preferences SET consent=NULL,version=version+1 WHERE actor=_me AND consent IS NOT NULL;
      RETURN jsonb_build_object('ok',true);
    ELSIF _action='save' THEN
      _value:=(_request->>'value')::boolean;
      IF _value IS NULL OR (_value AND NOT (_member.live AND _member.trades))
        OR _version IS DISTINCT FROM (_request->>'version')::int THEN RETURN NULL; END IF;
      IF _value<>(_member.consent IS NOT NULL) THEN
        _version:=_version+1;
        _member.consent:=CASE WHEN _value THEN gen_random_uuid() END;
        INSERT INTO community.preferences VALUES(_me,_member.audience,_version,_member.consent,clock_timestamp())
          ON CONFLICT(actor) DO UPDATE SET audience=excluded.audience,version=excluded.version,
            consent=excluded.consent,saved_at=excluded.saved_at;
        IF NOT _value THEN
          UPDATE community.stories SET hidden='consent' WHERE hidden IS NULL AND kind='trade' AND _me IN (actor,partner);
        END IF;
      END IF;
    END IF;
    IF _member.live THEN
      SELECT coalesce(jsonb_agg(payload ORDER BY stamp DESC,id DESC),'[]') INTO _page
        FROM community.page(_me,_member.reactions,NULL,true,NULL,NULL);
    END IF;
    RETURN jsonb_build_object('enabled',_member.live,'trades',_member.live AND _member.trades,
      'optedIn',_member.consent IS NOT NULL,'version',_version,'stories',_page);

  ELSIF _action IN ('preview','post') THEN
    IF _action='preview' AND (_request->>'day') IS DISTINCT FROM current_date::text THEN RETURN NULL; END IF;
    SELECT id INTO _key FROM community.stories WHERE actor=_me AND partner IS NULL AND day=current_date
      AND hidden IS NULL AND (_action='preview' OR preview=(_request->>'token')::uuid) FOR UPDATE;
  ELSE
    SELECT id INTO _key FROM community.stories WHERE id=(_request->>'key')::uuid
      AND published_at IS NOT NULL AND hidden IS NULL FOR UPDATE;
  END IF;
  SELECT * INTO _story FROM community.eligible WHERE id=_key;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF _action='preview' THEN
    IF _story.published_at IS NULL THEN
      _token:=CASE WHEN _story.wording=community.digest(_story.headline) THEN _story.preview ELSE gen_random_uuid() END;
      UPDATE community.stories SET preview=_token,wording=community.digest(_story.headline) WHERE id=_key;
    END IF;
    RETURN jsonb_build_object('headline',_story.headline,'kind',_story.kind,'token',_token,
      'posted',CASE WHEN _story.published_at IS NOT NULL THEN _key END);
  ELSIF _action='post' THEN
    IF _story.wording IS DISTINCT FROM community.digest(_story.headline)
      OR clock_timestamp()>=community.midnight(_story.day+1) THEN RETURN NULL; END IF;
    UPDATE community.stories SET published_at=clock_timestamp(),expires_at=community.midnight(current_date+7)
      WHERE id=_key AND published_at IS NULL;
  ELSIF _action='remove' THEN
    IF _me<>_story.actor AND _me IS DISTINCT FROM _story.partner THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('ok',community.hide(_key,'removed'));
  ELSIF _action='react' THEN
    _choice:=_request->>'choice';
    _version:=(_request->>'version')::int;
    IF NOT _member.reactions OR _me IN (_story.actor,coalesce(_story.partner,_story.actor))
      OR NOT (_request ? 'choice') OR _choice NOT IN ('cheer','frame','sign')
      OR _version IS NULL OR _version<0 THEN RETURN NULL; END IF;
    -- The locked story serializes even a missing (story,viewer) pair. A stale
    -- version returns the canonical current choice and totals unchanged.
    UPDATE community.reactions SET choice=_choice,version=version+1,changed_at=clock_timestamp()
      WHERE story=_key AND actor=_me AND version=_version AND choice IS DISTINCT FROM _choice;
    -- If a removal beats an in-flight create at version zero, the tombstone
    -- must win that race too.
    IF NOT FOUND AND _version=0 THEN
      INSERT INTO community.reactions(story,actor,choice,version) VALUES(_key,_me,_choice,1) ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  RETURN (SELECT payload FROM community.page(_me,_member.reactions,_key,false,NULL,NULL));
END $$;

CREATE OR REPLACE FUNCTION community.purge(_batch integer DEFAULT 250) RETURNS integer
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  _n integer;
BEGIN
  IF _batch IS NULL OR _batch NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Invalid cleanup size'; END IF;
  DELETE FROM community.stories WHERE id IN (SELECT id FROM community.stories WHERE expires_at<=now()
    ORDER BY expires_at LIMIT _batch FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS _n=ROW_COUNT;
  DELETE FROM community.positions WHERE token IN (SELECT token FROM community.positions WHERE expires_at<=now()
    ORDER BY expires_at LIMIT _batch FOR UPDATE SKIP LOCKED);
  DELETE FROM community.limits WHERE actor IN (SELECT actor FROM community.limits WHERE began<now()-interval '1 minute'
    ORDER BY began LIMIT _batch FOR UPDATE SKIP LOCKED);
  RETURN _n;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA community FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA community FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.community_request(uuid,timestamptz,jsonb,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.community_request(uuid,timestamptz,jsonb,uuid) TO service_role;
