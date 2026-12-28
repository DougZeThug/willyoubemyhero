-- A special pack is never dealt without the card it promises.
-- Safe to run more than once. It changes no odds, no other day and no pack that is already open.
--
-- Until now a promised set with nothing in it was passed over: the pack went out without its card,
-- and everybody's one pack of the day with it. Now that pack stays shut until the set has a card.
-- The way out, if it never gets one, is to take the promise back (Admin, Card Launch).

-- Until when a special pack is shut. NULL means it is ready, 'infinity' that nothing is on its way
-- that would open it. With a promised set, a card of that set decides alone. Without one, the pack
-- waits for the first of the day's cards that is still to come, and for nothing else.
-- One card being out is enough: a second launch later the same day must not shut a pack people have
-- been opening since midnight.
CREATE OR REPLACE FUNCTION public.pack_held_until(_day date) RETURNS timestamptz
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
  SELECT CASE
           WHEN bool_or(public.card_is_out(c.goes_live_at)) FILTER (WHERE c.id IS NOT NULL) THEN NULL
           WHEN s.promised_set IS NULL THEN min(c.goes_live_at)
           ELSE COALESCE(min(c.goes_live_at), 'infinity')
         END
    FROM public.special_packs s
    LEFT JOIN public.secret_cards c
      ON (c.collection = s.promised_set OR (s.promised_set IS NULL AND c.collection = ANY (s.sets)))
     AND c.active AND c.art_path IS NOT NULL AND c.weight > 0
     AND (c.goes_live_at IS NULL OR c.goes_live_at < (_day + 1)::timestamptz)
   WHERE s.day = _day
   GROUP BY s.day;
$$;

REVOKE ALL ON FUNCTION public.pack_held_until(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pack_held_until(date) TO service_role;

-- A set that a pack promises a card of cannot be deleted. It used to take the promise with it, so
-- deleting the empty set and adding it again was enough to lose it without a word.
ALTER TABLE public.special_packs DROP CONSTRAINT IF EXISTS special_packs_promised_set_fkey;
ALTER TABLE public.special_packs ADD CONSTRAINT special_packs_promised_set_fkey
  FOREIGN KEY (promised_set) REFERENCES public.secret_collections(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- open_pack and pack_status are the ones from 20261228120000 with that one rule added.

CREATE OR REPLACE FUNCTION public.open_pack(_participant_id uuid, _guest_id uuid, _event_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _day        date := current_date;
  _row        public.pack_opens;
  _special    public.special_packs;
  _kept       boolean := false;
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

  -- A special pack is not dealt before its promised card is out, and the day is not spent: the
  -- people who open one at the stroke of midnight are the ones it was made for.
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
      SELECT r.id, r.kind, r.draw, r.promised FROM ranked r
       ORDER BY r.promised DESC, r.featured DESC, r.draw ASC
       LIMIT COALESCE(_special.card_count, 3))
    SELECT id, kind, promised FROM dealt
     ORDER BY CASE WHEN _special.day IS NULL THEN draw ELSE random() END ASC
  LOOP
    IF _pick.kind = 'roster' THEN _roster := _roster || _pick.id; END IF;
    _kept := _kept OR _pick.promised;
    _slots := _slots || jsonb_build_object('kind', _pick.kind, 'id', _pick.id);
  END LOOP;

  -- Nothing dealable. No row is written, so the day is not spent.
  IF jsonb_array_length(_slots) = 0 THEN RETURN NULL; END IF;
  -- Asked again of the very cards in hand. The last card of the promised set can be switched off
  -- between the question above and the deal, and a pack without one is not today's pack.
  IF _special.promised_set IS NOT NULL AND NOT _kept THEN RETURN NULL; END IF;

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
  _opened  boolean := EXISTS (
      SELECT 1 FROM public.pack_opens
       WHERE opened_on = _day
         AND ((_participant_id IS NOT NULL AND participant_id = _participant_id)
           OR (_guest_id IS NOT NULL AND guest_id = _guest_id)));
  _held    timestamptz;
  _special public.special_packs;
BEGIN
  -- Nothing that happens to the cards later shuts a pack somebody has already opened.
  IF NOT _opened THEN _held := public.pack_held_until(_day); END IF;
  -- And one that is shut is not described: what the day is about is part of the surprise.
  IF _held IS NULL THEN
    SELECT * INTO _special FROM public.special_packs WHERE day = _day;
  END IF;
  RETURN jsonb_build_object(
    'day', _day,
    'openedToday', _opened,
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
    'opensAt', NULLIF(_held, 'infinity'),
    -- Shut, whether or not anybody can say until when.
    'held', _held IS NOT NULL,
    'secretsOwned', (
      SELECT count(*) FROM public.secret_card_pulls
       WHERE NOT is_duplicate
         AND ((_participant_id IS NOT NULL AND participant_id = _participant_id)
           OR (_guest_id IS NOT NULL AND guest_id = _guest_id))),
    'resetsAt', ((_day + 1)::timestamp AT TIME ZONE current_setting('TimeZone'))
  );
END;
$$;
