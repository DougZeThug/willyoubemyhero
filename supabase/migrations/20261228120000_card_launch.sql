-- New secret cards can be uploaded early and wait for a launch.
-- Safe to run more than once. It schedules nothing and hides nothing that is already out.
--
-- The time is the switch. Nothing has to run when it comes: every function that deals a card asks
-- whether the card is out yet, and one second after the time the answer is yes. That holds for
-- whichever version of the app is asking, because the asking happens here.

CREATE TABLE IF NOT EXISTS public.card_launch (
  id               boolean PRIMARY KEY DEFAULT true,
  goes_live_at     timestamptz,
  back_event_id    uuid REFERENCES public.events(id) ON DELETE SET NULL,
  back_path        text,
  back_path_thumb  text,
  back_path_medium text,
  CONSTRAINT card_launch_one_row CHECK (id)
);

COMMENT ON TABLE public.card_launch IS 'The next launch: when the waiting secret cards go into packs, and the universal card back that takes over with them. One row at most. Server-only, because the date and the back are both a surprise.';

ALTER TABLE public.card_launch ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.card_launch FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.card_launch TO service_role;


-- A day whose pack is not the ordinary three cards from the whole pool. One row per day; a day
-- without one deals as always. Every card in it keeps its own weight and rolls its own level.
CREATE TABLE IF NOT EXISTS public.special_packs (
  day          date PRIMARY KEY,
  card_count   integer NOT NULL DEFAULT 5,
  -- Every pack that day holds at least one card of this set.
  promised_set text REFERENCES public.secret_collections(id) ON UPDATE CASCADE ON DELETE SET NULL,
  -- And its other cards come from these.
  sets         text[] NOT NULL DEFAULT '{}'::text[],
  title        text,
  line         text,
  -- Six is as many player cards as one person can be given in a day (mint_card_copies), and a pack
  -- whose sets run out is filled up with those.
  CONSTRAINT special_packs_card_count CHECK (card_count BETWEEN 1 AND 6)
);

COMMENT ON TABLE public.special_packs IS 'Days whose pack is not the ordinary one: how many cards, the set everybody gets one from, the sets the rest come from, and what the pack screen says. Server-only until the day itself.';

ALTER TABLE public.special_packs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.special_packs FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.special_packs TO service_role;


CREATE OR REPLACE FUNCTION public.next_card_launch() RETURNS timestamptz
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT goes_live_at FROM public.card_launch WHERE goes_live_at > now();
$$;

CREATE OR REPLACE FUNCTION public.card_is_out(_goes_live_at timestamptz) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  SELECT _goes_live_at IS NULL OR _goes_live_at <= now();
$$;

-- In two steps on purpose. A default given together with the column is written into every row that
-- exists, so running this while a launch is planned would take the whole league's cards out of packs.
ALTER TABLE public.secret_cards ADD COLUMN IF NOT EXISTS goes_live_at timestamptz;
-- A default rather than something the app sends: the published app can be older than this file, and
-- a card added through it has to wait as well.
ALTER TABLE public.secret_cards ALTER COLUMN goes_live_at SET DEFAULT public.next_card_launch();

COMMENT ON COLUMN public.secret_cards.goes_live_at IS 'When this card starts to exist for collectors. NULL or past: it is out. Filled in from card_launch when the card is added.';


-- Plan the launch, or move it. The time is a New York wall clock, like every day in this app, so
-- nobody has to work out an offset. A time that has passed is refused: it would put every waiting
-- card into packs at once, and a pulled card cannot be taken back.
CREATE OR REPLACE FUNCTION public.set_card_launch(_new_york_time timestamp) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _at     timestamptz := _new_york_time AT TIME ZONE 'America/New_York';
  _before timestamptz;
BEGIN
  IF _at IS NULL OR _at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'past');
  END IF;
  -- Uploads wait until this is through. One that had already read the old time would keep it, and
  -- come out on its own while the rest still wait. Opening packs is not held up.
  LOCK TABLE public.secret_cards IN SHARE ROW EXCLUSIVE MODE;
  _before := public.next_card_launch();
  INSERT INTO public.card_launch (goes_live_at) VALUES (_at)
  ON CONFLICT (id) DO UPDATE SET goes_live_at = _at;
  UPDATE public.secret_cards SET goes_live_at = _at WHERE goes_live_at > now();
  -- The pack made for the launch goes with it, or it would be dealt from cards still waiting.
  -- Unless that day has one of its own, which stays.
  UPDATE public.special_packs SET day = _new_york_time::date
   WHERE day = (_before AT TIME ZONE 'America/New_York')::date
     AND NOT EXISTS (SELECT 1 FROM public.special_packs WHERE day = _new_york_time::date);
  RETURN jsonb_build_object('ok', true, 'goesLiveAt', _at);
END;
$$;

-- The switch by hand. Its own function, so that no wrong date can ever mean "now".
CREATE OR REPLACE FUNCTION public.launch_cards_now() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _cards int;
BEGIN
  -- No upload in between, for the reason given above.
  LOCK TABLE public.secret_cards IN SHARE ROW EXCLUSIVE MODE;
  UPDATE public.card_launch SET goes_live_at = now() WHERE goes_live_at > now();
  UPDATE public.secret_cards SET goes_live_at = now() WHERE goes_live_at > now();
  GET DIAGNOSTICS _cards = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'cards', _cards);
END;
$$;

