-- A set can belong to a party: only the people who were there find its cards in packs.
-- Safe to run more than once. It closes no set by itself and changes no odds, no price and no day.
--
-- A set is a party's when it has a row in party_sets. To give one back to everybody, delete the row.
-- Only the drawing of a card asks. Trading, selling, giving one away and finishing the set are for
-- everybody, as they are with any other card.
--
-- As with a launch, everything is decided in here, so it holds for whichever version of the app asks.

CREATE TABLE IF NOT EXISTS public.party_sets (
  -- Neither renamed nor deleted under a party: the cards carry the set's id without a foreign key,
  -- so a new id here would leave them open to everybody.
  collection text PRIMARY KEY REFERENCES public.secret_collections(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  -- What the printed code says. Never in this repository, which is public.
  code       text NOT NULL UNIQUE,
  -- When the printed code stops working. Whoever is on the list by then stays on it.
  closes_at  timestamptz NOT NULL,
  -- Long enough that nobody gets in by guessing, and as check_in_to_party reads it. A letter first,
  -- because an address reads a code like 123E456789 as a number.
  CONSTRAINT party_sets_code CHECK (code ~ '^[A-Z][A-Z0-9]{9,}$')
);

COMMENT ON TABLE public.party_sets IS 'Secret sets only the guests of a party can be dealt, and the code that puts somebody on the list. Server-only: whoever can read the code can use it.';

ALTER TABLE public.party_sets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.party_sets FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.party_sets TO service_role;


CREATE TABLE IF NOT EXISTS public.party_guests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collection     text NOT NULL REFERENCES public.party_sets(collection) ON DELETE CASCADE,
  participant_id uuid REFERENCES public.participants(id) ON DELETE CASCADE,
  guest_id       uuid,
  -- Put on the list by the commissioner rather than by the printed code.
  by_hand        boolean NOT NULL DEFAULT false,
  arrived_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT party_guests_one_identity CHECK ((participant_id IS NULL) <> (guest_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS party_guests_member_once
  ON public.party_guests (collection, participant_id) WHERE participant_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS party_guests_guest_once
  ON public.party_guests (collection, guest_id) WHERE guest_id IS NOT NULL;

COMMENT ON TABLE public.party_guests IS 'Who was at a party, and so can be dealt its set. A guest without a player is on it by their signed guest id, and moves onto their name when they get one.';

ALTER TABLE public.party_guests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.party_guests FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.party_guests TO service_role;

ALTER TABLE public.special_packs ADD COLUMN IF NOT EXISTS line_for_others text;
COMMENT ON COLUMN public.special_packs.line_for_others IS 'What the pack screen says in place of `line` to somebody the promised set is closed to.';

ALTER TABLE public.special_packs ADD COLUMN IF NOT EXISTS promised_count integer NOT NULL DEFAULT 1;
ALTER TABLE public.special_packs DROP CONSTRAINT IF EXISTS special_packs_promised_count;
ALTER TABLE public.special_packs ADD CONSTRAINT special_packs_promised_count
  CHECK (promised_count BETWEEN 1 AND card_count);
COMMENT ON COLUMN public.special_packs.promised_count IS 'How many cards of the promised set every pack that day holds at least. As many as there are, while the set has fewer.';

-- On the pack and not on the list, so that they go where the pack goes when two identities become
-- one, and are still there for somebody who was taken off the list and put back on.
ALTER TABLE public.pack_opens ADD COLUMN IF NOT EXISTS late_pull_ids uuid[] NOT NULL DEFAULT '{}'::uuid[];
COMMENT ON COLUMN public.pack_opens.late_pull_ids IS 'The cards that made up for this pack having been opened before its owner was on the party''s list. See add_party_guest. Not foreign keys: a card can be sold, and that it was given has to outlive it.';


-- The sets this person cannot be dealt from.
CREATE OR REPLACE FUNCTION public.closed_sets(_participant_id uuid, _guest_id uuid) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT COALESCE(array_agg(s.collection), '{}'::text[])
    FROM public.party_sets s
   WHERE NOT EXISTS (SELECT 1 FROM public.party_guests g
                      WHERE g.collection = s.collection
                        AND (g.participant_id = _participant_id OR g.guest_id = _guest_id));
$$;

-- A day's special pack as somebody with these sets closed to them gets it: without the promise, if it
-- is of one of those, and without those among its sets. A pack nobody promised anything in still has
-- as many cards, and its other sets. The columns are special_packs' own, in its order, because the
-- callers read it into a row of that table.
CREATE OR REPLACE FUNCTION public.special_pack_for(_day date, _closed text[])
    RETURNS TABLE (day date, card_count integer, promised_set text, sets text[], title text, line text, line_for_others text, promised_count integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT s.day, s.card_count,
         CASE WHEN c.closed THEN NULL ELSE s.promised_set END,
         ARRAY(SELECT x FROM unnest(s.sets) AS x WHERE x <> ALL (_closed)),
         s.title,
         CASE WHEN c.closed THEN s.line_for_others ELSE s.line END,
         s.line_for_others, s.promised_count
    FROM public.special_packs s
   CROSS JOIN LATERAL (SELECT COALESCE(s.promised_set = ANY (_closed), false) AS closed) c
   WHERE s.day = _day;
$$;

-- pack_held_until, asked for one person. The rule is the one from 20261228180000: a card of the
-- promised set decides alone, and without a promise the pack waits for the first of the day's cards
-- that is still to come. Somebody the promised set is closed to has no promise to wait for.
CREATE OR REPLACE FUNCTION public.pack_held_for(_day date, _closed text[]) RETURNS timestamptz
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
  SELECT CASE
           WHEN bool_or(public.card_is_out(c.goes_live_at)) FILTER (WHERE c.id IS NOT NULL) THEN NULL
           WHEN s.promised_set IS NULL THEN min(c.goes_live_at)
           ELSE COALESCE(min(c.goes_live_at), 'infinity')
         END
    FROM public.special_pack_for(_day, _closed) s
    LEFT JOIN public.secret_cards c
      ON (c.collection = s.promised_set OR (s.promised_set IS NULL AND c.collection = ANY (s.sets)))
     AND c.active AND c.art_path IS NOT NULL AND c.weight > 0
     AND (c.goes_live_at IS NULL OR c.goes_live_at < (_day + 1)::timestamptz)
   GROUP BY s.promised_set;
$$;

-- For the commissioner's screen: the pack as the people it was made for get it.
CREATE OR REPLACE FUNCTION public.pack_held_until(_day date) RETURNS timestamptz
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT public.pack_held_for(_day, '{}'::text[]);
$$;


-- Put somebody on a party's list. Asked again, it answers the same and gives nothing more.
--
-- What the day promised everybody at the party has to hold for somebody who opened that pack before
-- they were on the list. So whoever has a pack of that day with fewer cards of the set than that gets
-- the missing ones now. They are drawn by weight like any other, no two alike and none the pack held
-- already, and each rolls its own level.
CREATE OR REPLACE FUNCTION public.add_party_guest(_collection text, _participant_id uuid, _guest_id uuid, _by_hand boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _late   uuid[];
  _opened date;
  _dealt  uuid[];
  _owed   int;
  _card   uuid;
  _pull   uuid;
  _dupe   boolean;
  _event  uuid;
BEGIN
  IF (_participant_id IS NULL) = (_guest_id IS NULL) THEN
    RAISE EXCEPTION 'Exactly one of participant or guest is required';
  END IF;

  -- The lock open_pack takes, so a pack is either open by now or will know about the party.
  IF _participant_id IS NOT NULL THEN
    PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Participant not found'; END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended(_guest_id::text, 0));
  END IF;

  INSERT INTO public.party_guests (collection, participant_id, guest_id, by_hand)
  VALUES (_collection, _participant_id, _guest_id, _by_hand)
  ON CONFLICT DO NOTHING;

  -- Asked every time and not only the first, because the set may have had no card out back then. And
  -- of the pack itself rather than of what they hold: a card a friend handed them is not the one
  -- they were promised, and the one they were dealt may be sold by now.
  SELECT o.opened_on, o.late_pull_ids, held.cards,
         s.promised_count - cardinality(held.cards) - cardinality(o.late_pull_ids)
    INTO _opened, _late, _dealt, _owed
    FROM public.pack_opens o
    JOIN public.special_packs s ON s.day = o.opened_on
   CROSS JOIN LATERAL (
     SELECT COALESCE(array_agg(c.id), '{}'::uuid[]) AS cards
       FROM jsonb_array_elements(o.cards) AS slot
       JOIN public.secret_cards c ON c.id = (slot->>'id')::uuid
      WHERE c.collection = _collection) held
   WHERE s.promised_set = _collection AND o.cards IS NOT NULL
     AND (o.participant_id = _participant_id OR o.guest_id = _guest_id)
     AND cardinality(held.cards) < s.promised_count
   ORDER BY o.opened_on DESC
   LIMIT 1;

  IF _owed > 0 THEN
    SELECT id INTO _event FROM public.events WHERE active ORDER BY year DESC LIMIT 1;
    FOR _card IN
      SELECT c.id FROM public.secret_cards c
       WHERE c.collection = _collection AND c.active AND public.card_is_out(c.goes_live_at)
         AND c.art_path IS NOT NULL AND c.weight > 0
         AND c.id <> ALL (_dealt)
         AND NOT EXISTS (SELECT 1 FROM public.secret_card_pulls p
                          WHERE p.id = ANY (_late) AND p.secret_card_id = c.id)
       ORDER BY -ln(random()) / c.weight
       LIMIT _owed
    LOOP
      _dupe := EXISTS (SELECT 1 FROM public.secret_card_pulls p
                        WHERE p.secret_card_id = _card AND NOT p.is_duplicate
                          AND (p.participant_id = _participant_id OR p.guest_id = _guest_id));
      -- Filed as one more card of that day's pack, not as `granted`, so it shares the pack's fate when
      -- two identities become one. Otherwise every new guest session would bring more cards along.
      INSERT INTO public.secret_card_pulls
        (participant_id, guest_id, secret_card_id, pulled_on, event_id, is_duplicate, granted, tier)
      VALUES (_participant_id, _guest_id, _card, _opened, _event, _dupe, false, public.roll_secret_tier())
      RETURNING id INTO _pull;
      _late := _late || _pull;
      -- As open_pack does: the better copy owns the card, and only a new card can finish a set.
      IF _dupe THEN
        PERFORM public.promote_best_secret_copy(_participant_id, _guest_id, _card);
      ELSIF _participant_id IS NOT NULL THEN
        PERFORM public.award_collection_trophy(_participant_id, _collection, 'pull', _event);
      END IF;
    END LOOP;
    UPDATE public.pack_opens o SET late_pull_ids = _late
     WHERE o.opened_on = _opened
       AND (o.participant_id = _participant_id OR o.guest_id = _guest_id);
  END IF;

  -- Read back rather than remembered, so that an answer lost on the way is the same one the next
  -- time. A card they have since let go is not theirs to be shown.
  RETURN jsonb_build_object('ok', true, 'lateCardIds', (
    SELECT COALESCE(jsonb_agg(p.secret_card_id ORDER BY l.place), '[]'::jsonb)
      FROM unnest(_late) WITH ORDINALITY AS l(id, place)
      JOIN public.secret_card_pulls p ON p.id = l.id
     WHERE p.participant_id = _participant_id OR p.guest_id = _guest_id));
END;
$$;

-- What the printed code does.
CREATE OR REPLACE FUNCTION public.check_in_to_party(_participant_id uuid, _guest_id uuid, _code text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _party public.party_sets;
BEGIN
  SELECT * INTO _party FROM public.party_sets WHERE code = upper(btrim(_code));
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'unknown'); END IF;
  -- A guest who became a player while this was on its way: the phone is about to be that player, and
  -- has to ask once more as them. The lock is the one the claim holds until it is done. Only a claim
  -- of this very moment: after an older one the player has signed out here since, and the phone is a
  -- guest like any other.
  IF _guest_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(_guest_id::text, 0));
    IF EXISTS (SELECT 1 FROM public.claimed_guests
                WHERE guest_id = _guest_id AND claimed_at > now() - interval '1 minute') THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'claimed');
    END IF;
  END IF;
  -- Somebody who is on the list is told so for as long as they ask.
  IF _party.closes_at <= now()
     AND _party.collection = ANY (public.closed_sets(_participant_id, _guest_id)) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'over');
  END IF;
  RETURN public.add_party_guest(_party.collection, _participant_id, _guest_id, false);
END;
$$;

-- An identity folds into another one, and was at the party all the same.
CREATE OR REPLACE FUNCTION public.move_party_guest(_from_guest uuid, _participant_id uuid, _into_guest uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _row public.party_guests;
BEGIN
  FOR _row IN DELETE FROM public.party_guests WHERE guest_id = _from_guest RETURNING * LOOP
    UPDATE public.party_guests g SET arrived_at = LEAST(g.arrived_at, _row.arrived_at)
     WHERE g.collection = _row.collection
       AND (g.participant_id = _participant_id OR g.guest_id = _into_guest);
    IF NOT FOUND THEN
      INSERT INTO public.party_guests (collection, participant_id, guest_id, by_hand, arrived_at)
      VALUES (_row.collection, _participant_id, _into_guest, _row.by_hand, _row.arrived_at);
    END IF;
  END LOOP;

  -- And what either of them is owed, now that the packs are together: the one that has just moved
  -- may have been opened by a guest nobody knew was there. Nobody's sign-in fails over it, as over a
  -- trophy in claim_guest_secrets: the next check-in asks again.
  BEGIN
    FOR _row IN SELECT * FROM public.party_guests g
                 WHERE g.participant_id = _participant_id OR g.guest_id = _into_guest LOOP
      PERFORM public.add_party_guest(_row.collection, _participant_id, _into_guest, _row.by_hand);
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'No late cards settled: %', SQLERRM;
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.closed_sets(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.special_pack_for(date, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pack_held_for(date, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pack_held_until(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.add_party_guest(text, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_in_to_party(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.move_party_guest(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.closed_sets(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.special_pack_for(date, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.pack_held_for(date, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.pack_held_until(date) TO service_role;
GRANT EXECUTE ON FUNCTION public.add_party_guest(text, uuid, uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_in_to_party(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.move_party_guest(uuid, uuid, uuid) TO service_role;


-- The three functions that draw a card, and the two that fold one person's packs into another's. Each
-- is the latest one there was with the party and the number promised added, and nothing else in it is
-- different.

CREATE OR REPLACE FUNCTION public.open_pack(_participant_id uuid, _guest_id uuid, _event_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _day        date := current_date;
  _row        public.pack_opens;
  _special    public.special_packs;
  _closed     text[];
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

  -- Read under the lock above, which checking in at a party takes too: whichever of the two comes
  -- second sees what the first one did.
  _closed := public.closed_sets(_participant_id, _guest_id);

  -- A special pack is not dealt before its promised card is out, and the day is not spent: the
  -- people who open one at the stroke of midnight are the ones it was made for.
  IF public.pack_held_for(_day, _closed) IS NOT NULL THEN RETURN NULL; END IF;
  SELECT * INTO _special FROM public.special_pack_for(_day, _closed);

  -- ONE POOL, DISTINCT PICKS: three of them, or as many as today's special pack asks for.
  -- Efraimidis-Spirakis weighted sampling without replacement, the same trick
  -- pull_secret_card used for one card: each row draws a key of -ln(u)/w and the smallest
  -- keys win. Ordering by the key rather than re-rolling per slot is what makes the picks
  -- distinct for free.
  --
  -- On a special day two things go in front of the key. `promised` is as many cards as the day
  -- promises of one set, and `featured` is every card of that day's sets; the rest of the pool
  -- is only reached when those run out. The promised cards are drawn with keys of their own.
  -- Taking the smallest `draw` instead would leave their set with only larger keys, and the
  -- other slots would hold fewer of that set than their share. The order is shuffled last, so
  -- the promised cards are not always the first ones turned.
  FOR _pick IN
    WITH pool AS (
      SELECT ep.id, 'roster'::text AS kind, 100::numeric AS weight, NULL::text AS collection
        FROM public.event_participants ep
       WHERE _event_id IS NOT NULL AND ep.event_id = _event_id
      UNION ALL
      SELECT c.id, 'secret'::text, c.weight::numeric, c.collection
        FROM public.secret_cards c
       WHERE c.active AND public.card_is_out(c.goes_live_at)
         AND c.art_path IS NOT NULL AND c.weight > 0
         AND NOT COALESCE(c.collection = ANY (_closed), false)),
    drawn AS (
      SELECT p.id, p.kind, p.collection,
             -ln(random()) / p.weight AS draw,
             -ln(random()) / p.weight AS promise_draw
        FROM pool p),
    ranked AS (
      SELECT d.id, d.kind, d.draw,
             COALESCE(d.collection = ANY (_special.sets), false) AS featured,
             COALESCE(d.collection = _special.promised_set, false)
               AND _special.promised_count >= row_number() OVER (PARTITION BY d.collection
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
  _closed  text[] := public.closed_sets(_participant_id, _guest_id);
  _opened  boolean := EXISTS (
      SELECT 1 FROM public.pack_opens
       WHERE opened_on = _day
         AND ((_participant_id IS NOT NULL AND participant_id = _participant_id)
           OR (_guest_id IS NOT NULL AND guest_id = _guest_id)));
  _held    timestamptz;
  _special public.special_packs;
BEGIN
  -- Nothing that happens to the cards later shuts a pack somebody has already opened.
  IF NOT _opened THEN _held := public.pack_held_for(_day, _closed); END IF;
  -- And one that is shut is not described: what the day is about is part of the surprise.
  IF _held IS NULL THEN
    SELECT * INTO _special FROM public.special_pack_for(_day, _closed);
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
                 AND art_path IS NOT NULL AND weight > 0
                 AND NOT COALESCE(collection = ANY (_closed), false))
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


CREATE OR REPLACE FUNCTION public.pull_bonus_secret_card(_participant_id uuid, _guest_id uuid, _event_id uuid, _floor_tier text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _day  date := current_date;
  _closed text[];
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
  _closed := public.closed_sets(_participant_id, _guest_id);

  SELECT c.id INTO _card FROM public.secret_cards c
   WHERE c.active AND public.card_is_out(c.goes_live_at)
     AND c.art_path IS NOT NULL AND c.weight > 0
     AND NOT COALESCE(c.collection = ANY (_closed), false)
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
       AND NOT COALESCE(c.collection = ANY (_closed), false)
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


CREATE OR REPLACE FUNCTION public.claim_guest_packs(_participant_id uuid, _guest_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE _n int;
BEGIN
  IF _participant_id IS NULL OR _guest_id IS NULL THEN RETURN 0; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(_guest_id::text, 0));

  PERFORM 1 FROM public.participants WHERE id = _participant_id;
  IF NOT FOUND THEN RETURN 0; END IF;

  DELETE FROM public.pack_opens g
   WHERE g.guest_id = _guest_id
     AND EXISTS (SELECT 1 FROM public.pack_opens m
                  WHERE m.participant_id = _participant_id
                    AND m.opened_on = g.opened_on);

  UPDATE public.pack_opens
     SET participant_id = _participant_id, guest_id = NULL
   WHERE guest_id = _guest_id;

  GET DIAGNOSTICS _n = ROW_COUNT;

  -- The parties they were at come along, last: a card owed for one is decided on the packs and the
  -- cards as they stand now, and every caller has moved the cards already.
  PERFORM public.move_party_guest(_guest_id, _participant_id, NULL);
  RETURN _n;
END;
$$;


CREATE OR REPLACE FUNCTION public.merge_guest_packs(_into_guest uuid, _from_guest uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE _n integer;
BEGIN
  IF _into_guest IS NULL OR _from_guest IS NULL OR _into_guest = _from_guest THEN
    RETURN 0;
  END IF;

  IF _into_guest::text < _from_guest::text THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(_into_guest::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(_from_guest::text, 0));
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended(_from_guest::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(_into_guest::text, 0));
  END IF;

  DELETE FROM public.pack_opens source
   WHERE source.guest_id = _from_guest
     AND EXISTS (
       SELECT 1
         FROM public.pack_opens destination
        WHERE destination.guest_id = _into_guest
          AND destination.opened_on = source.opened_on
     );

  UPDATE public.pack_opens
     SET guest_id = _into_guest
   WHERE guest_id = _from_guest;

  GET DIAGNOSTICS _n = ROW_COUNT;

  -- As in claim_guest_packs.
  PERFORM public.move_party_guest(_from_guest, NULL, _into_guest);
  RETURN _n;
END;
$$;


-- PostgREST answers from a cached copy of the schema, and would not find the new functions.
NOTIFY pgrst, 'reload schema';