-- Put the waiting card back in its place, once its time has come. Answers the files it replaced, for
-- the caller to delete, or NULL when there was nothing to do. Moving it, rather than reading it from
-- here forever, is what tells every open phone (events is on the realtime channel) and what keeps a
-- later upload or removal in Admin working as it always has.
CREATE OR REPLACE FUNCTION public.take_launch_card_back() RETURNS text[]
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _launch   public.card_launch;
  _replaced text[];
BEGIN
  SELECT * INTO _launch FROM public.card_launch
   WHERE goes_live_at <= now() AND back_path IS NOT NULL
     FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT array_remove(ARRAY[card_back_path, card_back_path_thumb, card_back_path_medium], NULL)
    INTO _replaced FROM public.events WHERE id = _launch.back_event_id FOR UPDATE;

  UPDATE public.events
     SET card_back_path = _launch.back_path,
         card_back_path_thumb = _launch.back_path_thumb,
         card_back_path_medium = _launch.back_path_medium
   WHERE id = _launch.back_event_id;
  UPDATE public.card_launch
     SET back_event_id = NULL, back_path = NULL, back_path_thumb = NULL, back_path_medium = NULL;

  RETURN COALESCE(_replaced, '{}'::text[]);
END;
$$;

-- When a special pack's cards come out, if that is still ahead and still that day. NULL means the
-- pack is ready. It waits for the promised set, or for the day's other sets while that one is empty.
-- One card being out is enough: a second launch later the same day must not shut a pack people have
-- been opening since midnight.
CREATE OR REPLACE FUNCTION public.pack_held_until(_day date) RETURNS timestamptz
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
  WITH today AS (
    SELECT c.goes_live_at, COALESCE(c.collection = s.promised_set, false) AS promised
      FROM public.special_packs s
      JOIN public.secret_cards c
        ON c.collection = s.promised_set OR c.collection = ANY (s.sets)
     WHERE s.day = _day AND c.active AND c.art_path IS NOT NULL AND c.weight > 0
       AND (c.goes_live_at IS NULL OR c.goes_live_at < (_day + 1)::timestamptz))
  SELECT min(goes_live_at) FROM today
   WHERE promised OR NOT EXISTS (SELECT 1 FROM today WHERE promised)
  HAVING NOT bool_or(public.card_is_out(goes_live_at));
$$;

REVOKE ALL ON FUNCTION public.next_card_launch() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.card_is_out(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pack_held_until(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_card_launch(timestamp) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.launch_cards_now() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.take_launch_card_back() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_card_launch() TO service_role;
GRANT EXECUTE ON FUNCTION public.card_is_out(timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.pack_held_until(date) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_card_launch(timestamp) TO service_role;
GRANT EXECUTE ON FUNCTION public.launch_cards_now() TO service_role;
GRANT EXECUTE ON FUNCTION public.take_launch_card_back() TO service_role;


-- The seven functions that hand out a card or count a set. Each is the one from the baseline with that
-- one condition added, headers included. The two about packs know the special days as well; on any
-- other day they deal exactly as before. Nothing about odds, prices, levels or limits is different.

CREATE OR REPLACE FUNCTION public.open_pack(_participant_id uuid, _guest_id uuid, _event_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _day        date := current_date;
  _row        public.pack_opens;
  _special    public.special_packs;
  _pick       record;
  _slots      jsonb := '[]'::jsonb;
  _roster     uuid[] := '{}'::uuid[];
  _editions   jsonb := '{}'::jsonb;
  _slot       jsonb;
  _card       uuid;
  _held       int;
  _edition_before text;
  _dupe       boolean;
  _tier_before text;
  _tier       text;
  _pull       public.secret_card_pulls;
  _collection text;
  _trophy     jsonb;
  _n          int;
  _i          int;
BEGIN
  IF (_participant_id IS NULL) = (_guest_id IS NULL) THEN
    RAISE EXCEPTION 'Exactly one of participant or guest is required';
  END IF;

  -- Serialise on the identity, exactly as pull_secret_card did: the row lock
  -- for a member, an advisory lock for a guest who has no row. Two taps racing
  -- each other queue here and the loser reads the winner's pack back.
  IF _participant_id IS NOT NULL THEN
    PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Participant not found'; END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended(_guest_id::text, 0));
  END IF;

  -- Today's pack, if it has already been dealt.
  --
  -- A row for today WITHOUT cards is one the old client recorded through
  -- record_pack_open on deploy day. It is dealt into rather than refused: the
  -- alternative is a screen with nothing on it, and the daily mint cap bounds
  -- the one-day double to three extra copies.
  SELECT * INTO _row FROM public.pack_opens
   WHERE opened_on = _day
     AND ((_participant_id IS NOT NULL AND participant_id = _participant_id)
       OR (_guest_id IS NOT NULL AND guest_id = _guest_id));
  IF FOUND AND _row.cards IS NOT NULL THEN
    -- A GUEST'S PACK, NOW A MEMBER'S. claim_guest_packs re-parents the row when
    -- a guest claims a player, and a guest's roster slots were never minted
    -- (there was nobody to mint them for). The phone files each one through
    -- adopt_card_copies as it is flipped, but a phone that never comes back
    -- to the pack — or one that claimed from another device — would leave the
    -- cards dealt and never held. So the replay files them here, once: a
    -- guest-shaped slot is one with no `edition` key, and it is marked
    -- `adopted` so the next replay does not look again. adopt_card_copies is
    -- idempotent (one standard copy per card not already held), so the phone
    -- doing the same for the same card is a no-op either way.
    IF _participant_id IS NOT NULL THEN
      SELECT coalesce(array_agg((s->>'id')::uuid), '{}'::uuid[]) INTO _roster
        FROM jsonb_array_elements(_row.cards) AS s
       WHERE s->>'kind' = 'roster' AND NOT (s ? 'edition') AND NOT (s ? 'adopted');
      IF cardinality(_roster) > 0 THEN
        PERFORM public.adopt_card_copies(_participant_id, _roster, NULL);
        SELECT jsonb_agg(
                 CASE WHEN s->>'kind' = 'roster' AND NOT (s ? 'edition') AND NOT (s ? 'adopted')
                      THEN s || '{"adopted": true}'::jsonb
                      ELSE s END)
          INTO _slots
          FROM jsonb_array_elements(_row.cards) AS s;
        UPDATE public.pack_opens SET cards = _slots
         WHERE participant_id = _participant_id AND opened_on = _day;
        _row.cards := _slots;
      END IF;
    END IF;
    SELECT count(*)::int INTO _n FROM public.pack_opens
     WHERE (_participant_id IS NOT NULL AND participant_id = _participant_id)
        OR (_guest_id IS NOT NULL AND guest_id = _guest_id);
    RETURN jsonb_build_object('day', _day, 'fresh', false, 'packsOpened', _n, 'cards', _row.cards);
  END IF;

  -- A special pack whose cards come out later today is not dealt yet, and the day is not
  -- spent: the people who open one at the stroke of midnight are the ones it was made for.
  IF public.pack_held_until(_day) IS NOT NULL THEN RETURN NULL; END IF;
  SELECT * INTO _special FROM public.special_packs WHERE day = _day;

  -- ONE POOL, DISTINCT PICKS: three of them, or as many as today's special pack asks for.
  -- Efraimidis-Spirakis weighted sampling without replacement, the same trick
  -- pull_secret_card used for one card: each row draws a key of -ln(u)/w and the smallest
  -- keys win. Ordering by the key rather than re-rolling per slot is what makes the picks
  -- distinct for free.
  --
  -- On a special day two things go in front of the key. `promised` is one card of the set
  -- everybody gets one from, and `featured` is every card of that day's sets; the rest of
  -- the pool is only reached when those run out. The promised card is drawn with a key of
  -- its own. Taking the smallest `draw` instead would leave its set with only larger keys,
  -- and the other slots would hold fewer of that set than their share. The order is shuffled
  -- last, so the promised card is not always the first one turned.
  FOR _pick IN
    WITH pool AS (
      SELECT ep.id, 'roster'::text AS kind, 100::numeric AS weight, NULL::text AS collection
        FROM public.event_participants ep
       WHERE _event_id IS NOT NULL AND ep.event_id = _event_id
      UNION ALL
      SELECT c.id, 'secret'::text, c.weight::numeric, c.collection
        FROM public.secret_cards c
       WHERE c.active AND public.card_is_out(c.goes_live_at)
         AND c.art_path IS NOT NULL AND c.weight > 0),
    drawn AS (
      SELECT p.id, p.kind, p.collection,
             -ln(random()) / p.weight AS draw,
             -ln(random()) / p.weight AS promise_draw
        FROM pool p),
    ranked AS (
      SELECT d.id, d.kind, d.draw,
             COALESCE(d.collection = ANY (_special.sets), false) AS featured,
             COALESCE(d.collection = _special.promised_set, false)
               AND 1 = row_number() OVER (PARTITION BY d.collection
                                          ORDER BY d.promise_draw) AS promised
        FROM drawn d),
    dealt AS (
      SELECT r.id, r.kind, r.draw FROM ranked r
       ORDER BY r.promised DESC, r.featured DESC, r.draw ASC
       LIMIT COALESCE(_special.card_count, 3))
    SELECT id, kind FROM dealt
     ORDER BY CASE WHEN _special.day IS NULL THEN draw ELSE random() END ASC
  LOOP
    IF _pick.kind = 'roster' THEN _roster := _roster || _pick.id; END IF;
    _slots := _slots || jsonb_build_object('kind', _pick.kind, 'id', _pick.id);
  END LOOP;

  -- Nothing dealable. No row is written, so the day is not spent.
  IF jsonb_array_length(_slots) = 0 THEN RETURN NULL; END IF;

  -- ---- roster slots ----
  -- A member's copies are minted through record_card_pulls, which already owns
  -- the daily cap, the copy insert, the derived finish and the ownership resync.
  -- Its FOR UPDATE on the participant is a no-op inside this transaction. "Held
  -- before" is read first, because the mint moves it.
  --
  -- A guest mints nothing: card_copies is keyed on a participant, their local
  -- store is their collection until they claim, and adopt_card_copies files it
  -- then. Their roster slots carry just the id.
  IF _participant_id IS NOT NULL AND cardinality(_roster) > 0 THEN
    _editions := COALESCE(
      (public.record_card_pulls(_participant_id, _roster, NULL))->'editions',
      '{}'::jsonb);
  END IF;

  FOR _i IN 0 .. jsonb_array_length(_slots) - 1 LOOP
    _slot := _slots->_i;
    _card := (_slot->>'id')::uuid;

    IF _slot->>'kind' = 'roster' THEN
      IF _participant_id IS NOT NULL THEN
        -- card_pulls is derived from the copies by resync_card_pull, so after
        -- the mint above pull_count already counts this pack. Subtract it back
        -- out: one copy landed today for this card if the mint went through.
        SELECT cp.pull_count, cp.edition INTO _held, _edition_before
          FROM public.card_pulls cp
         WHERE cp.participant_id = _participant_id AND cp.event_participant_id = _card;
        IF NOT FOUND THEN
          _held := 0; _edition_before := NULL;
        ELSIF _editions ? _card::text THEN
          _held := GREATEST(0, _held - 1);
          -- The best finish BEFORE this pack: recomputed over the copies that
          -- were not minted today, because card_pulls.edition already includes
          -- the new one.
          SELECT cc.edition INTO _edition_before
            FROM public.card_copies cc
           WHERE cc.participant_id = _participant_id
             AND cc.event_participant_id = _card
             AND NOT (cc.source = 'pull' AND cc.acquired_on = _day)
           ORDER BY public.card_edition_rank(cc.edition) ASC
           LIMIT 1;
          IF _held = 0 THEN _edition_before := NULL; END IF;
        END IF;
        _slots := jsonb_set(_slots, ARRAY[_i::text], _slot || jsonb_build_object(
          'edition', _editions->_card::text,
          'heldBefore', _held,
          'editionBefore', _edition_before));
      END IF;
      CONTINUE;
    END IF;

    -- ---- secret slots ----
    -- Exactly pull_secret_card's body, minus the one-a-day gate. Ownership is
    -- still one row per card (secret_card_pulls_owned_once); everything after
    -- the first lands as a duplicate, and takes ownership over if it rolled better.
    SELECT o.tier INTO _tier_before FROM public.secret_card_pulls o
     WHERE o.secret_card_id = _card AND NOT o.is_duplicate
       AND ((_participant_id IS NOT NULL AND o.participant_id = _participant_id)
         OR (_guest_id IS NOT NULL AND o.guest_id = _guest_id));
    _dupe := FOUND;
    IF NOT _dupe THEN _tier_before := NULL; END IF;

    _tier := public.roll_secret_tier();

    INSERT INTO public.secret_card_pulls
      (participant_id, guest_id, secret_card_id, pulled_on, event_id, is_duplicate, granted, tier)
    VALUES (_participant_id, _guest_id, _card, _day, _event_id, _dupe, false, _tier)
    RETURNING * INTO _pull;

    -- The better copy owns the card; no row's level is rewritten. tierBefore
    -- was read above, before this could move ownership, so the reveal still
    -- compares against the copy they held.
    IF _dupe THEN
      PERFORM public.promote_best_secret_copy(_participant_id, _guest_id, _card);
    END IF;

    -- Only a card they did not already hold can finish a set, and only a member
    -- can hold a trophy; a guest banks theirs at claim_guest_secrets. Stored on
    -- the slot because award_collection_trophy answers once, and the replay
    -- above has to be able to say it again.
    _trophy := NULL;
    IF NOT _dupe AND _participant_id IS NOT NULL THEN
      SELECT c.collection INTO _collection FROM public.secret_cards c WHERE c.id = _card;
      _trophy := public.award_collection_trophy(_participant_id, _collection, 'pull', _event_id);
    END IF;

    _slots := jsonb_set(_slots, ARRAY[_i::text], _slot || jsonb_build_object(
      'pullId', _pull.id,
      'tier', _tier,
      'duplicate', _dupe,
      'tierBefore', _tier_before,
      'completedCollection', _trophy));
  END LOOP;

  -- The pack itself, through the counter the streak walks. Same row, same
  -- upsert, so a row the old client already wrote today is reused rather than
  -- duplicated -- and then given its cards, once.
  _n := public.record_pack_open(_participant_id, _event_id, jsonb_array_length(_slots), _guest_id);

  UPDATE public.pack_opens
     SET cards = _slots
   WHERE opened_on = _day
     AND cards IS NULL
     AND ((_participant_id IS NOT NULL AND participant_id = _participant_id)
       OR (_guest_id IS NOT NULL AND guest_id = _guest_id));

  RETURN jsonb_build_object('day', _day, 'fresh', true, 'packsOpened', _n, 'cards', _slots);
END;
$$;


CREATE OR REPLACE FUNCTION public.pack_status(_participant_id uuid, _guest_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _day     date := current_date;
  _held    timestamptz := public.pack_held_until(_day);
  _special public.special_packs;
BEGIN
  SELECT * INTO _special FROM public.special_packs WHERE day = _day;
  RETURN jsonb_build_object(
    'day', _day,
    'openedToday', EXISTS (
      SELECT 1 FROM public.pack_opens
       WHERE opened_on = _day
         AND ((_participant_id IS NOT NULL AND participant_id = _participant_id)
           OR (_guest_id IS NOT NULL AND guest_id = _guest_id))),
    -- Only ever "there is something to deal", never how much and never what --
    -- the same rule secretsOwned below keeps. Both halves of open_pack's pool,
    -- with the same predicates: a secret needs art and a weight to be picked at
    -- all, and the roster half needs an event that is on.
    --
    -- The event is resolved here rather than taken as an argument, the way
    -- claim_streak_milestone resolves its own. That keeps the signature, and the
    -- signature is what keeps `rpc('pack_status', ...)` unambiguous. It reads
    -- slightly wider than open_pack, which is handed the single newest active
    -- event by its caller: with two events somehow active at once and the newer
    -- one empty, this says dealable and open_pack deals from the secrets alone.
    -- That is the direction to be wrong in, and it is the behaviour today.
    'dealable', _held IS NULL AND (
      EXISTS (SELECT 1 FROM public.secret_cards
               WHERE active AND public.card_is_out(goes_live_at)
                 AND art_path IS NOT NULL AND weight > 0)
      OR EXISTS (SELECT 1 FROM public.event_participants ep
                   JOIN public.events e ON e.id = ep.event_id
                  WHERE e.active)),
    -- Today's pack and never a later one, or the surprise is out the day before.
    'packSize', COALESCE(_special.card_count, 3),
    'title', _special.title,
    'line', _special.line,
    'opensAt', _held,
    'secretsOwned', (
      SELECT count(*) FROM public.secret_card_pulls
       WHERE NOT is_duplicate
         AND ((_participant_id IS NOT NULL AND participant_id = _participant_id)
           OR (_guest_id IS NOT NULL AND guest_id = _guest_id))),
    'resetsAt', ((_day + 1)::timestamp AT TIME ZONE current_setting('TimeZone'))
  );
END;
$$;


CREATE OR REPLACE FUNCTION public.pull_bonus_secret_card(_participant_id uuid, _guest_id uuid, _event_id uuid, _floor_tier text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _day  date := current_date;
  _card uuid;
  _dupe boolean := false;
  _tier text;
  _row  public.secret_card_pulls;
  _collection text;
  _trophy jsonb;
BEGIN
  IF (_participant_id IS NULL) = (_guest_id IS NULL) THEN
    RAISE EXCEPTION 'Exactly one of participant or guest is required';
  END IF;

  IF _participant_id IS NOT NULL THEN
    PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Participant not found'; END IF;
  ELSE
    -- A guest has no row to lock, so the serialisation half comes from here.
    PERFORM pg_advisory_xact_lock(hashtextextended(_guest_id::text, 0));
  END IF;

  SELECT c.id INTO _card FROM public.secret_cards c
   WHERE c.active AND public.card_is_out(c.goes_live_at)
     AND c.art_path IS NOT NULL AND c.weight > 0
     AND NOT EXISTS (SELECT 1 FROM public.secret_card_pulls p
                      WHERE p.secret_card_id = c.id
                        AND NOT p.is_duplicate
                        AND ((_participant_id IS NOT NULL AND p.participant_id = _participant_id)
                          OR (_guest_id       IS NOT NULL AND p.guest_id       = _guest_id)))
   ORDER BY (-ln(random()) / c.weight) ASC
   LIMIT 1;

  IF _card IS NULL THEN
    SELECT c.id INTO _card FROM public.secret_cards c
     WHERE c.active AND public.card_is_out(c.goes_live_at)
       AND c.art_path IS NOT NULL AND c.weight > 0
     ORDER BY (-ln(random()) / c.weight) ASC
     LIMIT 1;
    _dupe := _card IS NOT NULL;
  END IF;

  IF _card IS NULL THEN RETURN NULL; END IF;

  -- The one line that differs from pull_secret_card. WHICH card you get is still
  -- the plain weighted draw above — the milestone buys the level, not the art,
  -- because biasing the draw as well would quietly undo secret_cards.weight.
  _tier := public.roll_secret_tier_at_least(_floor_tier);

  IF _participant_id IS NOT NULL THEN
    INSERT INTO public.secret_card_pulls
      (participant_id, secret_card_id, pulled_on, event_id, is_duplicate, granted, tier)
    VALUES (_participant_id, _card, _day, _event_id, _dupe, true, _tier)
    RETURNING * INTO _row;
  ELSE
    INSERT INTO public.secret_card_pulls
      (guest_id, secret_card_id, pulled_on, event_id, is_duplicate, granted, tier)
    VALUES (_guest_id, _card, _day, _event_id, _dupe, true, _tier)
    RETURNING * INTO _row;
  END IF;

  -- A duplicate that rolled better becomes the copy you own, and the old one
  -- the spare; no row's level is rewritten. Same rule as open_pack — and it
  -- needs no floor of its own, because it compares ranks and so a floored tier
  -- takes ownership like any other.
  IF _dupe THEN
    PERFORM public.promote_best_secret_copy(_participant_id, _guest_id, _card);
  END IF;

  -- The repair. Same rule and same position as pull_secret_card's.
  IF NOT _dupe AND _participant_id IS NOT NULL THEN
    SELECT c.collection INTO _collection FROM public.secret_cards c WHERE c.id = _card;
    _trophy := public.award_collection_trophy(_participant_id, _collection, 'pull', _event_id);
  END IF;

  RETURN jsonb_build_object('pullId', _row.id, 'cardId', _row.secret_card_id,
    'day', _row.pulled_on, 'duplicate', _row.is_duplicate, 'tier', _row.tier,
    'granted', true, 'completedCollection', _trophy);
END;
$$;


CREATE OR REPLACE FUNCTION public.buy_bonus_secret_pull(_participant_id uuid, _event_id uuid, _request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _price constant int := 150;
  _bal   int;
  _entry bigint;
  _prior jsonb;
  _pull  jsonb;
  _out   jsonb;
BEGIN
  IF _participant_id IS NULL OR _request_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  -- BEFORE THE LOCK AND BEFORE ANYTHING ELSE. A refused call should touch no
  -- rows at all, and this is the cheapest possible way to say no.
  IF NOT public.dust_enabled() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'disabled');
  END IF;

  -- The lock comes before the balance read, and that ordering is the entire
  -- guard. Reading first lets two concurrent buys both see the same balance and
  -- both spend it; there is no CHECK that can catch it, because the invariant is
  -- over a sum. Under READ COMMITTED the balance read below is a separate
  -- statement taking a fresh snapshot AFTER the lock is granted, so the second
  -- buyer sees the first one's committed debit.
  PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;

  SELECT detail INTO _prior FROM public.dust_ledger
   WHERE participant_id = _participant_id
     AND reason = 'buy_secret_pull'
     AND detail->>'requestId' = _request_id::text;
  IF FOUND THEN RETURN _prior->'outcome'; END IF;

  _bal := public.dust_balance(_participant_id);
  IF _bal < _price THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'insufficient',
                              'balance', _bal, 'price', _price);
  END IF;

  IF _event_id IS NULL THEN
    SELECT id INTO _event_id FROM public.events WHERE active ORDER BY year DESC LIMIT 1;
  END IF;

  -- The catalogue is checked BEFORE the debit, so an empty pool is a soft answer
  -- rather than a rolled-back transaction and a raw Postgres string on a button.
  -- Same guard in the same position as claim_streak_milestone's.
  IF NOT EXISTS (SELECT 1 FROM public.secret_cards
                  WHERE active AND public.card_is_out(goes_live_at)
                    AND art_path IS NOT NULL AND weight > 0) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'unavailable');
  END IF;

  -- THE DEBIT GOES FIRST, exactly as claim_streak_milestone files its claim row
  -- before paying out. Reversed, a payout that raised would have already handed
  -- over a card nobody paid for; this way the failure takes the debit with it.
  INSERT INTO public.dust_ledger (participant_id, delta, reason, detail)
  VALUES (_participant_id, -_price, 'buy_secret_pull',
          jsonb_build_object('requestId', _request_id))
  RETURNING id INTO _entry;

  -- Re-takes the participant lock, which is free: row locks are held per
  -- transaction, so this is re-entrant rather than a self-deadlock.
  --
  -- No floor tier. A bought pull buys a pull; the rarity floors stay something
  -- a streak earns.
  _pull := public.pull_bonus_secret_card(_participant_id, NULL, _event_id, NULL);
  -- RAISED, NOT RETURNED, and the difference is 150 dust. The debit is already
  -- filed by this point, and a plpgsql RETURN commits the transaction it is in —
  -- so answering softly here would take the payment and hand over nothing. The
  -- exception rolls the debit back with it.
  --
  -- Only reachable as a race: the catalogue guard above already answers the
  -- ordinary empty-pool case softly, before any money moves. Getting here means
  -- the last card was retired in between, which is a genuine "should not happen"
  -- and is worth surfacing as one.
  IF _pull IS NULL THEN
    RAISE EXCEPTION 'No secret card available to buy';
  END IF;

  _out := jsonb_build_object('ok', true, 'price', _price,
    'balance', public.dust_balance(_participant_id), 'pull', _pull);

  -- Filed onto the debit so a replay of the same tap can be answered with the
  -- outcome it already bought rather than a second card.
  UPDATE public.dust_ledger
     SET ref = (_pull->>'pullId')::uuid,
         detail = detail || jsonb_build_object('outcome', _out)
   WHERE id = _entry;

  RETURN _out;
END;
$$;


CREATE OR REPLACE FUNCTION public.claim_streak_milestone(_participant_id uuid, _guest_id uuid, _milestone integer, _event_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _today      date := current_date;
  _started_on date;
  _ended_on   date;
  _len        int;
  _floor      text;
  _pull       jsonb;
  _claim_id   uuid;
BEGIN
  IF (_participant_id IS NULL) = (_guest_id IS NULL) THEN
    RAISE EXCEPTION 'Exactly one of participant or guest is required';
  END IF;

  -- The ladder, baked in. This function is SECURITY DEFINER and reachable by
  -- anything holding service_role, so the Zod validator in streaks.functions.ts
  -- is not a control: with the rungs only there, one future caller passing 1
  -- mints a card a day. Mirrors STREAK_MILESTONES in src/lib/streaks.ts, which a
  -- db test pins against this. A rung that has ever been claimed is frozen —
  -- see the note at the top of this file for why 100 could go.
  IF _milestone NOT IN (3, 7, 14, 30, 60) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'unknown_milestone');
  END IF;

  -- And the floor each rung pays at, authoritative here for exactly the reason
  -- the rungs are: a map that lived only in the client bundle would be a map
  -- anybody could edit. Mirrors STREAK_MILESTONES[].tierFloor, pinned by the same
  -- db test. Day 3 has none and falls out as NULL, which
  -- roll_secret_tier_at_least reads as "no floor".
  _floor := CASE _milestone
              WHEN 7  THEN 'rare'
              WHEN 14 THEN 'epic'
              WHEN 30 THEN 'legendary'
              WHEN 60 THEN 'mythic'
            END;

  -- The same row pull_secret_card and accept_trade_offer lock, and a guest gets
  -- the same advisory lock pull_secret_card gives them. One row either way, so
  -- there is no order to get wrong and no new deadlock shape.
  IF _participant_id IS NOT NULL THEN
    PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended(_guest_id::text, 0));
  END IF;

  -- The account gate, enforced here and not only in the server function.
  -- A milestone buys a permanent collection card, and a device-local guest token
  -- is one cleared browser away from losing it — so the reward is gated on
  -- something durable. Indexed both ways by account_identities_participant_idx
  -- and account_identities_guest_idx.
  PERFORM 1 FROM public.account_identities
   WHERE (_participant_id IS NOT NULL AND participant_id = _participant_id)
      OR (_guest_id       IS NOT NULL AND guest_id       = _guest_id);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'account_required');
  END IF;

  IF _event_id IS NULL THEN
    SELECT id INTO _event_id FROM public.events WHERE active ORDER BY year DESC LIMIT 1;
  END IF;

  -- Alive (ends today) or at risk (ends yesterday). At most one run can match:
  -- a run ending today already contains yesterday.
  --
  -- A milestone earned on a streak that then died is gone, because the run no
  -- longer ends in that window. That is the cost of a claim button rather than
  -- an auto-grant, and it is stated here rather than left to be discovered in a
  -- garden: the button is in the summary on the day you earn it.
  SELECT r.started_on, r.ended_on, r.len
    INTO _started_on, _ended_on, _len
    FROM public.streak_runs(_participant_id, _guest_id) r
   WHERE r.ended_on IN (_today, _today - 1);

  IF _len IS NULL OR _len < _milestone THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_earned');
  END IF;

  -- claim_guest_packs can move a run's START backwards, by merging an older
  -- guest history onto an identity that already claimed on the shorter run. The
  -- unique index would not catch that — the key changed — so the payout would
  -- land twice. A claim whose start date falls anywhere inside this run belongs
  -- to this streak, however it was rebuilt.
  --
  -- The legitimate "a rebuilt streak re-earns" case is untouched: a dead streak's
  -- old start is outside the new run's window by construction, because the gap
  -- that killed it is what separates the two runs. A run restarted by the day-60
  -- cut-off is the same shape — the cut is what separates those two.
  IF EXISTS (
    SELECT 1 FROM public.streak_milestone_claims c
     WHERE ((_participant_id IS NOT NULL AND c.participant_id = _participant_id)
         OR (_guest_id       IS NOT NULL AND c.guest_id       = _guest_id))
       AND c.milestone = _milestone
       AND c.streak_started_on BETWEEN _started_on AND _ended_on
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'claimed');
  END IF;

  -- Checked before the claim row goes in, so an empty catalogue is a soft answer
  -- rather than a rolled-back transaction and a raw Postgres error string.
  IF NOT EXISTS (SELECT 1 FROM public.secret_cards
                  WHERE active AND public.card_is_out(goes_live_at)
                    AND art_path IS NOT NULL AND weight > 0) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'unavailable');
  END IF;

  -- The claim goes in FIRST. Reversed, a double tap pays twice: a plpgsql RETURN
  -- after the payout commits it, so there would be nothing left to roll back.
  -- This way a payout that raises takes the claim row with it.
  INSERT INTO public.streak_milestone_claims
    (participant_id, guest_id, streak_started_on, milestone, claimed_on, reward_kind, event_id)
  VALUES (_participant_id, _guest_id, _started_on, _milestone, _today, 'secret', _event_id)
  ON CONFLICT DO NOTHING
  RETURNING id INTO _claim_id;

  IF _claim_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'claimed');
  END IF;

  _pull := public.pull_bonus_secret_card(_participant_id, _guest_id, _event_id, _floor);
  -- Unreachable: the EXISTS above already proved the pool is non-empty inside
  -- this transaction, under this lock. Raised rather than returned so the claim
  -- row goes with it if that ever stops being true — nobody spends a milestone
  -- on a card that never arrived.
  IF _pull IS NULL THEN RAISE EXCEPTION 'No secret card available'; END IF;

  -- The tier goes in BESIDE the pointer, and that is the whole of this change.
  -- reward_ref names a secret_card_pulls row, and that row's `tier` is not a
  -- record — pull_secret_card and pull_bonus_secret_card both raise it in place
  -- when a later duplicate rolls better, which is the rule the vault wants and
  -- exactly the wrong one for a receipt. On a first acquisition reward_ref points
  -- at the owning pull, so a mythic pulled in October rewrote what September's
  -- rung was shown to have paid, and the history contradicted the toast the
  -- claim itself had put on screen.
  UPDATE public.streak_milestone_claims
     SET reward_ref  = (_pull->>'pullId')::uuid,
         reward_tier = _pull->>'tier'
   WHERE id = _claim_id;

  -- `floor` sits beside `milestone` and `startedOn`, NOT inside `reward`. It is a
  -- fact about the rung, not about the card — and `reward` has to stay the shape
  -- pull_secret_card hands back, which is what makes StreakSecretReward in
  -- streaks-db.server.ts an honest type. Putting it on the wire at all is for the
  -- db test that pins this CASE against STREAK_MILESTONES[].tierFloor.
  RETURN jsonb_build_object('ok', true, 'milestone', _milestone, 'streak', _len,
    'startedOn', _started_on, 'floor', _floor,
    'reward', jsonb_build_object('kind', 'secret') || _pull);
END;
$$;


CREATE OR REPLACE FUNCTION public.award_collection_trophy(_participant_id uuid, _collection text, _via text, _event_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _size  int;
  _owned int;
  _label text;
  _day   date := current_date;
BEGIN
  IF _participant_id IS NULL THEN RETURN NULL; END IF;

  -- Unsorted is not a set. `= ''` as well as NULL because the column is
  -- unconstrained text and holds both — groupBySecretCollection uses `||` rather
  -- than `??` for the same reason, and a trophy for "" would be a trophy for a
  -- shelf with no name.
  IF _collection IS NULL OR _collection = '' THEN RETURN NULL; END IF;

  -- Checked rather than trusted, for two different failures. An id that is not in
  -- secret_collections violates the foreign key above, and a raise here would
  -- abort the PULL that called this — somebody loses their card because an admin
  -- typo'd a set name. A set that exists but is hidden should not be minting
  -- public trophies either.
  --
  -- The label comes back with it so the ceremony has everything it needs from the
  -- one response. Looking it up client-side would work, but the acquiring
  -- response is the ONLY place a completion is announced — an admin grant never
  -- reaches the recipient's phone at all — and a second round trip is a second
  -- thing that can be missing at the moment it matters.
  SELECT label INTO _label FROM public.secret_collections WHERE id = _collection AND active;
  IF _label IS NULL THEN RETURN NULL; END IF;

  -- The set, and how much of it they hold, in one pass.
  --
  -- `active AND art_path IS NOT NULL` is the whole definition. Note what is NOT
  -- here: `weight > 0`. Weight removes a card from the daily draw without
  -- retiring it (see 20260728231834) — it is still real, still tradeable, still
  -- grantable — so it still counts. Excluding it would mean an admin nudging a
  -- weight to 0 silently finished somebody's set for them.
  --
  -- NOT is_duplicate is the ownership marker; four things in this schema read it
  -- that way and this is the fifth.
  SELECT count(*)::int,
         count(*) FILTER (
           WHERE EXISTS (SELECT 1 FROM public.secret_card_pulls p
                          WHERE p.secret_card_id = c.id
                            AND p.participant_id = _participant_id
                            AND NOT p.is_duplicate))::int
    INTO _size, _owned
    FROM public.secret_cards c
   WHERE c.collection = _collection
     AND c.active
     -- A card still waiting for its launch is not part of any set yet.
     AND public.card_is_out(c.goes_live_at)
     AND c.art_path IS NOT NULL;

  -- An empty set is not a finished set. Without this, a collection whose cards
  -- were all deactivated completes vacuously for all thirteen people at once, on
  -- whatever they happen to pull next.
  IF _size = 0 OR _owned < _size THEN RETURN NULL; END IF;

  -- DO NOTHING and then check what came back, rather than an EXISTS beforehand:
  -- the EXISTS would be a second read of a row this statement is about to take a
  -- lock on anyway, and under two concurrent acquisitions it is the version that
  -- can hand two callers the same trophy.
  INSERT INTO public.collection_trophies
    (participant_id, collection_id, completed_on, size_at_completion, via, event_id)
  VALUES (_participant_id, _collection, _day, _size, _via, _event_id)
  ON CONFLICT (participant_id, collection_id) DO NOTHING;

  IF NOT FOUND THEN RETURN NULL; END IF;

  RETURN jsonb_build_object('collection', _collection, 'label', _label,
                            'size', _size, 'completedOn', _day);
END;
$$;


CREATE OR REPLACE FUNCTION public.grant_secret_card(_participant_id uuid, _secret_card_id uuid, _event_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _day       date := current_date;
  _already   boolean;
  _tier      text;
  _row       public.secret_card_pulls;
  _collection text;
  _trophy    jsonb;
BEGIN
  PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Participant not found'; END IF;

  PERFORM 1 FROM public.secret_cards WHERE id = _secret_card_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Card not found'; END IF;
  -- One copy handed out early shows in a vault, and a trade would print its name in the feed.
  IF EXISTS (SELECT 1 FROM public.secret_cards
              WHERE id = _secret_card_id AND NOT public.card_is_out(goes_live_at)) THEN
    RAISE EXCEPTION 'That card is still waiting for its launch';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.secret_card_pulls
     WHERE participant_id = _participant_id
       AND secret_card_id = _secret_card_id
       AND NOT is_duplicate
  ) INTO _already;

  _tier := public.roll_secret_tier();

  INSERT INTO public.secret_card_pulls
    (participant_id, secret_card_id, pulled_on, event_id, is_duplicate, granted, tier)
  VALUES (_participant_id, _secret_card_id, _day, _event_id, _already, true, _tier)
  RETURNING * INTO _row;

  IF _already THEN
    PERFORM public.promote_best_secret_copy(_participant_id, NULL, _secret_card_id);
  END IF;

  -- The commissioner handing somebody their last card finishes the set exactly
  -- as a pull would. The ceremony cannot fire here — the recipient is somewhere
  -- else in the garden — which is why collection_trophies is published to
  -- realtime. This value is for the admin's own toast.
  IF NOT _already THEN
    SELECT c.collection INTO _collection FROM public.secret_cards c WHERE c.id = _secret_card_id;
    _trophy := public.award_collection_trophy(_participant_id, _collection, 'grant', _event_id);
  END IF;

  RETURN jsonb_build_object(
    'pullId', _row.id,
    'cardId', _row.secret_card_id,
    'day', _row.pulled_on,
    'duplicate', _row.is_duplicate,
    'tier', _row.tier,
    'granted', true,
    'completedCollection', _trophy
  );
END;
$$;


-- PostgREST answers from a cached copy of the schema, and would not find the new functions.
NOTIFY pgrst, 'reload schema';
