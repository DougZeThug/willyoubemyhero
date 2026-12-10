-- Baseline: the whole schema as of 20261009120000, squashed from the 136
-- migrations that came before it (20260724145544 to 20261009120000).
--
-- Generated with pg_dump from a clean replay of those migrations and checked
-- against it: same tables, functions, policies, grants, seed rows, realtime
-- tables and storage policies. The old files, and the reasoning in their
-- comments, are in git history before this commit; code comments that cite a
-- migration by filename point there.
--
-- It carries the version of the last squashed migration, so a database that
-- already applied 20261009120000 sees nothing pending. Never run it against
-- such a database. New migrations go in their own files after this one.

SET check_function_bodies = false;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE FUNCTION public.accept_trade_offer(_offer_id uuid, _recipient_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _offer          public.trade_offers;
  _lo             uuid;
  _hi             uuid;
  _item           record;
  _card           uuid;
  _dupe           boolean;
  _trade_id       uuid;
  _proposer_gave  jsonb;
  _recipient_gave jsonb;
  _rec            record;
  _trophy         jsonb;
  _trophies       jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO _offer FROM public.trade_offers WHERE id = _offer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Offer not found'; END IF;

  -- Raised rather than returned: the caller id comes from a verified member
  -- token, so this is somebody hand-posting another person's offer id and there
  -- is no friendly outcome to render.
  IF _offer.recipient_id <> _recipient_id THEN RAISE EXCEPTION 'Not your offer'; END IF;

  -- Returned rather than raised: a double-tap, or a phone acting on an inbox it
  -- rendered a minute ago, should get a toast rather than a stack trace.
  --
  -- A VOIDED offer says so. Since this migration most voids happen off-screen —
  -- another accept or a market buy moved one of its copies — and the recipient
  -- may still have it in an inbox rendered before that. 'resolved' told them
  -- somebody had answered it; 'voided' is the truth, and the same answer the
  -- re-validation below gives when it is the one that finds the copy gone.
  IF _offer.status = 'voided' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'voided');
  END IF;
  IF _offer.status <> 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'resolved');
  END IF;

  -- DETERMINISTIC LOCK ORDER, and the reason is the mirror-image case: Alice
  -- accepting Bob's offer at the same instant Bob accepts Alice's. Locking
  -- "proposer then recipient" would have the two transactions take the same two
  -- rows in opposite orders, which is a deadlock. Sorted, they queue instead.
  --
  -- These are also the rows pull_secret_card locks, so a trade and a daily pull
  -- touching the same person serialise against each other for free.
  _lo := least(_offer.proposer_id, _offer.recipient_id);
  _hi := greatest(_offer.proposer_id, _offer.recipient_id);
  PERFORM 1 FROM public.participants WHERE id = _lo FOR UPDATE;
  PERFORM 1 FROM public.participants WHERE id = _hi FOR UPDATE;

  -- Lock every staked row before re-reading it, so the re-validation below and
  -- the transfers after it see the same world.
  PERFORM 1
     FROM public.card_copies cc
     JOIN public.trade_offer_items i
       ON i.kind = 'roster' AND i.card_copy_id = cc.id
    WHERE i.offer_id = _offer_id
      FOR UPDATE OF cc;

  PERFORM 1
     FROM public.secret_card_pulls sp
     JOIN public.trade_offer_items i
       ON i.kind = 'secret' AND i.secret_pull_id = sp.id
    WHERE i.offer_id = _offer_id
      FOR UPDATE OF sp;

  -- RE-VALIDATE, then RETURN rather than RAISE. A raise would roll the
  -- transaction back, and the void written just above it with it — leaving the
  -- offer pending and the same failure waiting to happen on every retry.
  IF EXISTS (
    SELECT 1 FROM public.trade_offer_items i
     WHERE i.offer_id = _offer_id
       AND NOT public.trade_item_is_spare(
             CASE i.giver_side WHEN 'proposer' THEN _offer.proposer_id ELSE _offer.recipient_id END,
             i.kind, i.card_copy_id, i.secret_pull_id)
  ) OR NOT public.trade_leaves_a_copy(_offer_id)
    OR NOT public.trade_has_both_sides(_offer_id) THEN
    UPDATE public.trade_offers
       SET status = 'voided', resolved_at = now()
     WHERE id = _offer_id;
    RETURN jsonb_build_object('ok', false, 'reason', 'voided');
  END IF;

  -- Ordered by id so the two secret copies of one card in a single offer resolve
  -- in a fixed order — the first becomes the receiver's ownership row and the
  -- second a duplicate, rather than that depending on scan order.
  FOR _item IN
    SELECT i.kind,
           i.card_copy_id,
           i.secret_pull_id,
           -- Which card the copy is OF, read off the copy rather than stored on
           -- the item: one source of truth, and it cannot drift from the row the
           -- transfer below actually moves. LEFT, because a secret item has no copy.
           cc.event_participant_id,
           CASE i.giver_side WHEN 'proposer' THEN _offer.proposer_id
                             ELSE _offer.recipient_id END AS giver_id,
           CASE i.giver_side WHEN 'proposer' THEN _offer.recipient_id
                             ELSE _offer.proposer_id END AS receiver_id
      FROM public.trade_offer_items i
      LEFT JOIN public.card_copies cc ON cc.id = i.card_copy_id
     WHERE i.offer_id = _offer_id
     ORDER BY i.id
  LOOP
    IF _item.kind = 'roster' THEN
      -- THE FINISH TRAVELS, because the copy does. Re-parenting one card_copies
      -- row moves the actual thing that was rolled, rather than copying a
      -- person-level "best" from one row to another — which is why this used to
      -- hand over a standard card however good the copy was.
      --
      -- acquired_on is cleared for the same reason accept sets granted = true on
      -- a secret: the receiver may have pulled this very card today, and a traded
      -- copy carrying that date would collide on card_copies_one_pull_per_day and
      -- abort the whole accept. It is also true on its own terms — a card that
      -- arrived in a trade was not that person's pull for that day.
      UPDATE public.card_copies
         SET participant_id = _item.receiver_id,
             source         = 'trade',
             acquired_on    = NULL
       WHERE id = _item.card_copy_id;

      -- Both sides recomputed from the copies they now hold. The giver's best
      -- finish can FALL here — trade away your only platinum and standard is the
      -- honest answer — which is the one place in the app where that column moves
      -- downwards, and why mergeCollection stopped taking the better of the two.
      PERFORM public.resync_card_pull(_item.giver_id, _item.event_participant_id);
      PERFORM public.resync_card_pull(_item.receiver_id, _item.event_participant_id);
    ELSE
      SELECT sp.secret_card_id INTO _card
        FROM public.secret_card_pulls sp WHERE sp.id = _item.secret_pull_id;

      -- Does the receiver already own this one? Same question claim_guest_secrets
      -- asks when it merges a guest's pulls onto a claimed player, and the same
      -- answer: an already-owned card arrives as a duplicate rather than a second
      -- ownership row, which is what secret_card_pulls_owned_once requires.
      SELECT EXISTS (
        SELECT 1 FROM public.secret_card_pulls o
         WHERE o.participant_id = _item.receiver_id
           AND o.secret_card_id = _card
           AND NOT o.is_duplicate
      ) INTO _dupe;

      -- granted = true ALWAYS, and this is the single most important line in the
      -- file. secret_card_pulls_one_per_day is UNIQUE (participant_id, pulled_on)
      -- WHERE NOT granted: leave granted false and re-parenting a row aborts the
      -- whole accept whenever the receiver already pulled on the day the traded
      -- copy was pulled — which, since everyone pulls daily, is the common case
      -- rather than an edge one. It is also true on its own terms: a card that
      -- arrived in a trade was not that person's pull for that day.
      --
      -- tier travels with the row untouched. Unlike an edition it is server-rolled
      -- by roll_secret_tier(), so it is a fact about the copy rather than a claim.
      UPDATE public.secret_card_pulls
         SET participant_id = _item.receiver_id,
             is_duplicate   = _dupe,
             granted        = true
       WHERE id = _item.secret_pull_id;

      -- The giver may have just handed over the row that said they own this card.
      -- If they still hold copies, one of them takes over; if they held only the
      -- one, they own none of it now, which is exactly what trading it away means.
      -- The receiver's side is settled after the trophy loop below.
      PERFORM public.resync_secret_ownership(_item.giver_id, _card);
    END IF;
  END LOOP;

  -- WHAT THIS TRADE FINISHED.
  --
  -- Here rather than inside the loop above, because resync_secret_ownership has
  -- to have settled every giver's side first — mid-loop, a set can read complete
  -- against a row that is about to move on. Still inside the two sorted
  -- participant locks taken at the top, which is what makes this atomic with the
  -- transfer.
  --
  -- Reading sp.participant_id AFTER the transfer is what makes it the receiver:
  -- the UPDATE above already re-parented the row, so there is no giver_side to
  -- re-derive. A dupe cannot finish anything, so it is filtered out rather than
  -- leaned on the helper's idempotence.
  --
  -- PLURAL, unlike pull and grant. A two-way trade genuinely can finish a set on
  -- both sides at once, and collapsing that to one would silently drop somebody's
  -- ceremony.
  FOR _rec IN
    SELECT DISTINCT sp.participant_id AS receiver_id, c.collection
      FROM public.trade_offer_items i
      JOIN public.secret_card_pulls sp ON sp.id = i.secret_pull_id
      JOIN public.secret_cards      c  ON c.id  = sp.secret_card_id
     WHERE i.offer_id = _offer_id
       AND i.kind = 'secret'
       AND NOT sp.is_duplicate
       AND c.collection IS NOT NULL
  LOOP
    _trophy := public.award_collection_trophy(_rec.receiver_id, _rec.collection,
                                              'trade', _offer.event_id);
    IF _trophy IS NOT NULL THEN
      _trophies := _trophies || jsonb_build_array(_trophy || jsonb_build_object('participantId', _rec.receiver_id));
    END IF;
  END LOOP;

  -- A BETTER COPY ARRIVING TAKES OWNERSHIP, the rule every other way of adding
  -- a copy follows. Before this a better copy received in a trade sat as a
  -- duplicate under a worse owner. After the trophy loop on purpose: that loop
  -- reads a moved row's `is_duplicate` as "the receiver did not hold this card
  -- before", and a promotion here would make an arrival that took over an
  -- existing card look like a new one. Still inside both participant locks.
  FOR _rec IN
    SELECT DISTINCT sp.participant_id AS receiver_id, sp.secret_card_id
      FROM public.trade_offer_items i
      JOIN public.secret_card_pulls sp ON sp.id = i.secret_pull_id
     WHERE i.offer_id = _offer_id
       AND i.kind = 'secret'
  LOOP
    PERFORM public.promote_best_secret_copy(_rec.receiver_id, NULL, _rec.secret_card_id);
  END LOOP;

  -- THE PUBLIC RECORD, built by trade_summary and nowhere else. It used to be two
  -- copies of one query inlined here, which is how it got lost: 20260825000127
  -- taught both of them to name the secret, and 20260825120000 re-created this
  -- function from a copy that predated that and silently reverted it. Migrations
  -- apply in filename order, both files looked right in isolation, and nothing
  -- failed. One definition cannot drift from itself.
  _proposer_gave := public.trade_summary(_offer_id, 'proposer');

  _recipient_gave := public.trade_summary(_offer_id, 'recipient');

  UPDATE public.trade_offers
     SET status = 'accepted', resolved_at = now()
   WHERE id = _offer_id;

  INSERT INTO public.trades
    (event_id, offer_id, proposer_id, recipient_id, proposer_gave, recipient_gave)
  VALUES (_offer.event_id, _offer_id, _offer.proposer_id, _offer.recipient_id,
          _proposer_gave, _recipient_gave)
  RETURNING id INTO _trade_id;

  -- EVERY OTHER STAKE ON A COPY THAT JUST MOVED GOES WITH IT. Stakes are
  -- copy-specific: an offer or a listing names this row, not the card, so once the
  -- row has a new owner nothing still naming it can ever settle — the accept or
  -- buy re-validation would void it. Left standing, though, it blocked the NEW
  -- owner: mill, sell and re-roll refuse a copy staked on ANY pending offer or
  -- active listing, and list_card_for_dust answers already_listed and counts the
  -- stale offer against their commitments. They could not use a card they owned
  -- until somebody else pressed a button.
  --
  -- Voided here rather than loosening those checks to "staked by the current
  -- owner": trade_offer_items and market_listings cascade from the copy, so
  -- milling a copy somebody else's offer still names would silently shrink that
  -- offer, and a smaller offer can still be accepted.
  --
  -- Only offers naming a MOVED row. One staking a different copy of the same card
  -- is untouched — trading away one of three copies does not invalidate an offer
  -- on another. The listing gets 'voided', the word buy_market_listing already
  -- writes for one whose card had moved on.
  --
  -- SKIP LOCKED, because a row somebody else holds is one an accept, buy or
  -- answer is already deciding: those take the offer (or listing) first and the
  -- participants second, so waiting here, under the participant locks, is a
  -- deadlock. Whatever is holding it re-validates under the participant locks
  -- once this commits and finds the copy gone.
  UPDATE public.trade_offers o
     SET status = 'voided', resolved_at = now()
   WHERE o.id IN (
     SELECT s.id FROM public.trade_offers s
      WHERE s.status = 'pending'
        AND s.id <> _offer_id
        AND s.id IN (
          SELECT i.offer_id FROM public.trade_offer_items i
           WHERE i.card_copy_id IN (SELECT m.card_copy_id FROM public.trade_offer_items m
                                     WHERE m.offer_id = _offer_id AND m.card_copy_id IS NOT NULL)
              OR i.secret_pull_id IN (SELECT m.secret_pull_id FROM public.trade_offer_items m
                                       WHERE m.offer_id = _offer_id AND m.secret_pull_id IS NOT NULL))
        FOR NO KEY UPDATE OF s SKIP LOCKED);

  UPDATE public.market_listings l
     SET status = 'voided', resolved_at = now()
   WHERE l.id IN (
     SELECT x.id FROM public.market_listings x
      WHERE x.status = 'active'
        AND (x.card_copy_id IN (SELECT m.card_copy_id FROM public.trade_offer_items m
                                 WHERE m.offer_id = _offer_id AND m.card_copy_id IS NOT NULL)
          OR x.secret_pull_id IN (SELECT m.secret_pull_id FROM public.trade_offer_items m
                                   WHERE m.offer_id = _offer_id AND m.secret_pull_id IS NOT NULL))
        FOR NO KEY UPDATE OF x SKIP LOCKED);

  -- AND EVERY STAKE THE GIVING LEAVES UNABLE TO SETTLE. A roster spare is a
  -- copy beyond the first, so giving one copy away can turn another copy of the
  -- same card from a spare into the giver's last: Alice holds c1 and c2, stakes
  -- c1 on one offer and c2 on another, and once c1 goes the c2 offer would take
  -- her last copy. It can never be accepted (trade_item_is_spare refuses it under
  -- lock), but left pending it blocks her milling or re-rolling c2, exactly the
  -- stale-stake trap above. So for each party who GAVE a card here, their other
  -- stakes on that same card are re-asked the accept's own questions — is each
  -- item still a spare (trade_item_is_spare), and does the offer as a whole
  -- still leave them a copy (trade_leaves_a_copy) — and voided when either now
  -- says no. Both are plain STABLE reads, so they add no lock to the order. Offers and listings on any other card are not looked at,
  -- and one that still passes stays, so nothing settleable is taken away. The
  -- buy path's re-validation is the same trade_item_is_spare call, so a listing
  -- is judged by exactly what a buyer would hit. Same SKIP LOCKED, same reason.
  UPDATE public.trade_offers o
     SET status = 'voided', resolved_at = now()
   WHERE o.id IN (
     SELECT s.id FROM public.trade_offers s
      WHERE s.status = 'pending'
        AND s.id <> _offer_id
        AND EXISTS (
          SELECT 1
            FROM public.trade_offer_items j
            LEFT JOIN public.card_copies       jc ON jc.id = j.card_copy_id
            LEFT JOIN public.secret_card_pulls jp ON jp.id = j.secret_pull_id
            JOIN public.trade_offer_items      m  ON m.offer_id = _offer_id
            LEFT JOIN public.card_copies       mc ON mc.id = m.card_copy_id
            LEFT JOIN public.secret_card_pulls mp ON mp.id = m.secret_pull_id
           WHERE j.offer_id = s.id
             AND (CASE j.giver_side WHEN 'proposer' THEN s.proposer_id ELSE s.recipient_id END)
               = (CASE m.giver_side WHEN 'proposer' THEN _offer.proposer_id ELSE _offer.recipient_id END)
             AND ((j.kind = 'roster' AND m.kind = 'roster'
                   AND jc.event_participant_id = mc.event_participant_id)
               OR (j.kind = 'secret' AND m.kind = 'secret'
                   AND jp.secret_card_id = mp.secret_card_id))
             AND (NOT public.trade_item_is_spare(
                        CASE j.giver_side WHEN 'proposer' THEN s.proposer_id ELSE s.recipient_id END,
                        j.kind, j.card_copy_id, j.secret_pull_id)
                  -- Each copy still a spare on its own, but the offer stakes
                  -- enough of them to take the last: accept's other refusal.
                  OR NOT public.trade_leaves_a_copy(s.id)))
        FOR NO KEY UPDATE OF s SKIP LOCKED);

  UPDATE public.market_listings l
     SET status = 'voided', resolved_at = now()
   WHERE l.id IN (
     SELECT x.id FROM public.market_listings x
      WHERE x.status = 'active'
        AND EXISTS (
          SELECT 1
            FROM public.trade_offer_items      m
            LEFT JOIN public.card_copies       mc ON mc.id = m.card_copy_id
            LEFT JOIN public.secret_card_pulls mp ON mp.id = m.secret_pull_id
            LEFT JOIN public.card_copies       xc ON xc.id = x.card_copy_id
            LEFT JOIN public.secret_card_pulls xp ON xp.id = x.secret_pull_id
           WHERE m.offer_id = _offer_id
             AND x.seller_id
               = (CASE m.giver_side WHEN 'proposer' THEN _offer.proposer_id ELSE _offer.recipient_id END)
             AND ((x.kind = 'roster' AND m.kind = 'roster'
                   AND xc.event_participant_id = mc.event_participant_id)
               OR (x.kind = 'secret' AND m.kind = 'secret'
                   AND xp.secret_card_id = mp.secret_card_id)))
        AND NOT public.trade_item_is_spare(x.seller_id, x.kind, x.card_copy_id, x.secret_pull_id)
        FOR NO KEY UPDATE OF x SKIP LOCKED);

  RETURN jsonb_build_object('ok', true, 'tradeId', _trade_id,
                            'completedCollections', _trophies);
END;
$$;


CREATE FUNCTION public.adopt_card_copies(_participant_id uuid, _event_participant_ids uuid[], _editions text[] DEFAULT NULL::text[]) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _n  int := 0;
  _ep record;
BEGIN
  IF _participant_id IS NULL OR _event_participant_ids IS NULL THEN RETURN 0; END IF;

  -- Two sign-ins racing on one account are settled by the ledger's primary key
  -- below either way. The lock is for the other writers that hold this row —
  -- record_card_pulls and mill_card_copy — so the "no copy held yet" read cannot
  -- interleave with a pack landing or a copy leaving.
  PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;

  -- Active roster only. A guest's pack is dealt from the live event's roster and
  -- nothing else, so an id from another event is not a card this phone could
  -- honestly hold — it is skipped, the same way an unknown id is.
  WITH wanted AS (
    SELECT DISTINCT ep.id
      FROM unnest(_event_participant_ids) AS t(id)
      JOIN public.event_participants ep ON ep.id = t.id
      JOIN public.events e ON e.id = ep.event_id AND e.active
  ),
  -- Noted before filing, and noted even for a card they already hold: the
  -- ledger says "this pair has been through adoption", not "a copy was filed".
  noted AS (
    INSERT INTO public.card_adoptions (participant_id, event_participant_id)
    SELECT _participant_id, id FROM wanted
    ON CONFLICT DO NOTHING
    RETURNING event_participant_id
  )
  INSERT INTO public.card_copies
    (participant_id, event_participant_id, edition, acquired_on, source, edition_asserted_by)
  SELECT _participant_id, n.event_participant_id, 'standard', NULL, 'adopt', 'client'
    FROM noted n
   WHERE NOT EXISTS (
     SELECT 1 FROM public.card_copies c
      WHERE c.participant_id = _participant_id
        AND c.event_participant_id = n.event_participant_id);

  GET DIAGNOSTICS _n = ROW_COUNT;

  FOR _ep IN
    SELECT DISTINCT ep.id
      FROM unnest(_event_participant_ids) AS t(id)
      JOIN public.event_participants ep ON ep.id = t.id
  LOOP
    PERFORM public.resync_card_pull(_participant_id, _ep.id);
  END LOOP;

  RETURN _n;
END;
$$;


CREATE FUNCTION public.attach_device_to_player(_participant_id uuid, _guest_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _name    text;
  _user    uuid;
  _bound   uuid;
  _secrets int;
BEGIN
  SELECT name INTO _name FROM public.participants WHERE id = _participant_id FOR UPDATE;
  IF _name IS NULL THEN
    RAISE EXCEPTION 'No such player';
  END IF;

  -- An account sitting on this device with no player of its own would keep
  -- acting as a guest on its next visit, re-stranding new pulls.
  SELECT user_id, participant_id INTO _user, _bound
    FROM public.account_identities WHERE guest_id = _guest_id FOR UPDATE;
  IF _user IS NOT NULL AND _bound IS NULL THEN
    -- guest_id cleared in the same statement: account_identities_one_kind allows
    -- exactly one, and the TypeScript this replaced set the participant while
    -- leaving the guest id in place — so the repair raised a check violation and
    -- took the rest of the rescue down with it.
    UPDATE public.account_identities
       SET participant_id = _participant_id, guest_id = NULL
     WHERE user_id = _user;
  END IF;

  PERFORM public.claim_guest_secrets(_participant_id, _guest_id);
  -- Packs first, then the claims keyed off them: a claim left behind on the dead
  -- guest id reads as unclaimed on this identity and pays its milestone again.
  PERFORM public.claim_guest_packs(_participant_id, _guest_id);
  PERFORM public.claim_guest_streak_milestones(_participant_id, _guest_id);
  -- Reactions and comments, or the next tap on an emoji doubles it.
  PERFORM public.claim_guest_social(_participant_id, _guest_id);

  SELECT count(*)::int INTO _secrets
    FROM public.secret_card_pulls WHERE participant_id = _participant_id;

  RETURN jsonb_build_object('name', _name, 'secrets', _secrets);
END;
$$;


CREATE FUNCTION public.award_collection_trophy(_participant_id uuid, _collection text, _via text, _event_id uuid) RETURNS jsonb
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


CREATE FUNCTION public.backfill_collection_trophies() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _rec record;
  _n   int := 0;
BEGIN
  FOR _rec IN
    SELECT DISTINCT p.participant_id, c.collection
      FROM public.secret_card_pulls p
      JOIN public.secret_cards c ON c.id = p.secret_card_id
     WHERE p.participant_id IS NOT NULL
       AND NOT p.is_duplicate
       AND c.collection IS NOT NULL
  LOOP
    -- NULL back means "not complete" or "already had it", and both are the normal
    -- answer here. Only a trophy minted by this call is counted.
    IF public.award_collection_trophy(_rec.participant_id, _rec.collection,
                                      'backfill', NULL) IS NOT NULL THEN
      _n := _n + 1;
    END IF;
  END LOOP;
  RETURN _n;
END;
$$;


CREATE FUNCTION public.bind_account_to_player(_user_id uuid, _participant_id uuid, _guest_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _name        text;
  _bound       uuid;
  _bound_name  text;
  _prior_guest uuid;
  _merged      int := 0;
BEGIN
  -- Participant row first, then the account row, then the guest locks the three
  -- claims take for themselves. The order is fixed and shared with
  -- attach_device_to_player (which this migration re-orders to match), because
  -- the two can be running at once on the same device — a commissioner filing a
  -- loose handset while its owner claims their paper code — and opposite orders
  -- are a deadlock rather than a queue.
  SELECT name INTO _name FROM public.participants WHERE id = _participant_id FOR UPDATE;
  IF _name IS NULL THEN
    RAISE EXCEPTION 'No such player';
  END IF;

  -- The read is only a fast path; the write has to be the guard, or two
  -- concurrent binds both see an unbound row and the last one silently wins.
  INSERT INTO public.account_identities (user_id, participant_id, guest_id)
  VALUES (_user_id, _participant_id, NULL)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT participant_id, guest_id INTO _bound, _prior_guest
    FROM public.account_identities WHERE user_id = _user_id FOR UPDATE;

  -- Guest -> member is an upgrade and is taken. A DIFFERENT roster player is
  -- refused rather than overwritten: syncAccount treats this row as
  -- authoritative, so taking it over would re-mint every other device onto the
  -- new player and strand the first identity with no way back.
  IF _bound IS NULL THEN
    UPDATE public.account_identities
       SET participant_id = _participant_id, guest_id = NULL
     WHERE user_id = _user_id;
    _bound := _participant_id;
  END IF;

  -- Whoever the row actually belongs to now gets the collection — including when
  -- that is not who we were asked to bind. The cards were never the thing in
  -- dispute, and leaving them behind is how a device ends up stranded.
  _prior_guest := COALESCE(_prior_guest, _guest_id);
  IF _prior_guest IS NOT NULL THEN
    _merged := public.claim_guest_secrets(_bound, _prior_guest);
    -- Packs first, then the claims keyed off them: a claim left behind on the
    -- dead guest id reads as unclaimed on this identity and pays its milestone
    -- again.
    PERFORM public.claim_guest_packs(_bound, _prior_guest);
    PERFORM public.claim_guest_streak_milestones(_bound, _prior_guest);
    -- Reactions and comments, or the next tap on an emoji doubles it.
    PERFORM public.claim_guest_social(_bound, _prior_guest);
  END IF;

  SELECT name INTO _bound_name FROM public.participants WHERE id = _bound;

  RETURN jsonb_build_object(
    'bound', _bound = _participant_id,
    'boundParticipantId', _bound,
    'boundName', _bound_name,
    'name', _name,
    'mergedGuest', _prior_guest,
    'secrets', _merged
  );
END;
$$;


CREATE FUNCTION public.buy_bonus_secret_pull(_participant_id uuid, _event_id uuid, _request_id uuid) RETURNS jsonb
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
                  WHERE active AND art_path IS NOT NULL AND weight > 0) THEN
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


CREATE FUNCTION public.buy_market_listing(_participant_id uuid, _listing_id uuid, _request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _listing    public.market_listings;
  _copy       public.card_copies;
  _pull       public.secret_card_pulls;
  _lo         uuid;
  _hi         uuid;
  _bal        int;
  _dupe       boolean;
  _collection text;
  _trophy     jsonb;
  _prior      jsonb;
  _out        jsonb;
BEGIN
  IF _participant_id IS NULL OR _listing_id IS NULL OR _request_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  -- BEFORE THE LOCK AND BEFORE ANYTHING ELSE. A refused call should touch no
  -- rows at all, and this is the cheapest possible way to say no.
  IF NOT public.dust_enabled() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'disabled');
  END IF;

  -- The listing first, and this row lock is what serialises two buyers racing the
  -- same shelf entry: the loser blocks here and reads `sold` on the other side.
  SELECT * INTO _listing FROM public.market_listings
   WHERE id = _listing_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;

  -- Buying your own listing would move a copy to itself and write a pair of
  -- ledger rows that cancel out — harmless, and still meaningless. Refused with a
  -- reason of its own so the button can say "that one's yours" rather than
  -- pretending something happened.
  IF _listing.seller_id = _participant_id THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'own_listing');
  END IF;

  -- DETERMINISTIC LOCK ORDER, and the reason is the mirror-image case:
  -- Alice buying Bob's listing at the same instant Bob buys Alice's. Locking
  -- "seller then buyer" would have the two transactions take the same two rows in
  -- opposite orders, which is a deadlock. Sorted, they queue instead. These are
  -- also the rows pull_secret_card and every dust RPC lock, so a sale and a daily
  -- pull touching the same person serialise against each other for free.
  _lo := least(_listing.seller_id, _participant_id);
  _hi := greatest(_listing.seller_id, _participant_id);
  PERFORM 1 FROM public.participants WHERE id = _lo FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;
  PERFORM 1 FROM public.participants WHERE id = _hi FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;

  -- A lost response on a purchase is the worst bug this feature could ship, and
  -- the listing id alone cannot key it — a retry and a genuine second attempt on
  -- the same listing are indistinguishable by it. Same rule as
  -- buy_bonus_secret_pull: the caller mints one id per tap and reuses it on retry.
  SELECT detail INTO _prior FROM public.dust_ledger
   WHERE participant_id = _participant_id
     AND reason = 'market_buy'
     AND detail->>'requestId' = _request_id::text;
  IF FOUND THEN RETURN _prior->'outcome'; END IF;

  -- AND THE STATUS CHECK COMES AFTER THE REPLAY, WHICH IS THE WHOLE POINT OF THE
  -- ORDER. A retry of a SUCCESSFUL buy finds the listing already 'sold' — sold to
  -- this very caller — so a status check placed first would answer somebody's own
  -- purchase with a refusal and leave them looking for the dust they spent. The
  -- replay above hands back what they already bought; only a caller who has NOT
  -- bought this listing reaches here.
  --
  -- Returned rather than raised: somebody else got there first, or the seller took
  -- it down, or it voided. 'resolved' is the word accept_trade_offer already uses.
  IF _listing.status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'resolved');
  END IF;

  -- Lock the staked row before re-reading it, so the re-validation below and the
  -- transfer after it see the same world.
  IF _listing.kind = 'roster' THEN
    SELECT * INTO _copy FROM public.card_copies
     WHERE id = _listing.card_copy_id FOR UPDATE;
  ELSE
    SELECT * INTO _pull FROM public.secret_card_pulls
     WHERE id = _listing.secret_pull_id FOR UPDATE;
  END IF;

  -- RE-VALIDATE, then VOID AND RETURN rather than RAISE. A raise would roll the
  -- transaction back, and the void written just above it with it — leaving the
  -- listing active and the same failure waiting on every retry. This is where a
  -- card the seller has since milled or sold leaves the shelf. (One they traded
  -- is already off it: accept_trade_offer voids the listings of every copy it
  -- moves, since 20261006130000. This stays as the backstop for a listing that
  -- accept had to skip because this very buy held its lock.)
  --
  -- trade_item_is_spare answers ownership and spare-ness in one call: its roster
  -- branch requires the copy to still be the seller's AND a second one to remain,
  -- which is what keeps the seller's card_pulls row — the public "Packed by N" —
  -- alive through the sale. Two listings of a pair both selling is exactly what
  -- this catches: the first sale leaves one copy, so the second fails here.
  IF NOT public.trade_item_is_spare(
           _listing.seller_id, _listing.kind, _listing.card_copy_id, _listing.secret_pull_id) THEN
    UPDATE public.market_listings
       SET status = 'voided', resolved_at = now()
     WHERE id = _listing_id;
    RETURN jsonb_build_object('ok', false, 'reason', 'voided');
  END IF;

  -- The lock came before this read, and that ordering is the entire overdraft
  -- guard. Reading first lets two concurrent buys both see the same balance and
  -- both spend it; there is no CHECK that can catch it, because the invariant is
  -- over a sum. Under READ COMMITTED this is a separate statement taking a fresh
  -- snapshot AFTER the lock is granted, so the second buy sees the first's debit.
  _bal := public.dust_balance(_participant_id);
  IF _bal < _listing.price THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'insufficient',
                              'balance', _bal, 'price', _listing.price);
  END IF;

  -- ONE STATEMENT, TWO ROWS, SUMMING TO ZERO, and the single statement is the
  -- point rather than a tidiness. "No house cut, nothing minted" is then a
  -- property of one INSERT rather than of two INSERTs staying in step across
  -- every future edit — there is no code path that can write a debit without its
  -- credit. dust_ledger_earn_once keys on (participant_id, reason, ref) and these
  -- two differ in BOTH of the first two columns, so they cannot collide with each
  -- other; the index only catches a genuine repeat of either.
  --
  -- And the money moves BEFORE the card does, the rule buy_bonus_secret_pull
  -- keeps: reversed, a payout that raised would already have handed over a card
  -- nobody paid for.
  INSERT INTO public.dust_ledger (participant_id, delta, reason, ref, detail)
  VALUES (_participant_id, -_listing.price, 'market_buy', _listing_id,
          jsonb_build_object('requestId', _request_id,
                             'listingId', _listing_id,
                             'sellerId', _listing.seller_id,
                             'kind', _listing.kind)),
         (_listing.seller_id, _listing.price, 'market_sale', _listing_id,
          jsonb_build_object('listingId', _listing_id,
                             'buyerId', _participant_id,
                             'kind', _listing.kind))
  -- The backstop under the status flip above, which is the real guard: a listing
  -- goes 'sold' once, so a second buy is refused before it reaches here.
  ON CONFLICT DO NOTHING;

  -- ---- AND ONLY THEN THE CARD ----
  IF _listing.kind = 'roster' THEN
    -- THE FINISH TRAVELS, because the copy does — the same re-parenting
    -- accept_trade_offer does rather than copying a person-level best from one row
    -- to another. edition_asserted_by travels untouched too, so a copy Postgres
    -- rolled still mills at its full rate for the buyer and a hand-asserted one
    -- still mills at the floor. Buying cannot launder a forged finish.
    --
    -- acquired_on is cleared for the reason the accept clears it: the buyer may
    -- have pulled this very card today, and a bought copy carrying that date would
    -- collide on card_copies_one_pull_per_day and abort the whole sale. It is also
    -- true on its own terms — a card you bought was not your pull for that day.
    UPDATE public.card_copies
       SET participant_id = _participant_id,
           source         = 'market',
           acquired_on    = NULL
     WHERE id = _listing.card_copy_id;

    -- Both sides recomputed from the copies they now hold. The seller's best
    -- finish can FALL here — sell your only platinum and standard is the honest
    -- answer — which is the second place in the app where that column moves down.
    PERFORM public.resync_card_pull(_listing.seller_id, _copy.event_participant_id);
    PERFORM public.resync_card_pull(_participant_id, _copy.event_participant_id);
  ELSE
    -- Does the buyer already own this one? An already-owned card arrives as a
    -- duplicate rather than a second ownership row, which is what
    -- secret_card_pulls_owned_once requires.
    SELECT EXISTS (
      SELECT 1 FROM public.secret_card_pulls o
       WHERE o.participant_id = _participant_id
         AND o.secret_card_id = _pull.secret_card_id
         AND NOT o.is_duplicate
    ) INTO _dupe;

    -- granted = true ALWAYS, and it is the single most important line in this
    -- branch. secret_card_pulls_one_per_day is UNIQUE (participant_id, pulled_on)
    -- WHERE NOT granted: leave granted false and re-parenting the row aborts the
    -- whole sale whenever the buyer already pulled on the day the bought copy was
    -- pulled — which, since everyone pulls daily, is the common case. It is also
    -- what stops a bought secret masquerading as the buyer's unspent daily slot.
    --
    -- tier travels with the row untouched. Unlike an edition it is server-rolled
    -- by roll_secret_tier(), so it is a fact about the copy rather than a claim.
    UPDATE public.secret_card_pulls
       SET participant_id = _participant_id,
           is_duplicate   = _dupe,
           granted        = true
     WHERE id = _listing.secret_pull_id;

    -- The seller may have just handed over the row that said they own this card.
    -- If they still hold copies one of them takes over; if they held only the one,
    -- they own none of it now, which is exactly what selling it means.
    PERFORM public.resync_secret_ownership(_listing.seller_id, _pull.secret_card_id);

    -- And on the buyer's side a better copy arriving takes ownership, the rule
    -- every other way of adding a copy follows. The trophy check below reads
    -- _dupe, not the row, so this cannot make an arrival look like a new card.
    IF _dupe THEN
      PERFORM public.promote_best_secret_copy(_participant_id, NULL, _pull.secret_card_id);
    END IF;
  END IF;

  UPDATE public.market_listings
     SET status = 'sold', buyer_id = _participant_id, resolved_at = now()
   WHERE id = _listing_id;

  -- And the offers that named the copy just bought, for the reason accept_trade_offer
  -- gives at length (20261006130000): they can never settle now, and left pending
  -- they stop the buyer milling, selling, re-rolling or listing what they paid for.
  -- SKIP LOCKED for the same deadlock: an accept holds its offer before it waits
  -- on the participant rows this buy holds, and re-validates once this commits.
  UPDATE public.trade_offers o
     SET status = 'voided', resolved_at = now()
   WHERE o.id IN (
     SELECT s.id FROM public.trade_offers s
      WHERE s.status = 'pending'
        AND s.id IN (
          SELECT i.offer_id FROM public.trade_offer_items i
           WHERE (_listing.kind = 'roster' AND i.card_copy_id = _listing.card_copy_id)
              OR (_listing.kind = 'secret' AND i.secret_pull_id = _listing.secret_pull_id))
        FOR NO KEY UPDATE OF s SKIP LOCKED);

  -- And the seller's other stakes on the same card that this sale has left
  -- unable to settle — a copy that was a spare until the sold one went, and is
  -- now their last. accept_trade_offer explains the rule; this is the one-giver
  -- case of it, judged by the same trade_item_is_spare call. Same SKIP LOCKED.
  UPDATE public.trade_offers o
     SET status = 'voided', resolved_at = now()
   WHERE o.id IN (
     SELECT s.id FROM public.trade_offers s
      WHERE s.status = 'pending'
        AND EXISTS (
          SELECT 1
            FROM public.trade_offer_items j
            LEFT JOIN public.card_copies       jc ON jc.id = j.card_copy_id
            LEFT JOIN public.secret_card_pulls jp ON jp.id = j.secret_pull_id
           WHERE j.offer_id = s.id
             AND (CASE j.giver_side WHEN 'proposer' THEN s.proposer_id ELSE s.recipient_id END)
               = _listing.seller_id
             AND ((_listing.kind = 'roster' AND j.kind = 'roster'
                   AND jc.event_participant_id = _copy.event_participant_id)
               OR (_listing.kind = 'secret' AND j.kind = 'secret'
                   AND jp.secret_card_id = _pull.secret_card_id))
             AND (NOT public.trade_item_is_spare(
                        _listing.seller_id, j.kind, j.card_copy_id, j.secret_pull_id)
                  OR NOT public.trade_leaves_a_copy(s.id)))
        FOR NO KEY UPDATE OF s SKIP LOCKED);

  UPDATE public.market_listings l
     SET status = 'voided', resolved_at = now()
   WHERE l.id IN (
     SELECT x.id FROM public.market_listings x
      WHERE x.status = 'active'
        AND x.id <> _listing_id
        AND x.seller_id = _listing.seller_id
        AND ((_listing.kind = 'roster' AND x.kind = 'roster'
              AND EXISTS (SELECT 1 FROM public.card_copies xc
                           WHERE xc.id = x.card_copy_id
                             AND xc.event_participant_id = _copy.event_participant_id))
          OR (_listing.kind = 'secret' AND x.kind = 'secret'
              AND EXISTS (SELECT 1 FROM public.secret_card_pulls xp
                           WHERE xp.id = x.secret_pull_id
                             AND xp.secret_card_id = _pull.secret_card_id)))
        AND NOT public.trade_item_is_spare(x.seller_id, x.kind, x.card_copy_id, x.secret_pull_id)
        FOR NO KEY UPDATE OF x SKIP LOCKED);

  -- WHAT THIS SALE FINISHED. After resync_secret_ownership has settled, for the
  -- reason accept_trade_offer hoists its own trophy loop out of the transfer: a
  -- set can read complete against a row that is about to move on. Singular here,
  -- unlike the accept — one card changes hands, so at most one set can close.
  --
  -- via = 'trade' rather than a sixth value in collection_trophies' vocabulary. A
  -- purchase IS a card changing hands between two members, the column is
  -- append-only, and widening it would mean dropping an auto-named inline CHECK
  -- for a distinction nothing reads.
  IF _listing.kind = 'secret' AND NOT _dupe THEN
    SELECT c.collection INTO _collection
      FROM public.secret_cards c WHERE c.id = _pull.secret_card_id;
    IF _collection IS NOT NULL THEN
      _trophy := public.award_collection_trophy(
                   _participant_id, _collection, 'trade', _listing.event_id);
    END IF;
  END IF;

  _out := jsonb_build_object('ok', true,
    'price', _listing.price,
    'kind', _listing.kind,
    'sellerId', _listing.seller_id,
    'eventParticipantId', _copy.event_participant_id,
    'edition', _copy.edition,
    'secretCardId', _pull.secret_card_id,
    'tier', _pull.tier,
    'duplicate', COALESCE(_dupe, false),
    'completedCollection', _trophy,
    'balance', public.dust_balance(_participant_id));

  -- Filed onto the debit so a retry that lost its response is answered with the
  -- sale it already made rather than a second one. Same shape as
  -- reroll_copy_edition and buy_bonus_secret_pull.
  UPDATE public.dust_ledger
     SET detail = detail || jsonb_build_object('outcome', _out)
   WHERE participant_id = _participant_id
     AND reason = 'market_buy'
     AND detail->>'requestId' = _request_id::text;

  RETURN _out;
END;
$$;


CREATE FUNCTION public.cancel_market_listing(_participant_id uuid, _listing_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _listing public.market_listings;
BEGIN
  IF _participant_id IS NULL OR _listing_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  SELECT * INTO _listing FROM public.market_listings
   WHERE id = _listing_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;

  -- The caller id comes from a verified member token, so this is somebody
  -- hand-posting another person's listing id. Still returned rather than raised —
  -- every other refusal in the feature is, and a stack trace is no more use here.
  IF _listing.seller_id <> _participant_id THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_yours');
  END IF;

  -- Somebody bought it while the sheet was open. A toast, not an error.
  IF _listing.status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'resolved');
  END IF;

  -- NO dust_enabled() GATE, deliberately, and it is the only RPC in the feature
  -- without one. Everything else here moves dust or promises to; this only takes
  -- a promise back. A commissioner switching the economy off mid-party must not
  -- strand somebody's cards on a shelf they can no longer reach.
  UPDATE public.market_listings
     SET status = 'cancelled', resolved_at = now()
   WHERE id = _listing_id;

  RETURN jsonb_build_object('ok', true, 'listingId', _listing_id);
END;
$$;


CREATE FUNCTION public.card_edition_rank(_edition text) RETURNS integer
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'public'
    AS $$
  SELECT COALESCE(
    array_position(ARRAY['platinum','gold','silver','bronze','standard'], _edition),
    99);
$$;


CREATE FUNCTION public.cast_award_vote(_event_id uuid, _category text, _voter_participant_id uuid, _target_participant_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _locked boolean;
  _target_in_event boolean;
BEGIN
  -- Serialize with close_award_voting on the same event row.
  SELECT awards_locked INTO _locked
  FROM public.events WHERE id = _event_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found';
  END IF;
  IF _locked THEN
    RAISE EXCEPTION 'Voting is closed';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.event_participants
    WHERE event_id = _event_id AND participant_id = _target_participant_id
  ) INTO _target_in_event;
  IF NOT _target_in_event THEN
    RAISE EXCEPTION 'Nominee is not in this event';
  END IF;

  INSERT INTO public.award_votes (
    event_id, category, voter_participant_id, target_participant_id
  ) VALUES (
    _event_id, _category, _voter_participant_id, _target_participant_id
  )
  ON CONFLICT (event_id, category, voter_participant_id)
  DO UPDATE SET target_participant_id = EXCLUDED.target_participant_id,
                updated_at = now();
END;
$$;


CREATE FUNCTION public.claim_guest_packs(_participant_id uuid, _guest_id uuid) RETURNS integer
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
  RETURN _n;
END;
$$;


CREATE FUNCTION public.claim_guest_secrets(_participant_id uuid, _guest_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _n int;
  _c record;
  _cards uuid[];
  _card uuid;
BEGIN
  IF _participant_id IS NULL OR _guest_id IS NULL THEN RETURN 0; END IF;

  -- Does double duty, as in pull_secret_card: proves the member exists, and
  -- serialises this merge against every other write that moves or promotes
  -- their secret rows.
  PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  -- And the guest whose rows are about to move, so a pull for that guest
  -- queues behind the merge rather than landing on an id nothing reads again.
  PERFORM pg_advisory_xact_lock(hashtextextended(_guest_id::text, 0));

  -- Only the guest's DAILY pull loses to the member's daily pull. A granted row
  -- — a milestone's reward, a bought pull — spent no slot and keeps its place.
  --
  -- "The member's daily pull" is their dealt pack for that day, not whatever
  -- secret rows they still hold from it: a member who sold today's secret, or
  -- whose pack dealt none, has spent the day all the same. A pack row with no
  -- cards predates server-dealt packs, when the secret was a separate pull, so
  -- it does not count. Every caller runs this
  -- BEFORE claim_guest_packs, so the pack_opens row read here is the member's
  -- own and never the guest's, which has not moved yet.
  DELETE FROM public.secret_card_pulls g
   WHERE g.guest_id = _guest_id
     AND NOT g.granted
     AND (EXISTS (SELECT 1 FROM public.pack_opens po
                   WHERE po.participant_id = _participant_id
                     AND po.opened_on = g.pulled_on
                     AND po.cards IS NOT NULL)
       OR EXISTS (SELECT 1 FROM public.secret_card_pulls m
                   WHERE m.participant_id = _participant_id
                     AND m.pulled_on = g.pulled_on
                     AND NOT m.granted));

  -- The cards about to move, read after the day rule above has dropped what it
  -- drops. A better guest copy no longer hands its tier to the member's row;
  -- each of these gets its best copy promoted once the rows have landed, below.
  SELECT coalesce(array_agg(DISTINCT g.secret_card_id), '{}'::uuid[]) INTO _cards
    FROM public.secret_card_pulls g
   WHERE g.guest_id = _guest_id;

  UPDATE public.secret_card_pulls g
     SET is_duplicate = true
   WHERE g.guest_id = _guest_id
     AND NOT g.is_duplicate
     AND EXISTS (SELECT 1 FROM public.secret_card_pulls m
                  WHERE m.participant_id = _participant_id
                    AND m.secret_card_id = g.secret_card_id
                    AND NOT m.is_duplicate);

  UPDATE public.secret_card_pulls
     SET participant_id = _participant_id, guest_id = NULL
   WHERE guest_id = _guest_id;

  GET DIAGNOSTICS _n = ROW_COUNT;

  -- Merging two identities must not lose the better roll: for every card that
  -- moved, the best copy now owns it and the rest are spares, with no level
  -- rewritten. A tie keeps the member's own row. The one decider: this also
  -- gives an owner to a card the member held only as duplicates, which an
  -- inline DISTINCT ON used to do first with a tiebreak of its own.
  FOREACH _card IN ARRAY _cards LOOP
    PERFORM public.promote_best_secret_copy(_participant_id, NULL, _card);
  END LOOP;

  -- BANKING A GUEST'S TROPHIES. See 20260825120000_collection_trophies.sql for
  -- why this sweeps every set and why it never raises.
  BEGIN
    FOR _c IN
      SELECT DISTINCT c.collection
        FROM public.secret_card_pulls p
        JOIN public.secret_cards c ON c.id = p.secret_card_id
       WHERE p.participant_id = _participant_id
         AND NOT p.is_duplicate
         AND c.collection IS NOT NULL
    LOOP
      PERFORM public.award_collection_trophy(_participant_id, _c.collection, 'claim', NULL);
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN _n;
END;
$$;


CREATE FUNCTION public.claim_guest_social(_participant_id uuid, _guest_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _reactions int;
  _comments  int;
BEGIN
  IF _participant_id IS NULL OR _guest_id IS NULL THEN RETURN 0; END IF;

  -- The same per-guest lock the other claim_guest_* functions take, and the one
  -- the refusal trigger below takes before every guest insert. A guest write
  -- already holding it finishes first, and the statements below see it.
  PERFORM pg_advisory_xact_lock(hashtextextended(_guest_id::text, 0));

  PERFORM 1 FROM public.participants WHERE id = _participant_id;
  IF NOT FOUND THEN RETURN 0; END IF;

  -- Recorded before anything moves, and under the lock, so a guest insert that
  -- queued behind this claim reads it once the claim commits. A guest claimed a
  -- second time belongs to whoever claimed it last, which is where its rows went.
  INSERT INTO public.claimed_guests (guest_id, participant_id)
  VALUES (_guest_id, _participant_id)
  ON CONFLICT (guest_id) DO UPDATE
    SET participant_id = EXCLUDED.participant_id, claimed_at = now();

  -- Copied rather than updated in place: ON CONFLICT is what skips a reaction
  -- the player already has, including one another phone of theirs is inserting
  -- this instant. A NOT EXISTS check reads a snapshot and cannot see that one.
  INSERT INTO public.card_reactions (event_participant_id, participant_id, emoji, created_at)
  SELECT event_participant_id, _participant_id, emoji, created_at
    FROM public.card_reactions
   WHERE guest_key = _guest_id::text
  ON CONFLICT (event_participant_id, participant_id, emoji) DO NOTHING;
  GET DIAGNOSTICS _reactions = ROW_COUNT;

  DELETE FROM public.card_reactions WHERE guest_key = _guest_id::text;

  -- Comments have no uniqueness to collide with, so they keep their ids. A
  -- comment left under a guest key is one its author could never delete again.
  UPDATE public.card_comments
     SET participant_id = _participant_id, guest_key = NULL, guest_name = NULL
   WHERE guest_key = _guest_id::text;
  GET DIAGNOSTICS _comments = ROW_COUNT;

  RETURN _reactions + _comments;
END;
$$;


CREATE FUNCTION public.claim_guest_streak_milestones(_participant_id uuid, _guest_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE _n int;
BEGIN
  IF _participant_id IS NULL OR _guest_id IS NULL THEN RETURN 0; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(_guest_id::text, 0));

  PERFORM 1 FROM public.participants WHERE id = _participant_id;
  IF NOT FOUND THEN RETURN 0; END IF;

  DELETE FROM public.streak_milestone_claims g
   WHERE g.guest_id = _guest_id
     AND EXISTS (SELECT 1 FROM public.streak_milestone_claims m
                  WHERE m.participant_id = _participant_id
                    AND m.streak_started_on = g.streak_started_on
                    AND m.milestone = g.milestone);

  UPDATE public.streak_milestone_claims
     SET participant_id = _participant_id, guest_id = NULL
   WHERE guest_id = _guest_id;

  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END;
$$;


CREATE FUNCTION public.claim_streak_milestone(_participant_id uuid, _guest_id uuid, _milestone integer, _event_id uuid DEFAULT NULL::uuid) RETURNS jsonb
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
                  WHERE active AND art_path IS NOT NULL AND weight > 0) THEN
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


CREATE FUNCTION public.clear_auth_attempts(_kind text, _key text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  DELETE FROM public.auth_attempts WHERE kind = _kind AND key = _key;
$$;


CREATE FUNCTION public.close_award_voting(_event_id uuid, _categories jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _published integer := 0;
  _cat record;
  _top integer;
  _winner_count integer;
  _winner record;
BEGIN
  -- Lock the event row; any in-flight cast_award_vote either commits
  -- before this or waits until we finish and then sees awards_locked.
  PERFORM 1 FROM public.events WHERE id = _event_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found';
  END IF;

  -- Republish from scratch so re-closing after a correction is idempotent.
  DELETE FROM public.awards WHERE event_id = _event_id;

  FOR _cat IN
    SELECT (elem->>'id') AS id, (elem->>'label') AS label
    FROM jsonb_array_elements(_categories) AS elem
  LOOP
    SELECT MAX(cnt) INTO _top FROM (
      SELECT COUNT(*)::int AS cnt
      FROM public.award_votes
      WHERE event_id = _event_id AND category = _cat.id
      GROUP BY target_participant_id
    ) t;
    IF _top IS NULL OR _top <= 0 THEN CONTINUE; END IF;

    SELECT COUNT(*) INTO _winner_count FROM (
      SELECT target_participant_id
      FROM public.award_votes
      WHERE event_id = _event_id AND category = _cat.id
      GROUP BY target_participant_id
      HAVING COUNT(*) = _top
    ) w;

    FOR _winner IN
      SELECT target_participant_id AS pid
      FROM public.award_votes
      WHERE event_id = _event_id AND category = _cat.id
      GROUP BY target_participant_id
      HAVING COUNT(*) = _top
    LOOP
      INSERT INTO public.awards (
        event_id, participant_id, award_name, award_type, description
      ) VALUES (
        _event_id,
        _winner.pid,
        _cat.label,
        _cat.id,
        CASE
          WHEN _winner_count > 1 THEN
            'Tied with ' || (_winner_count - 1) ||
            CASE WHEN _winner_count > 2 THEN ' others — ' ELSE ' other — ' END ||
            _top || CASE WHEN _top = 1 THEN ' vote' ELSE ' votes' END
          ELSE
            _top || CASE WHEN _top = 1 THEN ' vote' ELSE ' votes' END
        END
      );
      _published := _published + 1;
    END LOOP;
  END LOOP;

  UPDATE public.events SET awards_locked = true, updated_at = now()
  WHERE id = _event_id;

  RETURN _published;
END;
$$;


CREATE FUNCTION public.count_trade_offer_stake() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  -- COALESCE because the offer row is inserted before its items and so starts at
  -- NULL; every item then counts itself. A row that predates this trigger never
  -- gains an item — nothing inserts into trade_offer_items after create — so
  -- there is no path from "unknown" to a number that was not counted here.
  UPDATE public.trade_offers
     SET staked_count = COALESCE(staked_count, 0) + 1
   WHERE id = NEW.offer_id;
  RETURN NEW;
END;
$$;


CREATE FUNCTION public.create_manual_run(_event_id uuid, _participant_id uuid, _raw_time_ms integer, _penalty_ms integer, _started_at timestamp with time zone, _finished_at timestamp with time zone, _splits jsonb, _penalties jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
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


CREATE FUNCTION public.create_trade_offer(_proposer_id uuid, _recipient_id uuid, _event_id uuid, _give jsonb, _want jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE _offer_id uuid;
BEGIN
  IF _proposer_id IS NULL OR _recipient_id IS NULL THEN
    RAISE EXCEPTION 'A trade needs two people';
  END IF;
  IF _proposer_id = _recipient_id THEN
    RAISE EXCEPTION 'You cannot trade with yourself';
  END IF;

  PERFORM 1 FROM public.participants WHERE id = _proposer_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Participant not found'; END IF;

  -- The recipient has to be somebody who can actually answer. Two ways to be
  -- reachable, and an account is the better of the two because it follows the
  -- person between phones: a claimed paper code, OR a linked account identity.
  -- getClaimRoster's `reachable` flag applies exactly this test client-side.
  IF NOT (
    EXISTS (SELECT 1 FROM public.member_codes
             WHERE participant_id = _recipient_id AND claimed_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM public.account_identities
                WHERE participant_id = _recipient_id)
  ) THEN
    RAISE EXCEPTION 'That player has not claimed their card yet';
  END IF;

  IF jsonb_typeof(_give) <> 'array' OR jsonb_typeof(_want) <> 'array' THEN
    RAISE EXCEPTION 'A trade needs a list of cards on each side';
  END IF;
  IF jsonb_array_length(_give) < 1 OR jsonb_array_length(_give) > 4
     OR jsonb_array_length(_want) < 1 OR jsonb_array_length(_want) > 4 THEN
    RAISE EXCEPTION 'Each side of a trade is one to four cards';
  END IF;

  IF EXISTS (
    SELECT 1 FROM (
      SELECT jsonb_array_elements(_give) AS v
      UNION ALL
      SELECT jsonb_array_elements(_want)
    ) AS e
     WHERE NOT (
       (e.v->>'kind' = 'roster' AND e.v->>'cardCopyId' IS NOT NULL)
       OR (e.v->>'kind' = 'secret' AND e.v->>'secretPullId' IS NOT NULL))
  ) THEN
    RAISE EXCEPTION 'Every card in a trade must name a card copy or a secret copy';
  END IF;

  INSERT INTO public.trade_offers (event_id, proposer_id, recipient_id)
  VALUES (_event_id, _proposer_id, _recipient_id)
  RETURNING id INTO _offer_id;

  INSERT INTO public.trade_offer_items
    (offer_id, giver_side, kind, card_copy_id, secret_pull_id)
  SELECT _offer_id, s.side, e.v->>'kind',
         CASE WHEN e.v->>'kind' = 'roster' THEN (e.v->>'cardCopyId')::uuid END,
         CASE WHEN e.v->>'kind' = 'secret' THEN (e.v->>'secretPullId')::uuid END
    FROM (VALUES ('proposer', _give), ('recipient', _want)) AS s(side, items)
    CROSS JOIN LATERAL jsonb_array_elements(s.items) AS e(v);

  IF EXISTS (
    SELECT 1 FROM public.trade_offer_items i
     WHERE i.offer_id = _offer_id
       AND NOT public.trade_item_is_spare(
             CASE i.giver_side WHEN 'proposer' THEN _proposer_id ELSE _recipient_id END,
             i.kind, i.card_copy_id, i.secret_pull_id)
  ) THEN
    RAISE EXCEPTION 'Every card in a trade has to be a spare its owner still holds';
  END IF;

  IF NOT public.trade_leaves_a_copy(_offer_id) THEN
    RAISE EXCEPTION 'You have to keep a copy of every card you trade';
  END IF;

  RETURN jsonb_build_object('ok', true, 'offerId', _offer_id);
END;
$$;


CREATE FUNCTION public.dust_balance(_participant_id uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  -- COALESCE because an empty ledger is nought rather than NULL, and every caller
  -- compares this against a price: NULL < 150 is NULL, which is not false and
  -- would fall straight through an IF.
  SELECT COALESCE(sum(delta), 0)::int
    FROM public.dust_ledger
   WHERE participant_id = _participant_id;
$$;


CREATE FUNCTION public.dust_enabled() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  -- COALESCE, because "no active event" has to read as off rather than as NULL:
  -- every caller uses this in an IF, and NULL is not false — it would fall
  -- straight through to the payout.
  SELECT COALESCE((SELECT e.dust_enabled FROM public.events e
                    WHERE e.active ORDER BY e.year DESC LIMIT 1), false);
$$;


CREATE FUNCTION public.grant_card_copy(_participant_id uuid, _event_participant_id uuid, _edition text DEFAULT 'standard'::text, _event_id uuid DEFAULT NULL::uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE _n int;
BEGIN
  IF _event_id IS NULL THEN
    RAISE EXCEPTION 'Grant needs the event it is being made in';
  END IF;

  -- By (id, event_id) rather than by id alone. That difference IS the bug: every
  -- roster row ever written passed the existence check this replaces.
  PERFORM 1 FROM public.event_participants
   WHERE id = _event_participant_id AND event_id = _event_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Card not found'; END IF;

  -- And the person being handed it. A copy filed against somebody outside this
  -- event is a card in a vault this commissioner has no say over — and the
  -- panel only ever offers this event's roster in either picker, so nothing
  -- honest is narrowed here. Via event_participants, which FKs to participants,
  -- so this subsumes the bare "participant exists" check it replaces.
  PERFORM 1 FROM public.event_participants
   WHERE event_id = _event_id AND participant_id = _participant_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Player is not in this event'; END IF;

  INSERT INTO public.card_copies
    (participant_id, event_participant_id, edition, acquired_on, source)
  VALUES (_participant_id, _event_participant_id,
          COALESCE(_edition, 'standard'), NULL, 'grant');

  PERFORM public.resync_card_pull(_participant_id, _event_participant_id);

  SELECT count(*)::int INTO _n FROM public.card_copies
   WHERE participant_id = _participant_id
     AND event_participant_id = _event_participant_id;
  RETURN _n;
END;
$$;


CREATE FUNCTION public.grant_card_copy_once(_grant_key text, _participant_id uuid, _event_participant_id uuid, _edition text DEFAULT 'standard'::text, _event_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _n     int;
  _prior jsonb;
BEGIN
  INSERT INTO public.admin_grants (grant_key, kind, participant_id, event_participant_id)
  VALUES (_grant_key, 'card', _participant_id, _event_participant_id)
  ON CONFLICT (grant_key) DO NOTHING;

  IF NOT FOUND THEN
    SELECT result INTO _prior FROM public.admin_grants WHERE grant_key = _grant_key;
    RETURN jsonb_build_object('copies', COALESCE((_prior->>'copies')::int, 0), 'repeat', true);
  END IF;

  _n := public.grant_card_copy(_participant_id, _event_participant_id, _edition, _event_id);
  UPDATE public.admin_grants
     SET result = jsonb_build_object('copies', _n)
   WHERE grant_key = _grant_key;

  RETURN jsonb_build_object('copies', _n, 'repeat', false);
END;
$$;


CREATE FUNCTION public.grant_secret_card(_participant_id uuid, _secret_card_id uuid, _event_id uuid) RETURNS jsonb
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


CREATE FUNCTION public.grant_secret_card_once(_grant_key text, _participant_id uuid, _secret_card_id uuid, _event_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _res   jsonb;
  _prior jsonb;
BEGIN
  INSERT INTO public.admin_grants (grant_key, kind, participant_id, secret_card_id)
  VALUES (_grant_key, 'secret', _participant_id, _secret_card_id)
  ON CONFLICT (grant_key) DO NOTHING;

  IF NOT FOUND THEN
    SELECT result INTO _prior FROM public.admin_grants WHERE grant_key = _grant_key;
    -- The trophy is stripped from a replay: the set was completed by the first
    -- call, and a second toast for it would be a lie.
    RETURN COALESCE(_prior, '{}'::jsonb)
      || jsonb_build_object('repeat', true, 'completedCollection', NULL);
  END IF;

  _res := public.grant_secret_card(_participant_id, _secret_card_id, _event_id);
  UPDATE public.admin_grants SET result = _res WHERE grant_key = _grant_key;

  RETURN _res || jsonb_build_object('repeat', false);
END;
$$;


CREATE FUNCTION public.keep_settled_market_listings() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF TG_TABLE_NAME = 'card_copies' THEN
    UPDATE public.market_listings
       SET card_copy_id = NULL
     WHERE card_copy_id = OLD.id
       AND status <> 'active';
  ELSE
    UPDATE public.market_listings
       SET secret_pull_id = NULL
     WHERE secret_pull_id = OLD.id
       AND status <> 'active';
  END IF;
  RETURN OLD;
END;
$$;


CREATE FUNCTION public.list_card_for_dust(_participant_id uuid, _kind text, _card_copy_id uuid, _secret_pull_id uuid, _price integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _copy      public.card_copies;
  _event     uuid;
  _committed int;
  _existing  uuid;
  _id        uuid;
BEGIN
  IF _participant_id IS NULL OR _kind IS NULL OR _price IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  -- The identity rule the table's CHECK states, asked before the insert so a
  -- malformed call gets a reason rather than a constraint violation.
  IF _kind NOT IN ('roster', 'secret')
     OR (_kind = 'roster' AND (_card_copy_id IS NULL OR _secret_pull_id IS NOT NULL))
     OR (_kind = 'secret' AND (_secret_pull_id IS NULL OR _card_copy_id IS NOT NULL)) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  -- Mirrored in market_listings_price_ck and in MARKET_PRICE_MIN/MAX in
  -- src/lib/market.ts. Returned rather than left to the CHECK, which would raise —
  -- and the floor of 1 is load-bearing rather than cosmetic: a price of 0 would
  -- reach dust_ledger_delta_nonzero, which is also a CHECK, and raise inside a
  -- transaction that has already moved a card.
  IF _price < 1 OR _price > 9999 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_price');
  END IF;

  -- BEFORE THE LOCK AND BEFORE ANYTHING ELSE. A refused call should touch no
  -- rows at all, and this is the cheapest possible way to say no.
  IF NOT public.dust_enabled() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'disabled');
  END IF;

  -- Position one in the app's lock order: participants, then the rows keyed to
  -- them. Taking the copy first "to find its owner" is the reverse edge that
  -- would deadlock against accept_trade_offer.
  PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;

  IF _kind = 'roster' THEN
    SELECT * INTO _copy FROM public.card_copies
     WHERE id = _card_copy_id AND participant_id = _participant_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_yours'); END IF;
  ELSE
    PERFORM 1 FROM public.secret_card_pulls
     WHERE id = _secret_pull_id AND participant_id = _participant_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_yours'); END IF;
  END IF;

  -- ALREADY UP. Answered here rather than left to the partial unique indexes,
  -- which raise a unique violation and put a raw Postgres string on a button. The
  -- id comes back so the sheet can say what it is already listed at.
  --
  -- A PRICE IS IMMUTABLE for the life of a listing, and this is what enforces it:
  -- re-pricing is cancel-then-list. That is also what lets buy_market_listing take
  -- no expected-price parameter — a buyer can never be charged more than the tile
  -- they tapped said, because the number cannot move while the listing is up.
  SELECT id INTO _existing FROM public.market_listings
   WHERE status = 'active'
     AND ((_kind = 'roster' AND card_copy_id = _card_copy_id)
       OR (_kind = 'secret' AND secret_pull_id = _secret_pull_id));
  IF FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_listed', 'listingId', _existing);
  END IF;

  -- ONE CALL FOR BOTH RULES. The roster branch wants >= 2 copies held, which is
  -- what keeps the seller's card_pulls row alive through the sale — and that row
  -- count IS the public "Packed by N", which no sale may move. The secret branch
  -- takes any copy but refuses today's un-granted pull, which is a security rule
  -- rather than a product one: that row is the member's spent daily slot.
  IF NOT public.trade_item_is_spare(_participant_id, _kind, _card_copy_id, _secret_pull_id) THEN
    RETURN jsonb_build_object('ok', false,
      'reason', CASE WHEN _kind = 'roster' THEN 'last_copy' ELSE 'too_fresh' END);
  END IF;

  -- A CARD STAKED ON A PENDING OFFER MAY STILL BE LISTED, and the absence of a
  -- guard here is deliberate. create_trade_offer lets one copy sit on several
  -- pending offers at once, and accept_trade_offer says why out loud: hunting
  -- down the others means scanning every open offer on every settle to pre-empt a
  -- failure the settle path already handles. A listing promises rather than
  -- destroys, so it belongs on that side of the line. Whichever of the two
  -- settles first wins and the other fails its own re-validation — the accept
  -- voids the offer, the buy voids the listing.

  -- STRICTLY FEWER LISTINGS THAN COPIES, per seller per card. This is the one
  -- genuinely new invariant, and it is trade_leaves_a_copy's rule restated at the
  -- level it actually holds at. trade_item_is_spare above only asks "do you hold
  -- >= 2 of this card", which BOTH listings of a pair would pass, one at a time.
  -- If both then sold, resync_card_pull would take the seller's row to zero and
  -- delete it, and the public "Packed by N" for that card would have moved because
  -- of a sale. The + 1 is the row this call is about to write.
  --
  -- PENDING OFFERS COUNT TOO, which is what makes this a rule about commitments
  -- rather than about listings. Staking your second copy on an offer and then
  -- shelving the first is the same over-commitment wearing a different hat.
  --
  -- The buy path re-checks trade_item_is_spare under its own lock, so this is not
  -- the only thing standing there — but without it the shelf would happily accept
  -- a listing that is guaranteed to void, which reads as the app losing a card.
  --
  -- Secrets need no equivalent: no public count rides on holding one, which is the
  -- same reason trade_item_is_spare's secret branch takes any copy at all.
  IF _kind = 'roster' THEN
    SELECT (SELECT count(*) FROM public.market_listings l
              JOIN public.card_copies lc ON lc.id = l.card_copy_id
             WHERE l.seller_id = _participant_id
               AND l.status = 'active'
               AND lc.event_participant_id = _copy.event_participant_id)
         + (SELECT count(*) FROM public.trade_offer_items i
              JOIN public.trade_offers o  ON o.id = i.offer_id
              JOIN public.card_copies  ic ON ic.id = i.card_copy_id
             WHERE o.status = 'pending' AND i.kind = 'roster'
               AND ic.participant_id = _participant_id
               AND ic.event_participant_id = _copy.event_participant_id)
      INTO _committed;

    IF _committed + 1 >= (SELECT count(*) FROM public.card_copies o
                           WHERE o.participant_id = _participant_id
                             AND o.event_participant_id = _copy.event_participant_id) THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'last_copy');
    END IF;
  END IF;

  -- A CEILING ON ONE PERSON'S SHELF. Thirteen people and a browse with no
  -- pagination: one member listing four hundred cards makes the screen useless
  -- for everybody else. Not an economic rule — it is the only shape of
  -- denial-of-service a marketplace of this size has.
  IF (SELECT count(*) FROM public.market_listings
       WHERE seller_id = _participant_id AND status = 'active') >= 20 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_many');
  END IF;

  -- The active event resolved here rather than taken as a parameter, the
  -- buy_bonus_secret_pull rule: an event id off a payload is both spoofable and
  -- racy. Nullable, so a listing made out of season is still a listing.
  SELECT id INTO _event FROM public.events WHERE active ORDER BY year DESC LIMIT 1;

  INSERT INTO public.market_listings
    (event_id, seller_id, kind, card_copy_id, secret_pull_id, price)
  VALUES (_event, _participant_id, _kind, _card_copy_id, _secret_pull_id, _price)
  -- The backstop under the check above, for the two-devices-one-member race it
  -- cannot see. RETURNING gives no row on a conflict, which is how that is caught.
  ON CONFLICT DO NOTHING
  RETURNING id INTO _id;

  IF _id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_listed');
  END IF;

  RETURN jsonb_build_object('ok', true, 'listingId', _id, 'price', _price, 'kind', _kind);
END;
$$;


CREATE FUNCTION public.merge_guest_into_collector(_participant_id uuid, _guest_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _name text;
BEGIN
  -- Participant lock first, then the guest locks the claims take: the same order
  -- attach_device_to_player and the pack merges use, so these cannot deadlock.
  SELECT name INTO _name FROM public.participants WHERE id = _participant_id FOR UPDATE;
  IF _name IS NULL THEN
    RAISE EXCEPTION 'No such player';
  END IF;

  PERFORM public.claim_guest_secrets(_participant_id, _guest_id);
  -- Packs first, then the claims keyed off them: a claim left behind on the dead
  -- guest id reads as unclaimed on this identity and pays its milestone again.
  PERFORM public.claim_guest_packs(_participant_id, _guest_id);
  PERFORM public.claim_guest_streak_milestones(_participant_id, _guest_id);
  -- Reactions and comments, or the next tap on an emoji doubles it.
  PERFORM public.claim_guest_social(_participant_id, _guest_id);
END;
$$;


CREATE FUNCTION public.merge_guest_into_guest(_into_guest uuid, _from_guest uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF _into_guest IS NULL OR _from_guest IS NULL OR _into_guest = _from_guest THEN
    RETURN;
  END IF;

  IF _into_guest::text < _from_guest::text THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(_into_guest::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(_from_guest::text, 0));
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended(_from_guest::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(_into_guest::text, 0));
  END IF;

  PERFORM public.merge_guest_pulls(_into_guest, _from_guest);
  PERFORM public.merge_guest_packs(_into_guest, _from_guest);
  PERFORM public.merge_guest_streak_milestones(_into_guest, _from_guest);
END;
$$;


CREATE FUNCTION public.merge_guest_packs(_into_guest uuid, _from_guest uuid) RETURNS integer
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
  RETURN _n;
END;
$$;


CREATE FUNCTION public.merge_guest_pulls(_into_guest uuid, _from_guest uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _n int;
  _cards uuid[];
  _card uuid;
BEGIN
  IF _into_guest IS NULL OR _from_guest IS NULL OR _into_guest = _from_guest THEN
    RETURN 0;
  END IF;

  -- A guest has no row to lock; this is the key pull_secret_card and the streak
  -- claim already serialise on. Both guests, in a fixed order, exactly as
  -- merge_guest_packs does: a pull for either side queues behind the merge, and
  -- two merges pointing at each other cannot deadlock.
  IF _into_guest::text < _from_guest::text THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(_into_guest::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(_from_guest::text, 0));
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended(_from_guest::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(_into_guest::text, 0));
  END IF;

  -- The same rule as claim_guest_secrets: a day the destination guest was
  -- dealt a pack is spent, whether or not they still hold what it dealt. Runs before
  -- merge_guest_packs, so the row read here is the destination's own.
  DELETE FROM public.secret_card_pulls g
   WHERE g.guest_id = _from_guest
     AND NOT g.granted
     AND (EXISTS (SELECT 1 FROM public.pack_opens po
                   WHERE po.guest_id = _into_guest
                     AND po.opened_on = g.pulled_on
                     AND po.cards IS NOT NULL)
       OR EXISTS (SELECT 1 FROM public.secret_card_pulls m
                   WHERE m.guest_id = _into_guest
                     AND m.pulled_on = g.pulled_on
                     AND NOT m.granted));

  -- The cards about to move, for the promotion below — the same rule as
  -- claim_guest_secrets, in place of the tier hand-over.
  SELECT coalesce(array_agg(DISTINCT g.secret_card_id), '{}'::uuid[]) INTO _cards
    FROM public.secret_card_pulls g
   WHERE g.guest_id = _from_guest;

  UPDATE public.secret_card_pulls g
     SET is_duplicate = true
   WHERE g.guest_id = _from_guest
     AND NOT g.is_duplicate
     AND EXISTS (SELECT 1 FROM public.secret_card_pulls m
                  WHERE m.guest_id = _into_guest
                    AND m.secret_card_id = g.secret_card_id
                    AND NOT m.is_duplicate);

  UPDATE public.secret_card_pulls
     SET guest_id = _into_guest
   WHERE guest_id = _from_guest;

  GET DIAGNOSTICS _n = ROW_COUNT;

  -- The best copy of each card that moved owns it — including one the
  -- destination held only as duplicates. A tie keeps the destination's own row.
  -- promote_best_secret_copy is the one decider, as in claim_guest_secrets.
  FOREACH _card IN ARRAY _cards LOOP
    PERFORM public.promote_best_secret_copy(NULL, _into_guest, _card);
  END LOOP;

  RETURN _n;
END;
$$;


CREATE FUNCTION public.merge_guest_streak_milestones(_into_guest uuid, _from_guest uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE _n int;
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

  DELETE FROM public.streak_milestone_claims g
   WHERE g.guest_id = _from_guest
     AND EXISTS (SELECT 1 FROM public.streak_milestone_claims m
                  WHERE m.guest_id = _into_guest
                    AND m.streak_started_on = g.streak_started_on
                    AND m.milestone = g.milestone);

  UPDATE public.streak_milestone_claims
     SET guest_id = _into_guest
   WHERE guest_id = _from_guest;

  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END;
$$;


CREATE FUNCTION public.merge_guests_into_collector(_participant_id uuid, _guest_ids uuid[]) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE _g uuid;
BEGIN
  IF _participant_id IS NULL OR _guest_ids IS NULL THEN RETURN; END IF;

  -- Sorted, and not for tidiness: each iteration takes an advisory lock on its
  -- guest and holds it to the end of the transaction, so two signups folding an
  -- overlapping pair in opposite orders are a deadlock rather than a queue. One
  -- fixed order makes them queue. Same reason merge_guest_packs (20260827130418)
  -- orders its two ids before taking their locks.
  --
  -- The per-guest work stays in merge_guest_into_collector rather than being
  -- restated here, so the participant lock, the 'No such player' raise and the
  -- packs-before-the-claims-keyed-off-them ordering are defined in one place.
  -- That raise landing before any guest has moved is half of what makes this
  -- all-or-nothing; the shared transaction is the other half.
  FOR _g IN
    SELECT DISTINCT g FROM unnest(_guest_ids) AS g WHERE g IS NOT NULL ORDER BY g
  LOOP
    PERFORM public.merge_guest_into_collector(_participant_id, _g);
  END LOOP;
END;
$$;


CREATE FUNCTION public.mill_card_copy(_participant_id uuid, _card_copy_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _copy  public.card_copies;
  _award int;
BEGIN
  IF _participant_id IS NULL OR _card_copy_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  -- BEFORE THE LOCK AND BEFORE ANYTHING ELSE. A refused call should touch no
  -- rows at all, and this is the cheapest possible way to say no.
  IF NOT public.dust_enabled() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'disabled');
  END IF;

  PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;

  SELECT * INTO _copy FROM public.card_copies
   WHERE id = _card_copy_id AND participant_id = _participant_id
   FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_yours'); END IF;

  -- Spare-ness by THE definition rather than a second copy of it: >= 2 copies
  -- held, which is what makes the delete legal under card_pulls_count_positive
  -- and what makes resync_card_pull's zero branch unreachable from here. Re-read
  -- under the participant lock, which is what stops two concurrent mills of a
  -- pair both passing a check that saw the count before either fired.
  IF NOT public.trade_item_is_spare(_participant_id, 'roster', _card_copy_id, NULL) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'last_copy');
  END IF;

  -- NOT STAKED ON A PENDING OFFER. trade_offer_items cascades from card_copies,
  -- so milling a staked copy silently removes an item from an offer somebody else
  -- has already read and is about to accept. trade_has_both_sides only catches a
  -- side reaching ZERO — an offer that shrinks from two cards to one passes every
  -- accept-time check, and the counterparty hands over their side for less than
  -- they agreed. Refused here, because this is the thing breaking the promise.
  IF EXISTS (SELECT 1 FROM public.trade_offer_items i
               JOIN public.trade_offers o ON o.id = i.offer_id
              WHERE i.card_copy_id = _card_copy_id AND o.status = 'pending') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'staked');
  END IF;

  -- AND NOT ON THE MARKET, for the same reason one line up. market_listings
  -- .card_copy_id is ON DELETE CASCADE too, so milling a listed copy takes the
  -- shelf entry down with it — silently, leaving no 'voided' row to explain where
  -- it went to a buyer who was reading that shelf a second ago. Cancel the listing
  -- and the copy burns like any other.
  IF EXISTS (SELECT 1 FROM public.market_listings l
              WHERE l.card_copy_id = _card_copy_id AND l.status = 'active') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'staked');
  END IF;

  -- PRICED BY WHO DECIDED THE FINISH. A 'client' row pays the flat floor whatever
  -- it says on it, which is what makes a hand-asserted platinum worth five —
  -- and what makes a commissioner grant not a dust printer.
  _award := CASE WHEN _copy.edition_asserted_by = 'server'
                 THEN public.mill_value(_copy.edition)
                 ELSE 5 END;

  DELETE FROM public.card_copies WHERE id = _card_copy_id;

  INSERT INTO public.dust_ledger (participant_id, delta, reason, ref, detail)
  VALUES (_participant_id, _award, 'mill_copy', _card_copy_id,
          jsonb_build_object('edition', _copy.edition,
                             'assertedBy', _copy.edition_asserted_by,
                             'eventParticipantId', _copy.event_participant_id))
  ON CONFLICT DO NOTHING;

  -- YES, IT RESYNCS. The roadmap said milling never touches card_pulls, on the
  -- grounds that "Packed by N" counts pulls-ever — but that number is the ROW
  -- COUNT (getCardPullCounts counts rows, one per person per card), and
  -- pull_count is the owner's own copies-held. The spare rule above guarantees a
  -- copy survives, so the row survives, so the public count cannot move. Skipping
  -- this instead would leave pull_count overstating until some unrelated trade
  -- corrected it, and the vault would offer a mill for a copy that is not there.
  -- A mill is a trade to nobody; accept_trade_offer resyncs for the same reason.
  PERFORM public.resync_card_pull(_participant_id, _copy.event_participant_id);

  RETURN jsonb_build_object('ok', true, 'awarded', _award,
    'edition', _copy.edition,
    'eventParticipantId', _copy.event_participant_id,
    'balance', public.dust_balance(_participant_id));
END;
$$;


CREATE FUNCTION public.mill_value(_edition text) RETURNS integer
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'public'
    AS $$
  SELECT COALESCE((ARRAY[100, 40, 20, 10, 5])[public.card_edition_rank(_edition)], 5);
$$;


CREATE FUNCTION public.note_auth_attempt(_kind text, _key text, _window_seconds integer, _max integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _allowed boolean;
BEGIN
  INSERT INTO public.auth_attempts AS a (kind, key, window_started_at, attempt_count)
  VALUES (_kind, _key, now(), 1)
  ON CONFLICT (kind, key) DO UPDATE SET
    -- Both CASEs read the pre-update row, so their order does not matter.
    attempt_count = CASE
      WHEN now() - a.window_started_at >= make_interval(secs => _window_seconds) THEN 1
      ELSE a.attempt_count + 1
    END,
    window_started_at = CASE
      WHEN now() - a.window_started_at >= make_interval(secs => _window_seconds) THEN now()
      ELSE a.window_started_at
    END
  RETURNING a.attempt_count <= _max INTO _allowed;
  RETURN _allowed;
END;
$$;


CREATE FUNCTION public.open_pack(_participant_id uuid, _guest_id uuid, _event_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _day        date := current_date;
  _row        public.pack_opens;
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

  -- ONE POOL, THREE DISTINCT PICKS. Efraimidis-Spirakis weighted sampling without
  -- replacement, the same trick pull_secret_card used for one card: each row
  -- draws a key of -ln(u)/w and the three smallest keys win. Ordering by the key
  -- rather than re-rolling per slot is what makes the picks distinct for free.
  FOR _pick IN
    WITH pool AS (
      SELECT ep.id, 'roster'::text AS kind, 100::numeric AS weight
        FROM public.event_participants ep
       WHERE _event_id IS NOT NULL AND ep.event_id = _event_id
      UNION ALL
      SELECT c.id, 'secret'::text, c.weight::numeric
        FROM public.secret_cards c
       WHERE c.active AND c.art_path IS NOT NULL AND c.weight > 0)
    SELECT id, kind FROM pool ORDER BY (-ln(random()) / weight) ASC LIMIT 3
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


CREATE FUNCTION public.pack_status(_participant_id uuid, _guest_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE _day date := current_date;
BEGIN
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
    'dealable', (
      EXISTS (SELECT 1 FROM public.secret_cards
               WHERE active AND art_path IS NOT NULL AND weight > 0)
      OR EXISTS (SELECT 1 FROM public.event_participants ep
                   JOIN public.events e ON e.id = ep.event_id
                  WHERE e.active)),
    'secretsOwned', (
      SELECT count(*) FROM public.secret_card_pulls
       WHERE NOT is_duplicate
         AND ((_participant_id IS NOT NULL AND participant_id = _participant_id)
           OR (_guest_id IS NOT NULL AND guest_id = _guest_id))),
    'resetsAt', ((_day + 1)::timestamp AT TIME ZONE current_setting('TimeZone'))
  );
END;
$$;


CREATE FUNCTION public.promote_best_secret_copy(_participant_id uuid, _guest_id uuid, _secret_card_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _best uuid;
  _best_owns boolean;
BEGIN
  IF (_participant_id IS NULL) = (_guest_id IS NULL) THEN
    RAISE EXCEPTION 'Exactly one of participant or guest is required';
  END IF;
  IF _secret_card_id IS NULL THEN RETURN; END IF;

  SELECT p.id, NOT p.is_duplicate INTO _best, _best_owns
    FROM public.secret_card_pulls p
   WHERE p.secret_card_id = _secret_card_id
     AND ((_participant_id IS NOT NULL AND p.participant_id = _participant_id)
       OR (_guest_id       IS NOT NULL AND p.guest_id       = _guest_id))
   ORDER BY public.secret_tier_rank(p.tier) ASC, (NOT p.is_duplicate) DESC,
            p.pulled_on ASC, p.id ASC
   LIMIT 1;

  -- Nothing held, or the best copy already owns it: nothing moves.
  IF _best IS NULL OR _best_owns THEN RETURN; END IF;

  UPDATE public.secret_card_pulls o
     SET is_duplicate = true
   WHERE o.secret_card_id = _secret_card_id
     AND NOT o.is_duplicate
     AND ((_participant_id IS NOT NULL AND o.participant_id = _participant_id)
       OR (_guest_id       IS NOT NULL AND o.guest_id       = _guest_id));

  UPDATE public.secret_card_pulls SET is_duplicate = false WHERE id = _best;
END;
$$;


CREATE FUNCTION public.pull_bonus_secret_card(_participant_id uuid, _guest_id uuid, _event_id uuid, _floor_tier text DEFAULT NULL::text) RETURNS jsonb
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
   WHERE c.active AND c.art_path IS NOT NULL AND c.weight > 0
     AND NOT EXISTS (SELECT 1 FROM public.secret_card_pulls p
                      WHERE p.secret_card_id = c.id
                        AND NOT p.is_duplicate
                        AND ((_participant_id IS NOT NULL AND p.participant_id = _participant_id)
                          OR (_guest_id       IS NOT NULL AND p.guest_id       = _guest_id)))
   ORDER BY (-ln(random()) / c.weight) ASC
   LIMIT 1;

  IF _card IS NULL THEN
    SELECT c.id INTO _card FROM public.secret_cards c
     WHERE c.active AND c.art_path IS NOT NULL AND c.weight > 0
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


CREATE FUNCTION public.record_card_pulls(_participant_id uuid, _event_participant_ids uuid[], _editions text[] DEFAULT NULL::text[]) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  -- Double the pack (PACK_SIZE is 3 in players.pack.tsx), which no honest day can
  -- reach: one pack_opens row per league day, and the only way to name a fourth
  -- card is a re-deal against a roster that changed underneath you.
  _cap constant int := 6;
  _day  date := current_date;
  _held int;
  _eps  uuid[];
  _map  jsonb;
BEGIN
  IF _participant_id IS NULL OR _event_participant_ids IS NULL THEN
    RETURN jsonb_build_object('recorded', 0, 'editions', '{}'::jsonb);
  END IF;

  -- FOR UPDATE. The mint cap below is a read-then-write and races itself without
  -- it: two retries landing together would both see the same _held. And every
  -- dust RPC locks this same row, so a pack recording while a mill runs queues
  -- instead of interleaving. Position two in the app's lock order -- participants,
  -- then the rows keyed to them -- so no new deadlock shape.
  --
  -- Still returns an empty answer rather than raising for a participant that no
  -- longer exists: this call is fire-and-forget and a throw would surface as a
  -- console error nobody can act on.
  PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('recorded', 0, 'editions', '{}'::jsonb);
  END IF;

  -- MINTS, NOT COPIES. See the header: counting held copies let a trade hand the
  -- slot back. A mint row is written once and never moved or deleted, so this is
  -- a budget rather than an inventory.
  SELECT count(*)::int INTO _held
    FROM public.card_mints
   WHERE participant_id = _participant_id
     AND minted_on = _day;

  WITH want AS (
    -- The JOIN is what makes an unknown id harmless: dropped rather than failing
    -- the whole batch on a foreign key, so a pack dealt from a bundle that has
    -- since changed still records the cards that are still real.
    SELECT DISTINCT ep.id AS ep_id
      FROM unnest(_event_participant_ids) AS t(id)
      JOIN public.event_participants ep ON ep.id = t.id
  ), fresh AS (
    -- Anything already minted today is dropped outright rather than passed
    -- through, which is the other half of the fix. The previous body UNION'd
    -- already-filed cards back into the insert so a degenerate ON CONFLICT DO
    -- UPDATE would return their stored finish — but a card whose copy has been
    -- traded away has nothing left to conflict with, so that path would mint a
    -- second copy instead of returning the first. What a retry needs to hear is
    -- answered by the read-back at the end instead.
    SELECT w.ep_id, row_number() OVER (ORDER BY w.ep_id) AS n
      FROM want w
     WHERE NOT EXISTS (
       SELECT 1 FROM public.card_mints m
        WHERE m.participant_id = _participant_id
          AND m.minted_on = _day
          AND m.event_participant_id = w.ep_id)
  ), allowed AS (
    SELECT ep_id FROM fresh WHERE n <= GREATEST(0, _cap - _held)
  ), minted AS (
    INSERT INTO public.card_mints (participant_id, minted_on, event_participant_id)
    SELECT _participant_id, _day, a.ep_id FROM allowed a
    -- Belt and braces against the backfill's blind spot: a copy minted before
    -- this migration and traded away leaves no mint row to reconstruct, so the
    -- card can reach `allowed` once more. The copy insert below then no-ops on
    -- the day index and nothing is minted twice.
    ON CONFLICT DO NOTHING
    RETURNING event_participant_id AS ep_id
  )
  INSERT INTO public.card_copies
    (participant_id, event_participant_id, edition, acquired_on, source, edition_asserted_by)
  SELECT _participant_id, m.ep_id,
         public.roll_card_edition(_participant_id, m.ep_id, _day),
         _day, 'pull', 'server'
    FROM minted m
  -- Inferred by columns and predicate, never by name: card_copies_one_pull_per_day
  -- is an INDEX rather than a constraint, exactly like its secret-card twin.
  ON CONFLICT (participant_id, event_participant_id, acquired_on) WHERE source = 'pull'
  DO NOTHING;

  -- Everything of this pack filed against today, whether this call minted it or
  -- an earlier attempt did. Driving the ownership row and the resync off this
  -- rather than off what was just inserted makes a retry self-healing: a call
  -- that minted the copies but died before the resync fixes itself on the next
  -- attempt instead of leaving pull_count short.
  SELECT COALESCE(array_agg(cc.event_participant_id), '{}'::uuid[])
    INTO _eps
    FROM public.card_copies cc
   WHERE cc.participant_id = _participant_id
     AND cc.source = 'pull'
     AND cc.acquired_on = _day
     AND cc.event_participant_id = ANY(_event_participant_ids);

  -- ---- the ownership row ----
  -- Built from the copies that actually landed rather than from the payload, so a
  -- capped id cannot mint a card_pulls row with no copy behind it. pull_count and
  -- edition are placeholders: resync_card_pull below overwrites both.
  INSERT INTO public.card_pulls AS cp (participant_id, event_participant_id)
  SELECT _participant_id, e FROM unnest(_eps) AS e
  ON CONFLICT (participant_id, event_participant_id) DO UPDATE
    SET last_pulled_at = now();

  -- A SEPARATE STATEMENT from the INSERT above, and it has to be. Every arm of a
  -- data-modifying CTE reads the same pre-statement snapshot, so a resync folded
  -- in there would count the copies as they were BEFORE the insert and write a
  -- pull_count short by exactly this pack.
  PERFORM public.resync_card_pull(_participant_id, e) FROM unnest(_eps) AS e;

  -- ---- what the pack is actually told ----
  -- Read back rather than RETURNING off the insert. The insert now only touches
  -- cards being minted for the first time today, and a retry needs the finishes
  -- of the ones it filed on the previous attempt — so the answer is "whatever is
  -- filed against today", whoever filed it and whenever. A copy the member no
  -- longer owns is absent, which is correct: it is not theirs to be shown.
  --
  -- KEYED BY CARD, NOT POSITIONAL. This RPC collapses the payload with DISTINCT
  -- and may ration it, so the response has neither the caller's ordering nor its
  -- length. A map cannot be misaligned.
  SELECT COALESCE(jsonb_object_agg(cc.event_participant_id::text, cc.edition), '{}'::jsonb)
    INTO _map
    FROM public.card_copies cc
   WHERE cc.participant_id = _participant_id
     AND cc.source = 'pull'
     AND cc.acquired_on = _day
     AND cc.event_participant_id = ANY(_event_participant_ids);

  RETURN jsonb_build_object(
    'recorded', COALESCE(array_length(_eps, 1), 0),
    'editions', _map);
END;
$$;


CREATE FUNCTION public.record_draft_selection(_event_id uuid, _participant_id uuid, _draft_position integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _order int;
BEGIN
  PERFORM 1 FROM public.events WHERE id = _event_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No such event';
  END IF;

  SELECT COALESCE(MAX(selection_order), 0) + 1 INTO _order
  FROM public.draft_selections WHERE event_id = _event_id;

  INSERT INTO public.draft_selections (event_id, participant_id, selection_order, draft_position)
  VALUES (_event_id, _participant_id, _order, _draft_position);

  -- Inside the same transaction as the insert: a failure here used to leave the
  -- square reading Open with the position already spoken for.
  UPDATE public.event_participants
  SET selected_draft_position = _draft_position
  WHERE event_id = _event_id AND participant_id = _participant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'That athlete is not on this roster';
  END IF;

  RETURN _order;
END;
$$;


CREATE FUNCTION public.record_pack_open(_participant_id uuid, _event_id uuid DEFAULT NULL::uuid, _card_count integer DEFAULT 0, _guest_id uuid DEFAULT NULL::uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _day date := current_date;
  _n   int;
BEGIN
  -- A member wins over a guest id the same request happens to carry: the phone
  -- keeps its guest token after a claim, and the pack belongs to the person.
  IF _participant_id IS NOT NULL THEN
    PERFORM 1 FROM public.participants WHERE id = _participant_id;
    IF NOT FOUND THEN RETURN 0; END IF;

    INSERT INTO public.pack_opens AS po (participant_id, opened_on, event_id, card_count)
    VALUES (_participant_id, _day, _event_id, GREATEST(COALESCE(_card_count, 0), 0))
    ON CONFLICT (participant_id, opened_on) WHERE participant_id IS NOT NULL DO UPDATE
      SET card_count = GREATEST(po.card_count, EXCLUDED.card_count),
          event_id   = COALESCE(po.event_id, EXCLUDED.event_id);

    SELECT count(*)::int INTO _n FROM public.pack_opens
     WHERE participant_id = _participant_id;
    RETURN _n;
  END IF;

  IF _guest_id IS NULL THEN RETURN 0; END IF;

  INSERT INTO public.pack_opens AS po (guest_id, opened_on, event_id, card_count)
  VALUES (_guest_id, _day, _event_id, GREATEST(COALESCE(_card_count, 0), 0))
  ON CONFLICT (guest_id, opened_on) WHERE guest_id IS NOT NULL DO UPDATE
    SET card_count = GREATEST(po.card_count, EXCLUDED.card_count),
        event_id   = COALESCE(po.event_id, EXCLUDED.event_id);

  SELECT count(*)::int INTO _n FROM public.pack_opens WHERE guest_id = _guest_id;
  RETURN _n;
END;
$$;


CREATE FUNCTION public.refuse_claimed_guest_social() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.guest_key IS NULL THEN RETURN NEW; END IF;

  -- The claim's lock. Taken here, a guest insert either finishes before a claim
  -- starts moving rows (and is moved with them) or waits for the claim to
  -- commit and then reads claimed_guests below. Nothing lands in between.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.guest_key, 0));

  IF EXISTS (SELECT 1 FROM public.claimed_guests WHERE guest_id::text = NEW.guest_key) THEN
    RAISE EXCEPTION 'This phone belongs to a player now. Claim your player to join in.';
  END IF;
  RETURN NEW;
END;
$$;


CREATE FUNCTION public.reopen_award_voting(_event_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM 1 FROM public.events WHERE id = _event_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found';
  END IF;
  DELETE FROM public.awards WHERE event_id = _event_id;
  UPDATE public.events SET awards_locked = false, updated_at = now()
  WHERE id = _event_id;
END;
$$;


CREATE FUNCTION public.reopen_trade_offer(_offer_id uuid, _actor_id uuid, _within_seconds integer DEFAULT 60) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _offer public.trade_offers;
  _lo    uuid;
  _hi    uuid;
  _actor uuid;
BEGIN
  SELECT * INTO _offer FROM public.trade_offers WHERE id = _offer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Offer not found'; END IF;

  -- Returned rather than raised: a second tap on the same toast, or an undo of
  -- an offer the other side answered in the meantime, is a sentence to read and
  -- not a stack trace.
  IF _offer.status NOT IN ('declined', 'cancelled') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'resolved');
  END IF;

  -- Whose answer this was. A declined offer was answered by its recipient and a
  -- cancelled one by its proposer, so exactly one participant can undo either.
  _actor := CASE _offer.status
              WHEN 'declined' THEN _offer.recipient_id
              ELSE _offer.proposer_id
            END;

  -- Raised, and here the mirror of accept's reasoning applies: the caller id
  -- comes from a verified member token, so a mismatch is somebody hand-posting
  -- an offer id that was never theirs to answer.
  IF _actor <> _actor_id THEN RAISE EXCEPTION 'Not your offer'; END IF;

  IF _offer.resolved_at IS NULL
     OR _offer.resolved_at < now() - make_interval(secs => _within_seconds) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'expired');
  END IF;

  -- THE SAME LOCK ORDER accept_trade_offer takes, sorted by id, and for the same
  -- reason: these two run against the same pair of participants and a fixed
  -- order is what makes them queue rather than deadlock. An undo racing the
  -- other side's accept of a different offer is the case.
  _lo := least(_offer.proposer_id, _offer.recipient_id);
  _hi := greatest(_offer.proposer_id, _offer.recipient_id);
  PERFORM 1 FROM public.participants WHERE id = _lo FOR UPDATE;
  PERFORM 1 FROM public.participants WHERE id = _hi FOR UPDATE;

  -- Lock every staked row before re-reading it, so the check below and the flip
  -- after it see the same world.
  PERFORM 1
     FROM public.card_copies cc
     JOIN public.trade_offer_items i
       ON i.kind = 'roster' AND i.card_copy_id = cc.id
    WHERE i.offer_id = _offer_id
      FOR UPDATE OF cc;

  PERFORM 1
     FROM public.secret_card_pulls sp
     JOIN public.trade_offer_items i
       ON i.kind = 'secret' AND i.secret_pull_id = sp.id
    WHERE i.offer_id = _offer_id
      FOR UPDATE OF sp;

  IF EXISTS (
    SELECT 1 FROM public.trade_offer_items i
     WHERE i.offer_id = _offer_id
       AND NOT public.trade_item_is_spare(
             CASE i.giver_side WHEN 'proposer' THEN _offer.proposer_id ELSE _offer.recipient_id END,
             i.kind, i.card_copy_id, i.secret_pull_id)
  ) OR NOT public.trade_leaves_a_copy(_offer_id)
    OR NOT public.trade_has_both_sides(_offer_id)
    -- And the offer is still the whole offer. The three above all ask about the
    -- items that remain; this is the one that notices an item that does not —
    -- and refuses outright on an offer old enough to have no baseline at all.
    OR _offer.staked_count IS NULL
    OR (SELECT count(*) FROM public.trade_offer_items WHERE offer_id = _offer_id)
         <> _offer.staked_count THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'stale');
  END IF;

  UPDATE public.trade_offers
     SET status = 'pending', resolved_at = NULL
   WHERE id = _offer_id;

  -- Who to poke. The offer is on the other person's screen again, and they were
  -- last told it had gone away.
  RETURN jsonb_build_object(
    'ok', true,
    'counterpartyId', CASE WHEN _actor_id = _offer.proposer_id
                             THEN _offer.recipient_id
                             ELSE _offer.proposer_id
                      END
  );
END;
$$;


COMMENT ON FUNCTION public.reopen_trade_offer(_offer_id uuid, _actor_id uuid, _within_seconds integer) IS 'Puts a declined or cancelled offer back to pending, for the person who resolved it, inside a window, and only while every staked card is still a spare its own side holds.';


CREATE FUNCTION public.reroll_copy_edition(_participant_id uuid, _card_copy_id uuid, _request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _price constant int := 50;
  _copy  public.card_copies;
  _bal   int;
  _new   text;
  _out   jsonb;
  _prior jsonb;
BEGIN
  IF _participant_id IS NULL OR _card_copy_id IS NULL OR _request_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  -- BEFORE THE LOCK AND BEFORE ANYTHING ELSE. A refused call should touch no
  -- rows at all, and this is the cheapest possible way to say no.
  IF NOT public.dust_enabled() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'disabled');
  END IF;

  -- Same order as mill_card_copy: participants, then the copy.
  PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;

  SELECT detail INTO _prior FROM public.dust_ledger
   WHERE participant_id = _participant_id
     AND reason = 'reroll_edition'
     AND detail->>'requestId' = _request_id::text;
  IF FOUND THEN RETURN _prior->'outcome'; END IF;

  SELECT * INTO _copy FROM public.card_copies
   WHERE id = _card_copy_id AND participant_id = _participant_id
   FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_yours'); END IF;

  -- Refused on a staked copy for a sharper reason than mill's: a re-roll does not
  -- delete anything, so nothing downstream would notice. The counterparty agreed
  -- to a finish they can see in the offer and would receive a different one.
  IF EXISTS (SELECT 1 FROM public.trade_offer_items i
               JOIN public.trade_offers o ON o.id = i.offer_id
              WHERE i.card_copy_id = _card_copy_id AND o.status = 'pending') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'staked');
  END IF;

  -- AND NOT ON THE MARKET, for the sharper of the two reasons again: a re-roll
  -- deletes nothing, so the listing survives it untouched and goes on advertising
  -- a finish this copy no longer has. The buyer agreed to the metal on the tile.
  IF EXISTS (SELECT 1 FROM public.market_listings l
              WHERE l.card_copy_id = _card_copy_id AND l.status = 'active') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'staked');
  END IF;

  _bal := public.dust_balance(_participant_id);
  IF _bal < _price THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'insufficient',
                              'balance', _bal, 'price', _price);
  END IF;

  -- RANDOM, not roll_card_edition(), and this is the one place in R4 where that
  -- is the right call. The pull derivation exists so a retry cannot re-draw;
  -- a re-roll is the opposite, and re-deriving the same triple would hand back
  -- the finish this copy already has and charge fifty dust for nothing. Its
  -- idempotence comes from _request_id above instead.
  _new := (SELECT CASE WHEN d <   50 THEN 'platinum'
                       WHEN d <  400 THEN 'gold'
                       WHEN d < 1200 THEN 'silver'
                       WHEN d < 3000 THEN 'bronze'
                       ELSE 'standard' END
             FROM (SELECT floor(random() * 10000)::int AS d) t);

  -- IT REPLACES, and is NOT a best-of. Everything around it — record_card_pulls,
  -- pull_secret_card, resync_card_pull, claim_guest_secrets — takes the better of
  -- two finishes, so the instinct to make this one do the same is strong and
  -- wrong: a best-of turns fifty dust into a risk-free ratchet, the whole league
  -- converges on platinum, and the ladder stops meaning anything. A re-roll is a
  -- gamble. It can go down.
  UPDATE public.card_copies
     SET edition = _new, edition_asserted_by = 'server'
   WHERE id = _card_copy_id;

  INSERT INTO public.dust_ledger (participant_id, delta, reason, ref, detail)
  VALUES (_participant_id, -_price, 'reroll_edition', _card_copy_id,
          jsonb_build_object('requestId', _request_id, 'from', _copy.edition, 'to', _new));

  -- card_pulls.edition is derived from the copies and one just changed —
  -- including possibly downward, which after a trade is the second path in the
  -- app where that column can fall.
  PERFORM public.resync_card_pull(_participant_id, _copy.event_participant_id);

  _out := jsonb_build_object('ok', true, 'price', _price,
    'from', _copy.edition, 'to', _new,
    'eventParticipantId', _copy.event_participant_id,
    'balance', public.dust_balance(_participant_id));

  UPDATE public.dust_ledger
     SET detail = detail || jsonb_build_object('outcome', _out)
   WHERE participant_id = _participant_id
     AND reason = 'reroll_edition'
     AND detail->>'requestId' = _request_id::text;

  RETURN _out;
END;
$$;


CREATE FUNCTION public.resync_card_pull(_participant_id uuid, _event_participant_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _n    int;
  _best text;
BEGIN
  SELECT count(*)::int INTO _n
    FROM public.card_copies
   WHERE participant_id = _participant_id
     AND event_participant_id = _event_participant_id;

  -- No copies left: the person does not hold the card at all, so the row goes.
  -- Unreachable through trading, which always leaves the giver at least one copy —
  -- and that is precisely what stops this from ever moving the public count.
  IF _n = 0 THEN
    DELETE FROM public.card_pulls
     WHERE participant_id = _participant_id
       AND event_participant_id = _event_participant_id;
    RETURN;
  END IF;

  -- Best across the copies. An unrecognised value ranks 99 and so loses to any
  -- real finish, which is what lets a corrupt string be displaced rather than
  -- preserved forever — the same argument card_edition_rank was written for.
  SELECT edition INTO _best
    FROM public.card_copies
   WHERE participant_id = _participant_id
     AND event_participant_id = _event_participant_id
   ORDER BY public.card_edition_rank(edition) ASC
   LIMIT 1;

  -- Upsert rather than update: the receiving side of a trade may not hold this
  -- card at all yet, and this is the one place that decides what its row says.
  -- last_pulled_at is deliberately untouched — it is a "when did we last hear
  -- about this" stamp owned by record_card_pulls, not a fact about the copies.
  INSERT INTO public.card_pulls (participant_id, event_participant_id, pull_count, edition)
  VALUES (_participant_id, _event_participant_id, _n, _best)
  ON CONFLICT (participant_id, event_participant_id) DO UPDATE
    SET pull_count = EXCLUDED.pull_count,
        edition    = EXCLUDED.edition;
END;
$$;


CREATE FUNCTION public.resync_secret_ownership(_participant_id uuid, _secret_card_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE _promote uuid;
BEGIN
  IF _participant_id IS NULL OR _secret_card_id IS NULL THEN RETURN; END IF;

  -- Already have an owning row, or nothing left at all: either way, nothing to do.
  IF EXISTS (
    SELECT 1 FROM public.secret_card_pulls
     WHERE participant_id = _participant_id
       AND secret_card_id = _secret_card_id
       AND NOT is_duplicate
  ) THEN RETURN; END IF;

  -- Best tier first, then the oldest — best-wins is the rule bestSecretTier and
  -- pull_secret_card already apply to every other copy question, and taking the
  -- oldest keeps the `firstPulledOn` the vault shows honest.
  SELECT id INTO _promote
    FROM public.secret_card_pulls
   WHERE participant_id = _participant_id
     AND secret_card_id = _secret_card_id
   ORDER BY public.secret_tier_rank(tier) ASC, pulled_on ASC
   LIMIT 1;

  IF _promote IS NULL THEN RETURN; END IF;

  -- secret_card_pulls_owned_once is satisfied by construction: the guard above
  -- proved there is no other non-duplicate row for this pair.
  UPDATE public.secret_card_pulls SET is_duplicate = false WHERE id = _promote;
END;
$$;


CREATE FUNCTION public.roll_card_edition(_participant_id uuid, _event_participant_id uuid, _day date) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'public'
    AS $$
  SELECT CASE
           WHEN d <   50 THEN 'platinum'
           WHEN d <  400 THEN 'gold'
           WHEN d < 1200 THEN 'silver'
           WHEN d < 3000 THEN 'bronze'
           ELSE 'standard'
         END
    FROM (
      SELECT (hashtextextended(
                _participant_id::text || ':' ||
                _event_participant_id::text || ':' ||
                (_day - DATE '1970-01-01')::text, 0) & 2147483647) % 10000 AS d
    ) t;
$$;


CREATE FUNCTION public.roll_secret_tier() RETURNS text
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
DECLARE _d int := floor(random() * 10000)::int;
BEGIN
  IF _d <   50 THEN RETURN 'mythic'; END IF;
  IF _d <  400 THEN RETURN 'legendary'; END IF;
  IF _d < 1200 THEN RETURN 'epic'; END IF;
  IF _d < 3000 THEN RETURN 'rare'; END IF;
  RETURN 'common';
END;
$$;


CREATE FUNCTION public.roll_secret_tier_at_least(_floor text) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
DECLARE _tier text := public.roll_secret_tier();
BEGIN
  -- secret_tier_rank COALESCEs anything it does not recognise to 99, so a NULL
  -- floor — day 3, which has none — or a misspelled one can never win this
  -- comparison and the plain roll stands. That is deliberately the failure mode:
  -- claim_streak_milestone files its claim row BEFORE calling the payout, so a
  -- floor it cannot read must degrade to the base rate rather than raise and take
  -- somebody's claim down with it.
  IF public.secret_tier_rank(_floor) < public.secret_tier_rank(_tier) THEN
    RETURN _floor;
  END IF;
  RETURN _tier;
END;
$$;


CREATE FUNCTION public.secret_sell_value(_tier text) RETURNS integer
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  SELECT COALESCE((ARRAY[300, 120, 60, 30, 15])[public.secret_tier_rank(_tier)], 15);
$$;


CREATE FUNCTION public.secret_tier_rank(_tier text) RETURNS integer
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'public'
    AS $$
  SELECT COALESCE(
    array_position(ARRAY['mythic','legendary','epic','rare','common'], _tier),
    99);
$$;


CREATE FUNCTION public.sell_secret_card(_participant_id uuid, _secret_pull_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _pull  public.secret_card_pulls;
  _award int;
BEGIN
  IF _participant_id IS NULL OR _secret_pull_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  -- BEFORE THE LOCK AND BEFORE ANYTHING ELSE. A refused call should touch no
  -- rows at all, and this is the cheapest possible way to say no.
  IF NOT public.dust_enabled() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'disabled');
  END IF;

  PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;

  SELECT * INTO _pull FROM public.secret_card_pulls
   WHERE id = _secret_pull_id AND participant_id = _participant_id
   FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_yours'); END IF;

  -- NOT STAKED ON A PENDING OFFER. trade_offer_items.secret_pull_id is
  -- ON DELETE CASCADE, so selling a staked copy silently removes an item from an
  -- offer somebody else has already read and is about to accept.
  -- trade_has_both_sides only catches a side reaching ZERO — an offer that
  -- shrinks from two cards to one passes every accept-time check, and the
  -- counterparty hands over their side for less than they agreed. The exact bug
  -- mill_card_copy guards against, refused here for the same reason.
  IF EXISTS (SELECT 1 FROM public.trade_offer_items i
               JOIN public.trade_offers o ON o.id = i.offer_id
              WHERE i.secret_pull_id = _secret_pull_id AND o.status = 'pending') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'staked');
  END IF;

  -- AND NOT ON THE MARKET. market_listings.secret_pull_id is ON DELETE CASCADE as
  -- well, so selling a listed copy to the house takes the shelf entry with it and
  -- nobody is told. Off the market first, and then it sells to the house freely.
  IF EXISTS (SELECT 1 FROM public.market_listings l
              WHERE l.secret_pull_id = _secret_pull_id AND l.status = 'active') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'staked');
  END IF;

  -- NO LAST-COPY GUARD, and that is the feature rather than an omission. It is
  -- the rule trading already keeps: trade_item_is_spare's 'secret' branch takes
  -- ANY copy, because unlike a roster card there is no public count riding on
  -- you keeping one — the only thing that has to survive is your own record
  -- staying coherent, and resync_secret_ownership below is what does that.
  --
  -- AND NO FLAT-FLOOR BRANCH either, which is the one place this departs from
  -- mill_card_copy's shape. That function pays 5 for anything a phone asserted,
  -- because card_copies.edition_asserted_by says a finish can arrive untrusted.
  -- secret_card_pulls.tier has no such path: it is only ever written by
  -- roll_secret_tier() or roll_secret_tier_at_least(), so every tier here is
  -- already the server's own. The asymmetry is deliberate, not a miss.
  _award := public.secret_sell_value(_pull.tier);

  DELETE FROM public.secret_card_pulls WHERE id = _secret_pull_id;

  INSERT INTO public.dust_ledger (participant_id, delta, reason, ref, detail)
  VALUES (_participant_id, _award, 'sell_secret', _secret_pull_id,
          jsonb_build_object('tier', _pull.tier, 'secretCardId', _pull.secret_card_id))
  ON CONFLICT DO NOTHING;

  -- If the row just sold was the OWNING one and duplicates remain, this promotes
  -- the best of them. Same reason mill_card_copy resyncs, and the same reason
  -- accept_trade_offer does: `is_duplicate = false` is the marker four separate
  -- counts read as "this person owns this card", and leaving it unset behind a
  -- sale would show a vault card that every count says is not theirs.
  PERFORM public.resync_secret_ownership(_participant_id, _pull.secret_card_id);

  RETURN jsonb_build_object('ok', true, 'awarded', _award,
    'tier', _pull.tier,
    'secretCardId', _pull.secret_card_id,
    'balance', public.dust_balance(_participant_id));
END;
$$;


CREATE FUNCTION public.snapshot_market_listing_item() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  -- list_card_for_dust has already locked and verified the row it names; this
  -- only copies it. A listing naming a row that does not exist fails its foreign
  -- key a moment later either way.
  IF NEW.kind = 'roster' THEN
    SELECT c.event_participant_id, c.edition, c.edition_asserted_by
      INTO NEW.listed_event_participant_id, NEW.listed_edition, NEW.listed_edition_asserted_by
      FROM public.card_copies c
     WHERE c.id = NEW.card_copy_id;
  ELSE
    SELECT p.secret_card_id, p.tier
      INTO NEW.listed_secret_card_id, NEW.listed_tier
      FROM public.secret_card_pulls p
     WHERE p.id = NEW.secret_pull_id;
  END IF;
  RETURN NEW;
END;
$$;


CREATE FUNCTION public.streak_runs(_participant_id uuid, _guest_id uuid) RETURNS TABLE(started_on date, ended_on date, len integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  -- The last day-60 reward this identity took, if any. Days BEFORE it are no
  -- longer part of any live run; the claim day itself still counts, so somebody
  -- who claims and then keeps opening is on day 2 tomorrow rather than being
  -- told their streak is dead the morning after their best one.
  WITH cut AS (
    SELECT max(claimed_on) AS day
      FROM public.streak_milestone_claims
     WHERE milestone = 60
       AND ((_participant_id IS NOT NULL AND participant_id = _participant_id)
         OR (_guest_id       IS NOT NULL AND guest_id       = _guest_id))
  ),
  -- DISTINCT because pack_opens_one_per_day is PARTIAL: "one row per day" only
  -- holds where participant_id IS NOT NULL. True of this filter either way, but
  -- the walk should not depend on reading the index that closely.
  days AS (
    SELECT DISTINCT opened_on
      FROM public.pack_opens, cut
     WHERE ((_participant_id IS NOT NULL AND participant_id = _participant_id)
         OR (_guest_id       IS NOT NULL AND guest_id       = _guest_id))
       AND (cut.day IS NULL OR opened_on >= cut.day)
  ), walk AS (
    SELECT opened_on,
           opened_on - (row_number() OVER (ORDER BY opened_on))::int AS grp
      FROM days
  )
  SELECT min(opened_on), max(opened_on), count(*)::int
    FROM walk
   GROUP BY grp;
$$;


CREATE FUNCTION public.swap_station_order(_event_id uuid, _a uuid, _b uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _oa integer;
  _ob integer;
BEGIN
  -- Lock both rows in a deterministic order so two concurrent reorders
  -- cannot interleave and produce duplicate station_order values.
  SELECT station_order INTO _oa FROM public.stations
    WHERE id = LEAST(_a, _b) AND event_id = _event_id FOR UPDATE;
  SELECT station_order INTO _ob FROM public.stations
    WHERE id = GREATEST(_a, _b) AND event_id = _event_id FOR UPDATE;

  IF _oa IS NULL OR _ob IS NULL THEN
    RAISE EXCEPTION 'Both stations must belong to the event';
  END IF;

  UPDATE public.stations SET station_order = _ob, updated_at = now()
    WHERE id = LEAST(_a, _b) AND event_id = _event_id;
  UPDATE public.stations SET station_order = _oa, updated_at = now()
    WHERE id = GREATEST(_a, _b) AND event_id = _event_id;
END;
$$;


CREATE FUNCTION public.tg_set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$;


CREATE FUNCTION public.tg_stamp_acquired_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
DECLARE
  _col text;
  _old jsonb := to_jsonb(OLD);
  _new jsonb := to_jsonb(NEW);
BEGIN
  FOREACH _col IN ARRAY TG_ARGV LOOP
    IF _old ->> _col IS NOT NULL
       AND _new ->> _col IS NOT NULL
       AND _new ->> _col <> _old ->> _col THEN
      NEW.acquired_at = now();
      RETURN NEW;
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;


CREATE FUNCTION public.trade_has_both_sides(_offer_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.trade_offer_items
                  WHERE offer_id = _offer_id AND giver_side = 'proposer')
     AND EXISTS (SELECT 1 FROM public.trade_offer_items
                  WHERE offer_id = _offer_id AND giver_side = 'recipient');
$$;


CREATE FUNCTION public.trade_item_is_spare(_giver_id uuid, _kind text, _card_copy_id uuid, _secret_pull_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
  SELECT CASE _kind
    WHEN 'roster' THEN EXISTS (
      -- The copy is the giver's, AND they hold a second one of the same card.
      --
      -- The >= 2 half is what makes the transfer legal under
      -- card_pulls_count_positive: the giver keeps at least one copy, so
      -- resync_card_pull never takes their row to zero and the public "Packed by
      -- N" count for this card cannot move because of a trade.
      --
      -- WHICH copy is now the giver's choice, including their best one. That is
      -- the point of per-copy: you always keep one of everything, and you decide
      -- which one you keep.
      SELECT 1 FROM public.card_copies mine
       WHERE mine.id = _card_copy_id
         AND mine.participant_id = _giver_id
         AND (SELECT count(*) FROM public.card_copies others
               WHERE others.participant_id = _giver_id
                 AND others.event_participant_id = mine.event_participant_id) >= 2)
    WHEN 'secret' THEN EXISTS (
      -- ANY copy, not just a duplicate. A secret you own one of is yours to give:
      -- unlike a roster card there is no public count riding on you keeping one,
      -- so the only thing that has to survive is your OWN record staying coherent,
      -- and resync_secret_ownership below is what does that.
      SELECT 1 FROM public.secret_card_pulls
       WHERE id = _secret_pull_id
         AND participant_id = _giver_id
         -- TODAY'S PULL INCLUDED. This used to refuse the day's un-granted row,
         -- because pull_secret_card read that row as the spent daily slot and
         -- moving it handed the slot back. open_pack replaced pull_secret_card
         -- and gates the day on pack_opens, which no trade touches.
         )
    ELSE false
  END;
$$;


CREATE FUNCTION public.trade_leaves_a_copy(_offer_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT NOT EXISTS (
    WITH staked AS (
      SELECT cc.participant_id AS pid, cc.event_participant_id AS ep, count(*) AS n
        FROM public.trade_offer_items i
        JOIN public.card_copies cc ON cc.id = i.card_copy_id
       WHERE i.offer_id = _offer_id AND i.kind = 'roster'
       GROUP BY cc.participant_id, cc.event_participant_id
    )
    SELECT 1 FROM staked s
     WHERE s.n >= (SELECT count(*) FROM public.card_copies o
                    WHERE o.participant_id = s.pid
                      AND o.event_participant_id = s.ep)
  );
$$;


CREATE FUNCTION public.trade_summary(_offer_id uuid, _giver_side text) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT coalesce(jsonb_agg(
    CASE i.kind
      WHEN 'roster' THEN jsonb_build_object('kind', 'roster',
                                            'eventParticipantId', cc.event_participant_id)
      ELSE jsonb_strip_nulls(jsonb_build_object('kind', 'secret',
                                                'secretCardId', sc.id,
                                                'name', sc.name))
    END ORDER BY i.kind, i.id), '[]'::jsonb)
    FROM public.trade_offer_items i
    LEFT JOIN public.card_copies       cc  ON cc.id  = i.card_copy_id
    LEFT JOIN public.secret_card_pulls sp2 ON sp2.id = i.secret_pull_id
    LEFT JOIN public.secret_cards      sc  ON sc.id  = sp2.secret_card_id
   WHERE i.offer_id = _offer_id
     AND i.giver_side = _giver_side
     AND (i.kind = 'secret' OR cc.id IS NOT NULL);
$$;


CREATE FUNCTION public.undo_last_draft_selection(_event_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _id uuid;
  _participant uuid;
BEGIN
  PERFORM 1 FROM public.events WHERE id = _event_id FOR UPDATE;

  SELECT id, participant_id INTO _id, _participant
  FROM public.draft_selections
  WHERE event_id = _event_id
  ORDER BY selection_order DESC
  LIMIT 1;

  IF _id IS NULL THEN
    RETURN NULL;
  END IF;

  DELETE FROM public.draft_selections WHERE id = _id;

  UPDATE public.event_participants
  SET selected_draft_position = NULL
  WHERE event_id = _event_id AND participant_id = _participant;

  RETURN _participant;
END;
$$;


CREATE FUNCTION public.update_run_result(_run_id uuid, _event_id uuid, _raw_time_ms integer, _penalty_ms integer, _splits jsonb, _penalties jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _prev_raw     int;
  _prev_penalty int;
BEGIN
  SELECT raw_time_ms, penalty_ms
    INTO _prev_raw, _prev_penalty
    FROM public.runs
   WHERE id = _run_id AND event_id = _event_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That run is not part of this event.';
  END IF;

  UPDATE public.runs
     SET raw_time_ms = _raw_time_ms, penalty_ms = _penalty_ms
   WHERE id = _run_id;

  DELETE FROM public.splits WHERE run_id = _run_id;
  DELETE FROM public.penalties WHERE run_id = _run_id;

  INSERT INTO public.splits (
    run_id, station_id, cumulative_time_ms, segment_time_ms,
    recorded_at, entry_method, client_key, corrected
  )
  SELECT _run_id, s.station_id, s.cumulative_time_ms, s.segment_time_ms,
         s.recorded_at, 'admin_edit', s.client_key, true
    FROM jsonb_to_recordset(COALESCE(_splits, '[]'::jsonb)) AS s(
      station_id         uuid,
      cumulative_time_ms int,
      segment_time_ms    int,
      recorded_at        timestamptz,
      client_key         text
    );

  INSERT INTO public.penalties (run_id, station_id, penalty_ms, reason, created_by, client_key)
  SELECT _run_id, p.station_id, p.penalty_ms, p.reason, 'admin', p.client_key
    FROM jsonb_to_recordset(COALESCE(_penalties, '[]'::jsonb)) AS p(
      station_id uuid,
      penalty_ms int,
      reason     text,
      client_key text
    );

  INSERT INTO public.audit_logs (
    event_id, entity_type, entity_id, action, previous_value, new_value, performed_by
  )
  VALUES (
    _event_id, 'runs', _run_id, 'update_run_result',
    jsonb_build_object('raw_time_ms', _prev_raw, 'penalty_ms', _prev_penalty),
    jsonb_build_object('raw_time_ms', _raw_time_ms, 'penalty_ms', _penalty_ms),
    'admin'
  );
END;
$$;


CREATE TABLE public.account_identities (
    user_id uuid NOT NULL,
    participant_id uuid,
    guest_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT account_identities_one_kind CHECK ((((participant_id IS NOT NULL) AND (guest_id IS NULL)) OR ((participant_id IS NULL) AND (guest_id IS NOT NULL))))
);


CREATE TABLE public.admin_accounts (
    user_id uuid NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


CREATE TABLE public.admin_grants (
    grant_key text NOT NULL,
    kind text NOT NULL,
    participant_id uuid NOT NULL,
    event_participant_id uuid,
    secret_card_id uuid,
    result jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


CREATE TABLE public.audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    entity_type text,
    entity_id uuid,
    action text NOT NULL,
    previous_value jsonb,
    new_value jsonb,
    performed_by text,
    performed_at timestamp with time zone DEFAULT now() NOT NULL
);


CREATE TABLE public.auth_attempts (
    kind text NOT NULL,
    key text NOT NULL,
    window_started_at timestamp with time zone DEFAULT now() NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL
);


CREATE TABLE public.award_votes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    category text NOT NULL,
    voter_participant_id uuid NOT NULL,
    target_participant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


CREATE TABLE public.awards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    participant_id uuid,
    award_name text NOT NULL,
    description text,
    award_type text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


CREATE TABLE public.card_adoptions (
    participant_id uuid NOT NULL,
    event_participant_id uuid NOT NULL,
    adopted_on date DEFAULT CURRENT_DATE NOT NULL
);


COMMENT ON TABLE public.card_adoptions IS 'Every (person, roster card) pair adopt_card_copies has ever considered. Server-only. A pair here is never adopted again, whatever the phone holds.';


CREATE TABLE public.card_comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_participant_id uuid NOT NULL,
    participant_id uuid,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    guest_key text,
    guest_name text,
    CONSTRAINT card_comments_body_len CHECK (((char_length(body) >= 1) AND (char_length(body) <= 280))),
    CONSTRAINT card_comments_identity_ck CHECK (((participant_id IS NOT NULL) <> (guest_key IS NOT NULL)))
);


CREATE TABLE public.card_copies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    participant_id uuid NOT NULL,
    event_participant_id uuid NOT NULL,
    edition text DEFAULT 'standard'::text NOT NULL,
    acquired_on date,
    source text DEFAULT 'pull'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    edition_asserted_by text DEFAULT 'client'::text NOT NULL,
    acquired_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_copies_edition_asserted_by_ck CHECK ((edition_asserted_by = ANY (ARRAY['client'::text, 'server'::text]))),
    CONSTRAINT card_copies_source_ck CHECK ((source = ANY (ARRAY['pull'::text, 'trade'::text, 'backfill'::text, 'adopt'::text, 'grant'::text, 'market'::text])))
);


COMMENT ON TABLE public.card_copies IS 'One row per copy of a roster card somebody holds. Server-only, exactly like card_pulls: the aggregate over it is public, the rows are not. card_pulls.pull_count and .edition are derived from this table by resync_card_pull().';


COMMENT ON COLUMN public.card_copies.edition_asserted_by IS 'server = roll_card_edition() decided this finish; client = it came off a phone (a pre-R4 pull, an adopt, a commissioner grant). Anything that PAYS BY edition trusts only server rows. Travels with the copy through a trade, because the derivation travelled with it.';


COMMENT ON COLUMN public.card_copies.acquired_at IS 'When this copy entered its current holder''s collection. Restarted by the trigger below on every hand-over, unlike created_at, which is when the copy was minted.';


CREATE TABLE public.card_mints (
    participant_id uuid NOT NULL,
    minted_on date NOT NULL,
    event_participant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


COMMENT ON TABLE public.card_mints IS 'One row per roster card a member minted on a league day. Append-only and never edited: a trade moves the copy, a mill deletes it, and neither may hand back a mint. Server-only, the card_pulls posture — it says who has packed whom, which is nobody else''s business.';


CREATE TABLE public.card_prompt_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    template_id uuid,
    template_slug text NOT NULL,
    template_name_snapshot text NOT NULL,
    event_id uuid,
    event_participant_id uuid,
    subject_name text NOT NULL,
    input_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    generated_prompt text NOT NULL,
    kind text NOT NULL,
    parent_prompt_id uuid,
    revision_instruction text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_prompt_runs_kind CHECK ((kind = ANY (ARRAY['initial'::text, 'revision'::text]))),
    CONSTRAINT card_prompt_runs_prompt_len CHECK (((char_length(generated_prompt) >= 20) AND (char_length(generated_prompt) <= 20000))),
    CONSTRAINT card_prompt_runs_subject_len CHECK (((char_length(subject_name) >= 1) AND (char_length(subject_name) <= 120)))
);


CREATE TABLE public.card_prompt_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    master_prompt text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_prompt_templates_prompt_len CHECK (((char_length(master_prompt) >= 20) AND (char_length(master_prompt) <= 12000))),
    CONSTRAINT card_prompt_templates_slug_len CHECK (((char_length(slug) >= 1) AND (char_length(slug) <= 80)))
);


CREATE TABLE public.card_pulls (
    participant_id uuid NOT NULL,
    event_participant_id uuid NOT NULL,
    pull_count integer DEFAULT 1 NOT NULL,
    first_pulled_at timestamp with time zone DEFAULT now() NOT NULL,
    last_pulled_at timestamp with time zone DEFAULT now() NOT NULL,
    edition text DEFAULT 'standard'::text NOT NULL,
    CONSTRAINT card_pulls_count_positive CHECK ((pull_count > 0))
);


COMMENT ON TABLE public.card_pulls IS 'Which people have packed which roster card. Server-only: the aggregate ("7 people have this card") is public and served by getCardPullCounts, but the per-member rows ("Alice has never packed Bob") are nobody else''s business.';


COMMENT ON COLUMN public.card_pulls.edition IS 'Best finish this person has ever pulled of this card. NOT NULL DEFAULT backfills every pre-existing row as standard, which is the honest statement: those cards were packed before editions existed. No CHECK, on purpose — the ids live in src/lib/card-edition.ts and an unrecognised value falls back to standard there, exactly as an unrecognised event_participants.card_rarity falls back to base.';


CREATE TABLE public.card_reactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_participant_id uuid NOT NULL,
    participant_id uuid,
    emoji text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    guest_key text,
    guest_name text,
    CONSTRAINT card_reactions_identity_ck CHECK (((participant_id IS NOT NULL) <> (guest_key IS NOT NULL)))
);


CREATE TABLE public.claimed_guests (
    guest_id uuid NOT NULL,
    participant_id uuid NOT NULL,
    claimed_at timestamp with time zone DEFAULT now() NOT NULL
);


CREATE TABLE public.collection_trophies (
    participant_id uuid NOT NULL,
    collection_id text NOT NULL,
    completed_on date NOT NULL,
    size_at_completion integer NOT NULL,
    via text NOT NULL,
    event_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT collection_trophies_size_at_completion_check CHECK ((size_at_completion > 0)),
    CONSTRAINT collection_trophies_via_check CHECK ((via = ANY (ARRAY['pull'::text, 'trade'::text, 'grant'::text, 'claim'::text, 'backfill'::text])))
);


COMMENT ON TABLE public.collection_trophies IS 'One row per person per finished secret-card set. Public: this is the only place a set size is allowed to be readable.';


CREATE TABLE public.draft_selections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    participant_id uuid NOT NULL,
    selection_order integer NOT NULL,
    draft_position integer NOT NULL,
    selected_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by text
);


CREATE TABLE public.dust_ledger (
    id bigint NOT NULL,
    participant_id uuid NOT NULL,
    delta integer NOT NULL,
    reason text NOT NULL,
    ref uuid,
    detail jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dust_ledger_delta_nonzero CHECK ((delta <> 0)),
    CONSTRAINT dust_ledger_reason_ck CHECK ((reason = ANY (ARRAY['dupe_secret'::text, 'sell_secret'::text, 'mill_copy'::text, 'buy_secret_pull'::text, 'reroll_edition'::text, 'market_buy'::text, 'market_sale'::text, 'milestone'::text, 'bounty'::text, 'admin_adjust'::text])))
);


COMMENT ON TABLE public.dust_ledger IS 'Dust, one row per movement, append-only. Server-only, the card_pulls posture: a balance is a proxy for how deep somebody''s collection is, and ref points straight at secret_card_pulls ids, so publishing it would leak the secret ledger sideways.';


ALTER TABLE public.dust_ledger ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.dust_ledger_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


CREATE TABLE public.event_archive_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    slug text NOT NULL,
    event_name text NOT NULL,
    event_year integer,
    snapshot jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


CREATE TABLE public.event_participants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    participant_id uuid NOT NULL,
    bib_number integer,
    running_order integer DEFAULT 0 NOT NULL,
    participation_status text DEFAULT 'waiting'::text NOT NULL,
    draft_choice_priority integer,
    selected_draft_position integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    photo_path text,
    card_path text,
    card_back_path text,
    card_rarity text,
    photo_path_thumb text,
    photo_path_medium text,
    card_path_thumb text,
    card_path_medium text,
    card_back_path_thumb text,
    card_back_path_medium text,
    on_clock_since timestamp with time zone
);


COMMENT ON COLUMN public.event_participants.card_path IS 'Front card art (storage path in participant-photos)';


COMMENT ON COLUMN public.event_participants.card_back_path IS 'Back card art (storage path in participant-photos)';


COMMENT ON COLUMN public.event_participants.card_rarity IS 'Admin override for card foil tier; null = derived from combine results';


COMMENT ON COLUMN public.event_participants.on_clock_since IS 'Set by setParticipantStatus when the status becomes "running", cleared on any other status. Spectator screens read it for an unofficial elapsed clock; the official time is always runs.raw_time_ms, which the timing console measures itself.';


CREATE TABLE public.event_secrets (
    event_id uuid NOT NULL,
    pin_salt text NOT NULL,
    pin_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


CREATE TABLE public.events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    year integer NOT NULL,
    event_date date,
    location text,
    status text DEFAULT 'setup'::text NOT NULL,
    timing_mode text DEFAULT 'standard'::text NOT NULL,
    splits_enabled boolean DEFAULT false NOT NULL,
    draft_size integer DEFAULT 16 NOT NULL,
    results_locked boolean DEFAULT false NOT NULL,
    draft_locked boolean DEFAULT false NOT NULL,
    running_order_locked boolean DEFAULT false NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    awards_locked boolean DEFAULT false NOT NULL,
    card_back_path text,
    card_back_path_thumb text,
    card_back_path_medium text,
    dust_enabled boolean DEFAULT false NOT NULL,
    nav_hidden text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT events_nav_hidden_hideable CHECK ((NOT (nav_hidden && ARRAY['vault'::text, 'shop'::text])))
);


COMMENT ON COLUMN public.events.card_back_path IS 'Universal back art for every player card in this event (storage path in participant-photos). Overridden per player by event_participants.card_back_path.';


COMMENT ON COLUMN public.events.dust_enabled IS 'Commissioner switch for the whole dust economy: earning, burning, buying and the shop. Read through the active event by dust_enabled(). Off means nothing accrues at all — see that function.';


COMMENT ON COLUMN public.events.nav_hidden IS 'Bottom-nav rows the commissioner has switched off, as ids from NAV_ROW_IDS in src/lib/nav.ts (pack, trade, board, league). Empty means the whole bar. "vault" is pinned and "shop" answers to dust_enabled, so neither is honoured here. Unrecognised ids are ignored by the client.';


CREATE VIEW public.events_public WITH (security_invoker='true') AS
 SELECT id,
    name,
    year,
    event_date,
    location,
    status,
    timing_mode,
    splits_enabled,
    draft_size,
    results_locked,
    draft_locked,
    running_order_locked,
    awards_locked,
    dust_enabled,
    nav_hidden,
    active,
    created_at,
    updated_at
   FROM public.events;


CREATE TABLE public.market_listings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    seller_id uuid NOT NULL,
    kind text NOT NULL,
    card_copy_id uuid,
    secret_pull_id uuid,
    price integer NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    buyer_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    listed_event_participant_id uuid,
    listed_edition text,
    listed_edition_asserted_by text,
    listed_secret_card_id uuid,
    listed_tier text,
    CONSTRAINT market_listings_identity_ck CHECK ((((kind = 'roster'::text) AND (secret_pull_id IS NULL) AND ((card_copy_id IS NOT NULL) OR (status <> 'active'::text))) OR ((kind = 'secret'::text) AND (card_copy_id IS NULL) AND ((secret_pull_id IS NOT NULL) OR (status <> 'active'::text))))),
    CONSTRAINT market_listings_kind_ck CHECK ((kind = ANY (ARRAY['roster'::text, 'secret'::text]))),
    CONSTRAINT market_listings_price_ck CHECK (((price >= 1) AND (price <= 9999))),
    CONSTRAINT market_listings_status_ck CHECK ((status = ANY (ARRAY['active'::text, 'sold'::text, 'cancelled'::text, 'voided'::text])))
);


COMMENT ON TABLE public.market_listings IS 'Cards on sale for dust, one row per listing. Server-only, the trade_offers posture: a listing names a card somebody holds and what they will part with it for, which is the private collection data card_pulls is locked down to protect. Reached only through requireMember()-guarded server functions.';


COMMENT ON COLUMN public.market_listings.listed_secret_card_id IS 'The secret card this listing was for, as of listing time. Server-only like every secret card id: read by getMyStall to name a sold card whose pull has since been destroyed, never shipped.';


CREATE TABLE public.member_codes (
    participant_id uuid NOT NULL,
    code_salt text NOT NULL,
    code_hash text NOT NULL,
    claimed_at timestamp with time zone,
    last_claimed_at timestamp with time zone,
    claim_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


CREATE TABLE public.pack_opens (
    participant_id uuid,
    opened_on date NOT NULL,
    event_id uuid,
    card_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    guest_id uuid,
    cards jsonb,
    CONSTRAINT pack_opens_card_count_non_negative CHECK ((card_count >= 0)),
    CONSTRAINT pack_opens_one_identity CHECK (((participant_id IS NULL) <> (guest_id IS NULL)))
);


COMMENT ON TABLE public.pack_opens IS 'One row per person per league day they opened a pack. Server-only: unlike card_pulls there is no public aggregate over this at all.';


COMMENT ON COLUMN public.pack_opens.cards IS 'The three slots as dealt, in order, written once by open_pack. NULL on rows from before the server dealt packs. Each slot is {kind, id, ...} -- see open_pack for the shapes.';


CREATE TABLE public.participants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    nickname text,
    fantasy_team_name text,
    profile_image_url text,
    team_logo_url text,
    bio text,
    trash_talk_quote text,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    is_collector boolean DEFAULT false NOT NULL
);


COMMENT ON COLUMN public.participants.is_collector IS 'Signed-in account with a card collection but not a combine athlete: tradeable, but excluded from roster, claim and draft surfaces.';


CREATE TABLE public.penalties (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_id uuid NOT NULL,
    station_id uuid,
    penalty_ms integer NOT NULL,
    reason text,
    notes text,
    created_by text,
    client_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


CREATE TABLE public.running_order_randomizations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    randomized_scope text,
    previous_order jsonb,
    resulting_order jsonb,
    randomization_seed text,
    randomized_by text,
    randomized_at timestamp with time zone DEFAULT now() NOT NULL
);


CREATE TABLE public.runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    participant_id uuid NOT NULL,
    attempt_number integer DEFAULT 1 NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    raw_time_ms integer,
    paused_duration_ms integer DEFAULT 0 NOT NULL,
    penalty_ms integer DEFAULT 0 NOT NULL,
    official_time_ms integer GENERATED ALWAYS AS ((COALESCE(raw_time_ms, 0) + COALESCE(penalty_ms, 0))) STORED,
    status text DEFAULT 'scheduled'::text NOT NULL,
    notes text,
    is_official boolean DEFAULT false NOT NULL,
    client_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


CREATE TABLE public.secret_card_pulls (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    participant_id uuid,
    secret_card_id uuid NOT NULL,
    pulled_on date NOT NULL,
    event_id uuid,
    is_duplicate boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    granted boolean DEFAULT false NOT NULL,
    guest_id uuid,
    tier text DEFAULT 'common'::text NOT NULL,
    acquired_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT secret_card_pulls_identity_ck CHECK (((participant_id IS NOT NULL) <> (guest_id IS NOT NULL)))
);


COMMENT ON TABLE public.secret_card_pulls IS 'Who pulled which secret card, and on which league day. Readable by anon this would be worse than the catalogue: it leaks card ids, who owns what, and the set size from a row count against the roster.';


COMMENT ON COLUMN public.secret_card_pulls.guest_id IS 'Server-minted, HMAC-signed anonymous identity for a visitor who has not claimed a player. Never accepted from a request payload.';


COMMENT ON COLUMN public.secret_card_pulls.acquired_at IS 'When this pull entered its current holder''s collection. See card_copies.acquired_at.';


CREATE TABLE public.secret_cards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    flavour text,
    foil text DEFAULT 'rosette'::text NOT NULL,
    art_path text,
    back_path text,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    weight integer DEFAULT 100 NOT NULL,
    border_fx text DEFAULT 'spin'::text NOT NULL,
    collection text,
    CONSTRAINT secret_cards_name_len CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60))),
    CONSTRAINT secret_cards_weight_check CHECK (((weight >= 0) AND (weight <= 10000)))
);


COMMENT ON TABLE public.secret_cards IS 'League-wide secret card catalogue. Deliberately not event-scoped: the set is uploaded once and carries forward across combines. Server-only; never exposed through events_public or realtime.';


COMMENT ON COLUMN public.secret_cards.weight IS 'Relative pull weight. 0 removes a card from the daily draw entirely without retiring it. Compared as a ratio: 200 vs 100 means twice as likely.';


COMMENT ON COLUMN public.secret_cards.border_fx IS 'Border ring animation id. No CHECK on purpose — unknown values fall back in TS (secretFoil), mirroring foil.';


CREATE TABLE public.secret_collections (
    id text NOT NULL,
    label text NOT NULL,
    sort_order integer DEFAULT 100 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    accent text
);


CREATE TABLE public.splits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_id uuid NOT NULL,
    station_id uuid NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    cumulative_time_ms integer NOT NULL,
    segment_time_ms integer,
    entry_method text DEFAULT 'live_manual'::text NOT NULL,
    recorded_by text,
    corrected boolean DEFAULT false NOT NULL,
    correction_reason text,
    client_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


CREATE TABLE public.stations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    name text NOT NULL,
    short_name text,
    description text,
    station_order integer DEFAULT 0 NOT NULL,
    icon text,
    station_type text DEFAULT 'skill'::text NOT NULL,
    split_enabled boolean DEFAULT true NOT NULL,
    attempts_allowed integer DEFAULT 0 NOT NULL,
    success_required boolean DEFAULT true NOT NULL,
    penalty_rule text,
    penalty_amount_ms integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    tiebreaker_station boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


CREATE TABLE public.streak_milestone_claims (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    participant_id uuid,
    guest_id uuid,
    streak_started_on date NOT NULL,
    milestone integer NOT NULL,
    claimed_on date NOT NULL,
    reward_kind text DEFAULT 'secret'::text NOT NULL,
    reward_ref uuid,
    event_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reward_tier text,
    CONSTRAINT streak_milestone_claims_milestone_positive CHECK ((milestone > 0)),
    CONSTRAINT streak_milestone_claims_one_identity CHECK (((participant_id IS NULL) <> (guest_id IS NULL))),
    CONSTRAINT streak_milestone_claims_reward_kind_ck CHECK ((reward_kind = ANY (ARRAY['secret'::text, 'roster'::text])))
);


COMMENT ON TABLE public.streak_milestone_claims IS 'One row per milestone cashed in, per identity, per streak run. Server-only, same posture as pack_opens: nobody is ever told what somebody else has claimed.';


COMMENT ON COLUMN public.streak_milestone_claims.reward_tier IS 'The level this rung actually paid, frozen at claim time. secret_card_pulls.tier is upgraded in place by later duplicates and is not a record of what was handed over.';


CREATE TABLE public.trade_offer_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    offer_id uuid NOT NULL,
    giver_side text NOT NULL,
    kind text NOT NULL,
    card_copy_id uuid,
    secret_pull_id uuid,
    CONSTRAINT trade_offer_items_identity_ck CHECK ((((kind = 'roster'::text) AND (card_copy_id IS NOT NULL) AND (secret_pull_id IS NULL)) OR ((kind = 'secret'::text) AND (secret_pull_id IS NOT NULL) AND (card_copy_id IS NULL)))),
    CONSTRAINT trade_offer_items_kind_ck CHECK ((kind = ANY (ARRAY['roster'::text, 'secret'::text]))),
    CONSTRAINT trade_offer_items_side_ck CHECK ((giver_side = ANY (ARRAY['proposer'::text, 'recipient'::text])))
);


COMMENT ON TABLE public.trade_offer_items IS 'The cards staked on each side of an offer. Server-only for the same reason trade_offers is.';


CREATE TABLE public.trade_offers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    proposer_id uuid NOT NULL,
    recipient_id uuid NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    staked_count integer,
    CONSTRAINT trade_offers_not_self_ck CHECK ((proposer_id <> recipient_id)),
    CONSTRAINT trade_offers_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'declined'::text, 'cancelled'::text, 'voided'::text])))
);


COMMENT ON TABLE public.trade_offers IS 'Pending and resolved swap offers. Server-only: an offer names cards a member holds, which is the same private collection data card_pulls exists to keep off the wire. Never published to realtime.';


COMMENT ON COLUMN public.trade_offers.staked_count IS 'How many items the offer was created with, or NULL for an offer that predates the column. Never decremented: it is the baseline reopen_trade_offer compares the surviving trade_offer_items against, so a stake lost to a cascade is visible. NULL is refused rather than guessed.';


CREATE TABLE public.trades (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    offer_id uuid,
    proposer_id uuid NOT NULL,
    recipient_id uuid NOT NULL,
    proposer_gave jsonb DEFAULT '[]'::jsonb NOT NULL,
    recipient_gave jsonb DEFAULT '[]'::jsonb NOT NULL,
    executed_at timestamp with time zone DEFAULT now() NOT NULL
);


COMMENT ON TABLE public.trades IS 'Completed swaps. THE ONLY PUBLIC TABLE IN THE TRADING FEATURE: anon-readable and published to realtime, so every phone sees a trade land.';


COMMENT ON COLUMN public.trades.proposer_gave IS 'PUBLIC-SAFE SUMMARY. Roster items carry their event_participant_id, which is public data on a public card. Secret items carry {"kind":"secret","secretCardId":...,"name":...} — deliberately widened from the old kind-only shape so the league feed can say which secret moved. A NAME only: no art_path, flavour, foil or tier, and only for cards that actually changed hands, so the catalogue that secret_cards being server-only protects is still not enumerable from here. Built only inside accept_trade_offer.';


COMMENT ON COLUMN public.trades.recipient_gave IS 'PUBLIC-SAFE SUMMARY. Same shape and same rules as proposer_gave.';


ALTER TABLE ONLY public.account_identities
    ADD CONSTRAINT account_identities_pkey PRIMARY KEY (user_id);


ALTER TABLE ONLY public.admin_accounts
    ADD CONSTRAINT admin_accounts_pkey PRIMARY KEY (user_id);


ALTER TABLE ONLY public.admin_grants
    ADD CONSTRAINT admin_grants_pkey PRIMARY KEY (grant_key);


ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.auth_attempts
    ADD CONSTRAINT auth_attempts_pkey PRIMARY KEY (kind, key);


ALTER TABLE ONLY public.award_votes
    ADD CONSTRAINT award_votes_event_id_category_voter_participant_id_key UNIQUE (event_id, category, voter_participant_id);


ALTER TABLE ONLY public.award_votes
    ADD CONSTRAINT award_votes_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.awards
    ADD CONSTRAINT awards_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.card_adoptions
    ADD CONSTRAINT card_adoptions_pkey PRIMARY KEY (participant_id, event_participant_id);


ALTER TABLE ONLY public.card_comments
    ADD CONSTRAINT card_comments_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.card_copies
    ADD CONSTRAINT card_copies_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.card_mints
    ADD CONSTRAINT card_mints_pkey PRIMARY KEY (participant_id, minted_on, event_participant_id);


ALTER TABLE ONLY public.card_prompt_runs
    ADD CONSTRAINT card_prompt_runs_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.card_prompt_templates
    ADD CONSTRAINT card_prompt_templates_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.card_prompt_templates
    ADD CONSTRAINT card_prompt_templates_slug_key UNIQUE (slug);


ALTER TABLE ONLY public.card_pulls
    ADD CONSTRAINT card_pulls_pkey PRIMARY KEY (participant_id, event_participant_id);


ALTER TABLE ONLY public.card_reactions
    ADD CONSTRAINT card_reactions_event_participant_id_participant_id_emoji_key UNIQUE (event_participant_id, participant_id, emoji);


ALTER TABLE ONLY public.card_reactions
    ADD CONSTRAINT card_reactions_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.claimed_guests
    ADD CONSTRAINT claimed_guests_pkey PRIMARY KEY (guest_id);


ALTER TABLE ONLY public.collection_trophies
    ADD CONSTRAINT collection_trophies_pkey PRIMARY KEY (participant_id, collection_id);


ALTER TABLE ONLY public.draft_selections
    ADD CONSTRAINT draft_selections_event_id_draft_position_key UNIQUE (event_id, draft_position);


ALTER TABLE ONLY public.draft_selections
    ADD CONSTRAINT draft_selections_event_id_participant_id_key UNIQUE (event_id, participant_id);


ALTER TABLE ONLY public.draft_selections
    ADD CONSTRAINT draft_selections_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.dust_ledger
    ADD CONSTRAINT dust_ledger_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.event_archive_snapshots
    ADD CONSTRAINT event_archive_snapshots_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.event_archive_snapshots
    ADD CONSTRAINT event_archive_snapshots_slug_key UNIQUE (slug);


ALTER TABLE ONLY public.event_participants
    ADD CONSTRAINT event_participants_event_id_participant_id_key UNIQUE (event_id, participant_id);


ALTER TABLE ONLY public.event_participants
    ADD CONSTRAINT event_participants_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.event_secrets
    ADD CONSTRAINT event_secrets_pkey PRIMARY KEY (event_id);


ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.market_listings
    ADD CONSTRAINT market_listings_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.member_codes
    ADD CONSTRAINT member_codes_pkey PRIMARY KEY (participant_id);


ALTER TABLE ONLY public.participants
    ADD CONSTRAINT participants_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.penalties
    ADD CONSTRAINT penalties_client_key_key UNIQUE (client_key);


ALTER TABLE ONLY public.penalties
    ADD CONSTRAINT penalties_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.running_order_randomizations
    ADD CONSTRAINT running_order_randomizations_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_client_key_key UNIQUE (client_key);


ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.secret_card_pulls
    ADD CONSTRAINT secret_card_pulls_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.secret_cards
    ADD CONSTRAINT secret_cards_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.secret_collections
    ADD CONSTRAINT secret_collections_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.splits
    ADD CONSTRAINT splits_client_key_key UNIQUE (client_key);


ALTER TABLE ONLY public.splits
    ADD CONSTRAINT splits_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.stations
    ADD CONSTRAINT stations_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.streak_milestone_claims
    ADD CONSTRAINT streak_milestone_claims_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.trade_offer_items
    ADD CONSTRAINT trade_offer_items_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.trade_offers
    ADD CONSTRAINT trade_offers_pkey PRIMARY KEY (id);


ALTER TABLE ONLY public.trades
    ADD CONSTRAINT trades_pkey PRIMARY KEY (id);


CREATE INDEX account_identities_guest_idx ON public.account_identities USING btree (guest_id) WHERE (guest_id IS NOT NULL);


CREATE UNIQUE INDEX account_identities_guest_uniq ON public.account_identities USING btree (guest_id) WHERE (guest_id IS NOT NULL);


CREATE INDEX account_identities_participant_idx ON public.account_identities USING btree (participant_id) WHERE (participant_id IS NOT NULL);


CREATE INDEX awards_event_idx ON public.awards USING btree (event_id);


CREATE INDEX card_comments_card_idx ON public.card_comments USING btree (event_participant_id, created_at);


CREATE INDEX card_copies_acquired_idx ON public.card_copies USING btree (participant_id, acquired_at DESC);


CREATE UNIQUE INDEX card_copies_one_pull_per_day ON public.card_copies USING btree (participant_id, event_participant_id, acquired_on) WHERE (source = 'pull'::text);


CREATE INDEX card_copies_owner_idx ON public.card_copies USING btree (participant_id, event_participant_id);


CREATE INDEX card_prompt_runs_event_recent_idx ON public.card_prompt_runs USING btree (event_id, created_at DESC);


CREATE INDEX card_pulls_card_idx ON public.card_pulls USING btree (event_participant_id);


CREATE INDEX card_reactions_card_idx ON public.card_reactions USING btree (event_participant_id);


CREATE UNIQUE INDEX card_reactions_guest_uniq ON public.card_reactions USING btree (event_participant_id, guest_key, emoji) WHERE (guest_key IS NOT NULL);


CREATE INDEX collection_trophies_collection_idx ON public.collection_trophies USING btree (collection_id);


CREATE UNIQUE INDEX draft_selections_event_order_key ON public.draft_selections USING btree (event_id, selection_order);


CREATE UNIQUE INDEX dust_ledger_earn_once ON public.dust_ledger USING btree (participant_id, reason, ref) WHERE ((ref IS NOT NULL) AND (reason = ANY (ARRAY['dupe_secret'::text, 'sell_secret'::text, 'mill_copy'::text, 'market_buy'::text, 'market_sale'::text])));


CREATE INDEX dust_ledger_owner_idx ON public.dust_ledger USING btree (participant_id, id DESC);


CREATE INDEX event_archive_snapshots_event_idx ON public.event_archive_snapshots USING btree (event_id);


CREATE INDEX event_participants_event_idx ON public.event_participants USING btree (event_id, running_order);


CREATE UNIQUE INDEX events_one_active ON public.events USING btree (active) WHERE active;


CREATE UNIQUE INDEX market_listings_one_active_copy ON public.market_listings USING btree (card_copy_id) WHERE ((status = 'active'::text) AND (card_copy_id IS NOT NULL));


CREATE UNIQUE INDEX market_listings_one_active_secret ON public.market_listings USING btree (secret_pull_id) WHERE ((status = 'active'::text) AND (secret_pull_id IS NOT NULL));


CREATE INDEX market_listings_open_idx ON public.market_listings USING btree (event_id, status, created_at DESC);


CREATE INDEX market_listings_seller_idx ON public.market_listings USING btree (seller_id, status);


CREATE UNIQUE INDEX pack_opens_guest_one_per_day ON public.pack_opens USING btree (guest_id, opened_on) WHERE (guest_id IS NOT NULL);


CREATE UNIQUE INDEX pack_opens_one_per_day ON public.pack_opens USING btree (participant_id, opened_on) WHERE (participant_id IS NOT NULL);


CREATE INDEX participants_is_collector_idx ON public.participants USING btree (is_collector) WHERE is_collector;


CREATE INDEX runs_event_idx ON public.runs USING btree (event_id, official_time_ms);


CREATE INDEX runs_participant_idx ON public.runs USING btree (event_id, participant_id);


CREATE INDEX secret_card_pulls_acquired_idx ON public.secret_card_pulls USING btree (participant_id, acquired_at DESC);


CREATE INDEX secret_card_pulls_card_idx ON public.secret_card_pulls USING btree (secret_card_id);


CREATE INDEX secret_card_pulls_day_idx ON public.secret_card_pulls USING btree (participant_id, pulled_on) WHERE (participant_id IS NOT NULL);


CREATE INDEX secret_card_pulls_guest_day_idx ON public.secret_card_pulls USING btree (guest_id, pulled_on) WHERE (guest_id IS NOT NULL);


CREATE UNIQUE INDEX secret_card_pulls_guest_owned_once ON public.secret_card_pulls USING btree (guest_id, secret_card_id) WHERE ((guest_id IS NOT NULL) AND (NOT is_duplicate));


CREATE UNIQUE INDEX secret_card_pulls_owned_once ON public.secret_card_pulls USING btree (participant_id, secret_card_id) WHERE (NOT is_duplicate);


CREATE INDEX secret_cards_collection_idx ON public.secret_cards USING btree (collection);


CREATE INDEX secret_collections_sort_idx ON public.secret_collections USING btree (sort_order);


CREATE INDEX splits_run_idx ON public.splits USING btree (run_id);


CREATE INDEX stations_event_idx ON public.stations USING btree (event_id, station_order);


CREATE UNIQUE INDEX streak_milestone_claims_guest_once ON public.streak_milestone_claims USING btree (guest_id, streak_started_on, milestone) WHERE (guest_id IS NOT NULL);


CREATE UNIQUE INDEX streak_milestone_claims_once ON public.streak_milestone_claims USING btree (participant_id, streak_started_on, milestone) WHERE (participant_id IS NOT NULL);


CREATE INDEX trade_offer_items_card_copy_idx ON public.trade_offer_items USING btree (card_copy_id) WHERE (card_copy_id IS NOT NULL);


CREATE INDEX trade_offer_items_offer_idx ON public.trade_offer_items USING btree (offer_id);


CREATE UNIQUE INDEX trade_offer_items_roster_once ON public.trade_offer_items USING btree (offer_id, card_copy_id) WHERE (kind = 'roster'::text);


CREATE UNIQUE INDEX trade_offer_items_secret_once ON public.trade_offer_items USING btree (offer_id, secret_pull_id) WHERE (kind = 'secret'::text);


CREATE INDEX trade_offer_items_secret_pull_idx ON public.trade_offer_items USING btree (secret_pull_id) WHERE (secret_pull_id IS NOT NULL);


CREATE INDEX trade_offers_proposer_idx ON public.trade_offers USING btree (proposer_id, status);


CREATE INDEX trade_offers_recipient_idx ON public.trade_offers USING btree (recipient_id, status);


CREATE INDEX trades_event_idx ON public.trades USING btree (event_id, executed_at DESC);


CREATE TRIGGER account_identities_set_updated_at BEFORE UPDATE ON public.account_identities FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER award_votes_set_updated_at BEFORE UPDATE ON public.award_votes FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER award_votes_updated BEFORE UPDATE ON public.award_votes FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER card_comments_refuse_claimed_guest BEFORE INSERT ON public.card_comments FOR EACH ROW EXECUTE FUNCTION public.refuse_claimed_guest_social();


CREATE TRIGGER card_copies_acquired_at BEFORE UPDATE ON public.card_copies FOR EACH ROW EXECUTE FUNCTION public.tg_stamp_acquired_at('participant_id');


CREATE TRIGGER card_copies_keep_market_receipts BEFORE DELETE ON public.card_copies FOR EACH ROW EXECUTE FUNCTION public.keep_settled_market_listings();


CREATE TRIGGER card_prompt_templates_updated BEFORE UPDATE ON public.card_prompt_templates FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER card_reactions_refuse_claimed_guest BEFORE INSERT ON public.card_reactions FOR EACH ROW EXECUTE FUNCTION public.refuse_claimed_guest_social();


CREATE TRIGGER event_participants_updated BEFORE UPDATE ON public.event_participants FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER event_secrets_updated BEFORE UPDATE ON public.event_secrets FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER events_updated BEFORE UPDATE ON public.events FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER market_listings_snapshot_item BEFORE INSERT ON public.market_listings FOR EACH ROW EXECUTE FUNCTION public.snapshot_market_listing_item();


CREATE TRIGGER member_codes_set_updated_at BEFORE UPDATE ON public.member_codes FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER member_codes_updated BEFORE UPDATE ON public.member_codes FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER participants_updated BEFORE UPDATE ON public.participants FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER runs_updated BEFORE UPDATE ON public.runs FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER secret_card_pulls_acquired_at BEFORE UPDATE ON public.secret_card_pulls FOR EACH ROW EXECUTE FUNCTION public.tg_stamp_acquired_at('participant_id', 'guest_id');


CREATE TRIGGER secret_card_pulls_keep_market_receipts BEFORE DELETE ON public.secret_card_pulls FOR EACH ROW EXECUTE FUNCTION public.keep_settled_market_listings();


CREATE TRIGGER secret_cards_updated BEFORE UPDATE ON public.secret_cards FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER secret_collections_set_updated_at BEFORE UPDATE ON public.secret_collections FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.admin_accounts FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER splits_updated BEFORE UPDATE ON public.splits FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER stations_updated BEFORE UPDATE ON public.stations FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();


CREATE TRIGGER trade_offer_items_count AFTER INSERT ON public.trade_offer_items FOR EACH ROW EXECUTE FUNCTION public.count_trade_offer_stake();


ALTER TABLE ONLY public.account_identities
    ADD CONSTRAINT account_identities_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.admin_accounts
    ADD CONSTRAINT admin_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.admin_grants
    ADD CONSTRAINT admin_grants_event_participant_id_fkey FOREIGN KEY (event_participant_id) REFERENCES public.event_participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.admin_grants
    ADD CONSTRAINT admin_grants_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.award_votes
    ADD CONSTRAINT award_votes_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.award_votes
    ADD CONSTRAINT award_votes_target_participant_id_fkey FOREIGN KEY (target_participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.award_votes
    ADD CONSTRAINT award_votes_voter_participant_id_fkey FOREIGN KEY (voter_participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.awards
    ADD CONSTRAINT awards_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.awards
    ADD CONSTRAINT awards_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.card_adoptions
    ADD CONSTRAINT card_adoptions_event_participant_id_fkey FOREIGN KEY (event_participant_id) REFERENCES public.event_participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.card_adoptions
    ADD CONSTRAINT card_adoptions_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.card_comments
    ADD CONSTRAINT card_comments_event_participant_id_fkey FOREIGN KEY (event_participant_id) REFERENCES public.event_participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.card_comments
    ADD CONSTRAINT card_comments_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.card_copies
    ADD CONSTRAINT card_copies_event_participant_id_fkey FOREIGN KEY (event_participant_id) REFERENCES public.event_participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.card_copies
    ADD CONSTRAINT card_copies_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.card_mints
    ADD CONSTRAINT card_mints_event_participant_id_fkey FOREIGN KEY (event_participant_id) REFERENCES public.event_participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.card_mints
    ADD CONSTRAINT card_mints_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.card_prompt_runs
    ADD CONSTRAINT card_prompt_runs_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.card_prompt_runs
    ADD CONSTRAINT card_prompt_runs_event_participant_id_fkey FOREIGN KEY (event_participant_id) REFERENCES public.event_participants(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.card_prompt_runs
    ADD CONSTRAINT card_prompt_runs_parent_prompt_id_fkey FOREIGN KEY (parent_prompt_id) REFERENCES public.card_prompt_runs(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.card_prompt_runs
    ADD CONSTRAINT card_prompt_runs_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.card_prompt_templates(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.card_pulls
    ADD CONSTRAINT card_pulls_event_participant_id_fkey FOREIGN KEY (event_participant_id) REFERENCES public.event_participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.card_pulls
    ADD CONSTRAINT card_pulls_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.card_reactions
    ADD CONSTRAINT card_reactions_event_participant_id_fkey FOREIGN KEY (event_participant_id) REFERENCES public.event_participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.card_reactions
    ADD CONSTRAINT card_reactions_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.claimed_guests
    ADD CONSTRAINT claimed_guests_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.collection_trophies
    ADD CONSTRAINT collection_trophies_collection_id_fkey FOREIGN KEY (collection_id) REFERENCES public.secret_collections(id) ON DELETE RESTRICT;


ALTER TABLE ONLY public.collection_trophies
    ADD CONSTRAINT collection_trophies_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.collection_trophies
    ADD CONSTRAINT collection_trophies_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.draft_selections
    ADD CONSTRAINT draft_selections_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.draft_selections
    ADD CONSTRAINT draft_selections_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.dust_ledger
    ADD CONSTRAINT dust_ledger_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.event_archive_snapshots
    ADD CONSTRAINT event_archive_snapshots_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.event_participants
    ADD CONSTRAINT event_participants_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.event_participants
    ADD CONSTRAINT event_participants_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.event_secrets
    ADD CONSTRAINT event_secrets_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.market_listings
    ADD CONSTRAINT market_listings_buyer_id_fkey FOREIGN KEY (buyer_id) REFERENCES public.participants(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.market_listings
    ADD CONSTRAINT market_listings_card_copy_id_fkey FOREIGN KEY (card_copy_id) REFERENCES public.card_copies(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.market_listings
    ADD CONSTRAINT market_listings_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.market_listings
    ADD CONSTRAINT market_listings_secret_pull_id_fkey FOREIGN KEY (secret_pull_id) REFERENCES public.secret_card_pulls(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.market_listings
    ADD CONSTRAINT market_listings_seller_id_fkey FOREIGN KEY (seller_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.member_codes
    ADD CONSTRAINT member_codes_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.pack_opens
    ADD CONSTRAINT pack_opens_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.pack_opens
    ADD CONSTRAINT pack_opens_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.penalties
    ADD CONSTRAINT penalties_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.runs(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.penalties
    ADD CONSTRAINT penalties_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.stations(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.running_order_randomizations
    ADD CONSTRAINT running_order_randomizations_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.secret_card_pulls
    ADD CONSTRAINT secret_card_pulls_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.secret_card_pulls
    ADD CONSTRAINT secret_card_pulls_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.secret_card_pulls
    ADD CONSTRAINT secret_card_pulls_secret_card_id_fkey FOREIGN KEY (secret_card_id) REFERENCES public.secret_cards(id) ON DELETE RESTRICT;


ALTER TABLE ONLY public.splits
    ADD CONSTRAINT splits_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.runs(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.splits
    ADD CONSTRAINT splits_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.stations(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.stations
    ADD CONSTRAINT stations_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.streak_milestone_claims
    ADD CONSTRAINT streak_milestone_claims_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.streak_milestone_claims
    ADD CONSTRAINT streak_milestone_claims_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.trade_offer_items
    ADD CONSTRAINT trade_offer_items_card_copy_id_fkey FOREIGN KEY (card_copy_id) REFERENCES public.card_copies(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.trade_offer_items
    ADD CONSTRAINT trade_offer_items_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES public.trade_offers(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.trade_offer_items
    ADD CONSTRAINT trade_offer_items_secret_pull_id_fkey FOREIGN KEY (secret_pull_id) REFERENCES public.secret_card_pulls(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.trade_offers
    ADD CONSTRAINT trade_offers_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.trade_offers
    ADD CONSTRAINT trade_offers_proposer_id_fkey FOREIGN KEY (proposer_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.trade_offers
    ADD CONSTRAINT trade_offers_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.trades
    ADD CONSTRAINT trades_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.trades
    ADD CONSTRAINT trades_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES public.trade_offers(id) ON DELETE SET NULL;


ALTER TABLE ONLY public.trades
    ADD CONSTRAINT trades_proposer_id_fkey FOREIGN KEY (proposer_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE ONLY public.trades
    ADD CONSTRAINT trades_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.participants(id) ON DELETE CASCADE;


ALTER TABLE public.account_identities ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.admin_accounts ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.admin_grants ENABLE ROW LEVEL SECURITY;


CREATE POLICY "archive public read" ON public.event_archive_snapshots FOR SELECT USING (true);


ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.auth_attempts ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.award_votes ENABLE ROW LEVEL SECURITY;


CREATE POLICY "award_votes no direct access" ON public.award_votes FOR SELECT USING (false);


ALTER TABLE public.awards ENABLE ROW LEVEL SECURITY;


CREATE POLICY "awards public read" ON public.awards FOR SELECT USING (true);


ALTER TABLE public.card_adoptions ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.card_comments ENABLE ROW LEVEL SECURITY;


CREATE POLICY "card_comments no direct writes" ON public.card_comments TO anon, authenticated USING (false) WITH CHECK (false);


CREATE POLICY "card_comments public read" ON public.card_comments FOR SELECT USING (true);


ALTER TABLE public.card_copies ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.card_mints ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.card_prompt_runs ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.card_prompt_templates ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.card_pulls ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.card_reactions ENABLE ROW LEVEL SECURITY;


CREATE POLICY "card_reactions no direct writes" ON public.card_reactions TO anon, authenticated USING (false) WITH CHECK (false);


CREATE POLICY "card_reactions public read" ON public.card_reactions FOR SELECT USING (true);


ALTER TABLE public.claimed_guests ENABLE ROW LEVEL SECURITY;


CREATE POLICY "collection trophies public read" ON public.collection_trophies FOR SELECT USING (true);


ALTER TABLE public.collection_trophies ENABLE ROW LEVEL SECURITY;


CREATE POLICY "draft public read" ON public.draft_selections FOR SELECT USING (true);


ALTER TABLE public.draft_selections ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.dust_ledger ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.event_archive_snapshots ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.event_participants ENABLE ROW LEVEL SECURITY;


CREATE POLICY "event_participants public read" ON public.event_participants FOR SELECT USING (true);


ALTER TABLE public.event_secrets ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;


CREATE POLICY "events public read" ON public.events FOR SELECT USING (true);


ALTER TABLE public.market_listings ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.member_codes ENABLE ROW LEVEL SECURITY;


CREATE POLICY "member_codes no direct access" ON public.member_codes FOR SELECT USING (false);


ALTER TABLE public.pack_opens ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.participants ENABLE ROW LEVEL SECURITY;


CREATE POLICY "participants public read" ON public.participants FOR SELECT USING (true);


ALTER TABLE public.penalties ENABLE ROW LEVEL SECURITY;


CREATE POLICY "penalties public read" ON public.penalties FOR SELECT USING (true);


ALTER TABLE public.running_order_randomizations ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.runs ENABLE ROW LEVEL SECURITY;


CREATE POLICY "runs public read" ON public.runs FOR SELECT USING (true);


ALTER TABLE public.secret_card_pulls ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.secret_cards ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.secret_collections ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.splits ENABLE ROW LEVEL SECURITY;


CREATE POLICY "splits public read" ON public.splits FOR SELECT USING (true);


ALTER TABLE public.stations ENABLE ROW LEVEL SECURITY;


CREATE POLICY "stations public read" ON public.stations FOR SELECT USING (true);


ALTER TABLE public.streak_milestone_claims ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.trade_offer_items ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.trade_offers ENABLE ROW LEVEL SECURITY;


ALTER TABLE public.trades ENABLE ROW LEVEL SECURITY;


CREATE POLICY "trades public read" ON public.trades FOR SELECT USING (true);


-- Supabase's default privileges hand anon, authenticated and service_role ALL
-- on every new table, sequence and function in public. Clear them so that only
-- the grants below remain, which is the state the old migrations reached by
-- revoking object by object. Functions keep PUBLIC's EXECUTE unless revoked
-- below, as they did before.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated, service_role;

GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;


REVOKE ALL ON FUNCTION public.accept_trade_offer(_offer_id uuid, _recipient_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.accept_trade_offer(_offer_id uuid, _recipient_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.adopt_card_copies(_participant_id uuid, _event_participant_ids uuid[], _editions text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.adopt_card_copies(_participant_id uuid, _event_participant_ids uuid[], _editions text[]) TO service_role;


REVOKE ALL ON FUNCTION public.attach_device_to_player(_participant_id uuid, _guest_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.attach_device_to_player(_participant_id uuid, _guest_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.award_collection_trophy(_participant_id uuid, _collection text, _via text, _event_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.award_collection_trophy(_participant_id uuid, _collection text, _via text, _event_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.backfill_collection_trophies() FROM PUBLIC;
GRANT ALL ON FUNCTION public.backfill_collection_trophies() TO service_role;


REVOKE ALL ON FUNCTION public.bind_account_to_player(_user_id uuid, _participant_id uuid, _guest_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.bind_account_to_player(_user_id uuid, _participant_id uuid, _guest_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.buy_bonus_secret_pull(_participant_id uuid, _event_id uuid, _request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.buy_bonus_secret_pull(_participant_id uuid, _event_id uuid, _request_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.buy_market_listing(_participant_id uuid, _listing_id uuid, _request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.buy_market_listing(_participant_id uuid, _listing_id uuid, _request_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.cancel_market_listing(_participant_id uuid, _listing_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cancel_market_listing(_participant_id uuid, _listing_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.card_edition_rank(_edition text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.card_edition_rank(_edition text) TO service_role;


REVOKE ALL ON FUNCTION public.cast_award_vote(_event_id uuid, _category text, _voter_participant_id uuid, _target_participant_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cast_award_vote(_event_id uuid, _category text, _voter_participant_id uuid, _target_participant_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.claim_guest_packs(_participant_id uuid, _guest_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_guest_packs(_participant_id uuid, _guest_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.claim_guest_secrets(_participant_id uuid, _guest_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_guest_secrets(_participant_id uuid, _guest_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.claim_guest_social(_participant_id uuid, _guest_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_guest_social(_participant_id uuid, _guest_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.claim_guest_streak_milestones(_participant_id uuid, _guest_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_guest_streak_milestones(_participant_id uuid, _guest_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.claim_streak_milestone(_participant_id uuid, _guest_id uuid, _milestone integer, _event_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_streak_milestone(_participant_id uuid, _guest_id uuid, _milestone integer, _event_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.clear_auth_attempts(_kind text, _key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.clear_auth_attempts(_kind text, _key text) TO service_role;


REVOKE ALL ON FUNCTION public.close_award_voting(_event_id uuid, _categories jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.close_award_voting(_event_id uuid, _categories jsonb) TO service_role;


REVOKE ALL ON FUNCTION public.create_manual_run(_event_id uuid, _participant_id uuid, _raw_time_ms integer, _penalty_ms integer, _started_at timestamp with time zone, _finished_at timestamp with time zone, _splits jsonb, _penalties jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_manual_run(_event_id uuid, _participant_id uuid, _raw_time_ms integer, _penalty_ms integer, _started_at timestamp with time zone, _finished_at timestamp with time zone, _splits jsonb, _penalties jsonb) TO service_role;


REVOKE ALL ON FUNCTION public.create_trade_offer(_proposer_id uuid, _recipient_id uuid, _event_id uuid, _give jsonb, _want jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_trade_offer(_proposer_id uuid, _recipient_id uuid, _event_id uuid, _give jsonb, _want jsonb) TO service_role;


REVOKE ALL ON FUNCTION public.dust_balance(_participant_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.dust_balance(_participant_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.dust_enabled() FROM PUBLIC;
GRANT ALL ON FUNCTION public.dust_enabled() TO service_role;


REVOKE ALL ON FUNCTION public.grant_card_copy(_participant_id uuid, _event_participant_id uuid, _edition text, _event_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.grant_card_copy(_participant_id uuid, _event_participant_id uuid, _edition text, _event_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.grant_card_copy_once(_grant_key text, _participant_id uuid, _event_participant_id uuid, _edition text, _event_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.grant_card_copy_once(_grant_key text, _participant_id uuid, _event_participant_id uuid, _edition text, _event_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.grant_secret_card(_participant_id uuid, _secret_card_id uuid, _event_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.grant_secret_card(_participant_id uuid, _secret_card_id uuid, _event_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.grant_secret_card_once(_grant_key text, _participant_id uuid, _secret_card_id uuid, _event_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.grant_secret_card_once(_grant_key text, _participant_id uuid, _secret_card_id uuid, _event_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.list_card_for_dust(_participant_id uuid, _kind text, _card_copy_id uuid, _secret_pull_id uuid, _price integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_card_for_dust(_participant_id uuid, _kind text, _card_copy_id uuid, _secret_pull_id uuid, _price integer) TO service_role;


REVOKE ALL ON FUNCTION public.merge_guest_into_collector(_participant_id uuid, _guest_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.merge_guest_into_collector(_participant_id uuid, _guest_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.merge_guest_into_guest(_into_guest uuid, _from_guest uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.merge_guest_into_guest(_into_guest uuid, _from_guest uuid) TO service_role;


REVOKE ALL ON FUNCTION public.merge_guest_packs(_into_guest uuid, _from_guest uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.merge_guest_packs(_into_guest uuid, _from_guest uuid) TO service_role;


REVOKE ALL ON FUNCTION public.merge_guest_pulls(_into_guest uuid, _from_guest uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.merge_guest_pulls(_into_guest uuid, _from_guest uuid) TO service_role;


REVOKE ALL ON FUNCTION public.merge_guest_streak_milestones(_into_guest uuid, _from_guest uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.merge_guest_streak_milestones(_into_guest uuid, _from_guest uuid) TO service_role;


REVOKE ALL ON FUNCTION public.merge_guests_into_collector(_participant_id uuid, _guest_ids uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.merge_guests_into_collector(_participant_id uuid, _guest_ids uuid[]) TO service_role;


REVOKE ALL ON FUNCTION public.mill_card_copy(_participant_id uuid, _card_copy_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mill_card_copy(_participant_id uuid, _card_copy_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.mill_value(_edition text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mill_value(_edition text) TO service_role;


REVOKE ALL ON FUNCTION public.note_auth_attempt(_kind text, _key text, _window_seconds integer, _max integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.note_auth_attempt(_kind text, _key text, _window_seconds integer, _max integer) TO service_role;


REVOKE ALL ON FUNCTION public.open_pack(_participant_id uuid, _guest_id uuid, _event_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.open_pack(_participant_id uuid, _guest_id uuid, _event_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.pack_status(_participant_id uuid, _guest_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pack_status(_participant_id uuid, _guest_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.promote_best_secret_copy(_participant_id uuid, _guest_id uuid, _secret_card_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.promote_best_secret_copy(_participant_id uuid, _guest_id uuid, _secret_card_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.pull_bonus_secret_card(_participant_id uuid, _guest_id uuid, _event_id uuid, _floor_tier text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pull_bonus_secret_card(_participant_id uuid, _guest_id uuid, _event_id uuid, _floor_tier text) TO service_role;


REVOKE ALL ON FUNCTION public.record_card_pulls(_participant_id uuid, _event_participant_ids uuid[], _editions text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_card_pulls(_participant_id uuid, _event_participant_ids uuid[], _editions text[]) TO service_role;


REVOKE ALL ON FUNCTION public.record_draft_selection(_event_id uuid, _participant_id uuid, _draft_position integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_draft_selection(_event_id uuid, _participant_id uuid, _draft_position integer) TO service_role;


REVOKE ALL ON FUNCTION public.record_pack_open(_participant_id uuid, _event_id uuid, _card_count integer, _guest_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_pack_open(_participant_id uuid, _event_id uuid, _card_count integer, _guest_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.reopen_award_voting(_event_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reopen_award_voting(_event_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.reopen_trade_offer(_offer_id uuid, _actor_id uuid, _within_seconds integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reopen_trade_offer(_offer_id uuid, _actor_id uuid, _within_seconds integer) TO service_role;


REVOKE ALL ON FUNCTION public.reroll_copy_edition(_participant_id uuid, _card_copy_id uuid, _request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reroll_copy_edition(_participant_id uuid, _card_copy_id uuid, _request_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.resync_card_pull(_participant_id uuid, _event_participant_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.resync_card_pull(_participant_id uuid, _event_participant_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.resync_secret_ownership(_participant_id uuid, _secret_card_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.resync_secret_ownership(_participant_id uuid, _secret_card_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.roll_card_edition(_participant_id uuid, _event_participant_id uuid, _day date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.roll_card_edition(_participant_id uuid, _event_participant_id uuid, _day date) TO service_role;


REVOKE ALL ON FUNCTION public.roll_secret_tier() FROM PUBLIC;
GRANT ALL ON FUNCTION public.roll_secret_tier() TO service_role;


REVOKE ALL ON FUNCTION public.roll_secret_tier_at_least(_floor text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.roll_secret_tier_at_least(_floor text) TO service_role;


REVOKE ALL ON FUNCTION public.secret_sell_value(_tier text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.secret_sell_value(_tier text) TO service_role;


REVOKE ALL ON FUNCTION public.secret_tier_rank(_tier text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.secret_tier_rank(_tier text) TO service_role;


REVOKE ALL ON FUNCTION public.sell_secret_card(_participant_id uuid, _secret_pull_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.sell_secret_card(_participant_id uuid, _secret_pull_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.streak_runs(_participant_id uuid, _guest_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.streak_runs(_participant_id uuid, _guest_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.swap_station_order(_event_id uuid, _a uuid, _b uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.swap_station_order(_event_id uuid, _a uuid, _b uuid) TO service_role;


REVOKE ALL ON FUNCTION public.trade_has_both_sides(_offer_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.trade_has_both_sides(_offer_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.trade_item_is_spare(_giver_id uuid, _kind text, _card_copy_id uuid, _secret_pull_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.trade_item_is_spare(_giver_id uuid, _kind text, _card_copy_id uuid, _secret_pull_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.trade_leaves_a_copy(_offer_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.trade_leaves_a_copy(_offer_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.trade_summary(_offer_id uuid, _giver_side text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.trade_summary(_offer_id uuid, _giver_side text) TO service_role;


REVOKE ALL ON FUNCTION public.undo_last_draft_selection(_event_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.undo_last_draft_selection(_event_id uuid) TO service_role;


REVOKE ALL ON FUNCTION public.update_run_result(_run_id uuid, _event_id uuid, _raw_time_ms integer, _penalty_ms integer, _splits jsonb, _penalties jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_run_result(_run_id uuid, _event_id uuid, _raw_time_ms integer, _penalty_ms integer, _splits jsonb, _penalties jsonb) TO service_role;


GRANT ALL ON TABLE public.account_identities TO service_role;


GRANT ALL ON TABLE public.admin_accounts TO service_role;


GRANT ALL ON TABLE public.admin_grants TO service_role;


GRANT ALL ON TABLE public.audit_logs TO service_role;


GRANT ALL ON TABLE public.award_votes TO service_role;


GRANT SELECT ON TABLE public.awards TO anon;
GRANT SELECT ON TABLE public.awards TO authenticated;
GRANT ALL ON TABLE public.awards TO service_role;


GRANT ALL ON TABLE public.card_adoptions TO service_role;


GRANT ALL ON TABLE public.card_comments TO service_role;


GRANT SELECT(id) ON TABLE public.card_comments TO anon;
GRANT SELECT(id) ON TABLE public.card_comments TO authenticated;


GRANT SELECT(event_participant_id) ON TABLE public.card_comments TO anon;
GRANT SELECT(event_participant_id) ON TABLE public.card_comments TO authenticated;


GRANT SELECT(participant_id) ON TABLE public.card_comments TO anon;
GRANT SELECT(participant_id) ON TABLE public.card_comments TO authenticated;


GRANT SELECT(body) ON TABLE public.card_comments TO anon;
GRANT SELECT(body) ON TABLE public.card_comments TO authenticated;


GRANT SELECT(created_at) ON TABLE public.card_comments TO anon;
GRANT SELECT(created_at) ON TABLE public.card_comments TO authenticated;


GRANT SELECT(guest_name) ON TABLE public.card_comments TO anon;
GRANT SELECT(guest_name) ON TABLE public.card_comments TO authenticated;


GRANT ALL ON TABLE public.card_copies TO service_role;


GRANT ALL ON TABLE public.card_mints TO service_role;


GRANT ALL ON TABLE public.card_prompt_runs TO service_role;


GRANT ALL ON TABLE public.card_prompt_templates TO service_role;


GRANT ALL ON TABLE public.card_pulls TO service_role;


GRANT ALL ON TABLE public.card_reactions TO service_role;


GRANT SELECT(id) ON TABLE public.card_reactions TO anon;
GRANT SELECT(id) ON TABLE public.card_reactions TO authenticated;


GRANT SELECT(event_participant_id) ON TABLE public.card_reactions TO anon;
GRANT SELECT(event_participant_id) ON TABLE public.card_reactions TO authenticated;


GRANT SELECT(participant_id) ON TABLE public.card_reactions TO anon;
GRANT SELECT(participant_id) ON TABLE public.card_reactions TO authenticated;


GRANT SELECT(emoji) ON TABLE public.card_reactions TO anon;
GRANT SELECT(emoji) ON TABLE public.card_reactions TO authenticated;


GRANT SELECT(created_at) ON TABLE public.card_reactions TO anon;
GRANT SELECT(created_at) ON TABLE public.card_reactions TO authenticated;


GRANT SELECT(guest_name) ON TABLE public.card_reactions TO anon;
GRANT SELECT(guest_name) ON TABLE public.card_reactions TO authenticated;


GRANT ALL ON TABLE public.claimed_guests TO service_role;


GRANT SELECT ON TABLE public.collection_trophies TO anon;
GRANT SELECT ON TABLE public.collection_trophies TO authenticated;
GRANT ALL ON TABLE public.collection_trophies TO service_role;


GRANT ALL ON TABLE public.draft_selections TO service_role;


GRANT SELECT(id) ON TABLE public.draft_selections TO anon;
GRANT SELECT(id) ON TABLE public.draft_selections TO authenticated;


GRANT SELECT(event_id) ON TABLE public.draft_selections TO anon;
GRANT SELECT(event_id) ON TABLE public.draft_selections TO authenticated;


GRANT SELECT(participant_id) ON TABLE public.draft_selections TO anon;
GRANT SELECT(participant_id) ON TABLE public.draft_selections TO authenticated;


GRANT SELECT(selection_order) ON TABLE public.draft_selections TO anon;
GRANT SELECT(selection_order) ON TABLE public.draft_selections TO authenticated;


GRANT SELECT(draft_position) ON TABLE public.draft_selections TO anon;
GRANT SELECT(draft_position) ON TABLE public.draft_selections TO authenticated;


GRANT SELECT(selected_at) ON TABLE public.draft_selections TO anon;
GRANT SELECT(selected_at) ON TABLE public.draft_selections TO authenticated;


GRANT ALL ON TABLE public.dust_ledger TO service_role;


GRANT SELECT ON TABLE public.event_archive_snapshots TO anon;
GRANT SELECT ON TABLE public.event_archive_snapshots TO authenticated;
GRANT ALL ON TABLE public.event_archive_snapshots TO service_role;


GRANT SELECT ON TABLE public.event_participants TO anon;
GRANT SELECT ON TABLE public.event_participants TO authenticated;
GRANT ALL ON TABLE public.event_participants TO service_role;


GRANT SELECT(card_path) ON TABLE public.event_participants TO anon;


GRANT SELECT(card_back_path) ON TABLE public.event_participants TO anon;
GRANT SELECT(card_back_path) ON TABLE public.event_participants TO authenticated;


GRANT SELECT(card_rarity) ON TABLE public.event_participants TO anon;
GRANT SELECT(card_rarity) ON TABLE public.event_participants TO authenticated;


GRANT SELECT(photo_path_thumb) ON TABLE public.event_participants TO anon;
GRANT SELECT(photo_path_thumb) ON TABLE public.event_participants TO authenticated;


GRANT SELECT(photo_path_medium) ON TABLE public.event_participants TO anon;
GRANT SELECT(photo_path_medium) ON TABLE public.event_participants TO authenticated;


GRANT SELECT(card_path_thumb) ON TABLE public.event_participants TO anon;
GRANT SELECT(card_path_thumb) ON TABLE public.event_participants TO authenticated;


GRANT SELECT(card_path_medium) ON TABLE public.event_participants TO anon;
GRANT SELECT(card_path_medium) ON TABLE public.event_participants TO authenticated;


GRANT SELECT(card_back_path_thumb) ON TABLE public.event_participants TO anon;
GRANT SELECT(card_back_path_thumb) ON TABLE public.event_participants TO authenticated;


GRANT SELECT(card_back_path_medium) ON TABLE public.event_participants TO anon;
GRANT SELECT(card_back_path_medium) ON TABLE public.event_participants TO authenticated;


GRANT SELECT(on_clock_since) ON TABLE public.event_participants TO anon;
GRANT SELECT(on_clock_since) ON TABLE public.event_participants TO authenticated;


GRANT ALL ON TABLE public.event_secrets TO service_role;


GRANT ALL ON TABLE public.events TO service_role;
GRANT SELECT ON TABLE public.events TO anon;
GRANT SELECT ON TABLE public.events TO authenticated;


GRANT SELECT(awards_locked) ON TABLE public.events TO anon;
GRANT SELECT(awards_locked) ON TABLE public.events TO authenticated;


GRANT SELECT(card_back_path_thumb) ON TABLE public.events TO anon;
GRANT SELECT(card_back_path_thumb) ON TABLE public.events TO authenticated;


GRANT SELECT(card_back_path_medium) ON TABLE public.events TO anon;
GRANT SELECT(card_back_path_medium) ON TABLE public.events TO authenticated;


GRANT SELECT(dust_enabled) ON TABLE public.events TO anon;
GRANT SELECT(dust_enabled) ON TABLE public.events TO authenticated;


GRANT SELECT(nav_hidden) ON TABLE public.events TO anon;
GRANT SELECT(nav_hidden) ON TABLE public.events TO authenticated;


GRANT SELECT ON TABLE public.events_public TO anon;
GRANT SELECT ON TABLE public.events_public TO authenticated;


GRANT ALL ON TABLE public.market_listings TO service_role;


GRANT ALL ON TABLE public.member_codes TO service_role;


GRANT ALL ON TABLE public.pack_opens TO service_role;


GRANT SELECT ON TABLE public.participants TO anon;
GRANT SELECT ON TABLE public.participants TO authenticated;
GRANT ALL ON TABLE public.participants TO service_role;


GRANT ALL ON TABLE public.penalties TO service_role;


GRANT SELECT(id) ON TABLE public.penalties TO anon;
GRANT SELECT(id) ON TABLE public.penalties TO authenticated;


GRANT SELECT(run_id) ON TABLE public.penalties TO anon;
GRANT SELECT(run_id) ON TABLE public.penalties TO authenticated;


GRANT SELECT(station_id) ON TABLE public.penalties TO anon;
GRANT SELECT(station_id) ON TABLE public.penalties TO authenticated;


GRANT SELECT(penalty_ms) ON TABLE public.penalties TO anon;
GRANT SELECT(penalty_ms) ON TABLE public.penalties TO authenticated;


GRANT SELECT(reason) ON TABLE public.penalties TO anon;
GRANT SELECT(reason) ON TABLE public.penalties TO authenticated;


GRANT SELECT(created_at) ON TABLE public.penalties TO anon;
GRANT SELECT(created_at) ON TABLE public.penalties TO authenticated;


GRANT ALL ON TABLE public.running_order_randomizations TO service_role;


GRANT ALL ON TABLE public.runs TO service_role;


GRANT SELECT(id) ON TABLE public.runs TO anon;
GRANT SELECT(id) ON TABLE public.runs TO authenticated;


GRANT SELECT(event_id) ON TABLE public.runs TO anon;
GRANT SELECT(event_id) ON TABLE public.runs TO authenticated;


GRANT SELECT(participant_id) ON TABLE public.runs TO anon;
GRANT SELECT(participant_id) ON TABLE public.runs TO authenticated;


GRANT SELECT(attempt_number) ON TABLE public.runs TO anon;
GRANT SELECT(attempt_number) ON TABLE public.runs TO authenticated;


GRANT SELECT(started_at) ON TABLE public.runs TO anon;
GRANT SELECT(started_at) ON TABLE public.runs TO authenticated;


GRANT SELECT(finished_at) ON TABLE public.runs TO anon;
GRANT SELECT(finished_at) ON TABLE public.runs TO authenticated;


GRANT SELECT(raw_time_ms) ON TABLE public.runs TO anon;
GRANT SELECT(raw_time_ms) ON TABLE public.runs TO authenticated;


GRANT SELECT(paused_duration_ms) ON TABLE public.runs TO anon;
GRANT SELECT(paused_duration_ms) ON TABLE public.runs TO authenticated;


GRANT SELECT(penalty_ms) ON TABLE public.runs TO anon;
GRANT SELECT(penalty_ms) ON TABLE public.runs TO authenticated;


GRANT SELECT(official_time_ms) ON TABLE public.runs TO anon;
GRANT SELECT(official_time_ms) ON TABLE public.runs TO authenticated;


GRANT SELECT(status) ON TABLE public.runs TO anon;
GRANT SELECT(status) ON TABLE public.runs TO authenticated;


GRANT SELECT(is_official) ON TABLE public.runs TO anon;
GRANT SELECT(is_official) ON TABLE public.runs TO authenticated;


GRANT SELECT(created_at) ON TABLE public.runs TO anon;
GRANT SELECT(created_at) ON TABLE public.runs TO authenticated;


GRANT SELECT(updated_at) ON TABLE public.runs TO anon;
GRANT SELECT(updated_at) ON TABLE public.runs TO authenticated;


GRANT ALL ON TABLE public.secret_card_pulls TO service_role;


GRANT ALL ON TABLE public.secret_cards TO service_role;


GRANT ALL ON TABLE public.secret_collections TO service_role;


GRANT SELECT ON TABLE public.splits TO anon;
GRANT SELECT ON TABLE public.splits TO authenticated;
GRANT ALL ON TABLE public.splits TO service_role;


GRANT SELECT ON TABLE public.stations TO anon;
GRANT SELECT ON TABLE public.stations TO authenticated;
GRANT ALL ON TABLE public.stations TO service_role;


GRANT ALL ON TABLE public.streak_milestone_claims TO service_role;


GRANT ALL ON TABLE public.trade_offer_items TO service_role;


GRANT ALL ON TABLE public.trade_offers TO service_role;


GRANT SELECT ON TABLE public.trades TO anon;
GRANT SELECT ON TABLE public.trades TO authenticated;
GRANT ALL ON TABLE public.trades TO service_role;


-- Seed rows

INSERT INTO public.card_prompt_templates (id, slug, name, master_prompt, active, sort_order, created_at, updated_at) VALUES ('54b65cb7-f5be-417e-9d7e-69501ae2093e', 'draft_combine_player', 'Draft Combine Player', 'Create a premium vertical Draft Combine player trading card. Build the composition around this specific athlete: invent subject-specific action, scenery, equipment, background jokes, and visual storytelling from the information supplied below rather than forcing every athlete into one shared layout. Preserve a polished collectible sports-card finish with confident typography and clear information hierarchy. Include 4–6 personalized, humorous stats or callouts inspired only by the supplied facts; playful invention is welcome, but do not invent official performance results. Make the athlete recognizable from the attached reference photograph.', true, 0, '2026-12-10 12:41:48.31197+00', '2026-12-10 12:41:48.31197+00');
INSERT INTO public.card_prompt_templates (id, slug, name, master_prompt, active, sort_order, created_at, updated_at) VALUES ('30f72cd8-bdd7-4455-8b5d-577e1a0bbefe', 'cornhole_player', 'Cornhole Player', 'Create a premium vertical cornhole player trading card starring this specific person. Design an original subject-led composition with individualized scenery, pose, bags, boards, props, jokes, and background details—never a rigid shared template. Use the supplied event data as creative fuel and show 4–6 personalized humorous stats or callouts, while never fabricating official results. Keep the finish unmistakably collectible, energetic, and print-ready, and make the player recognizable from the attached reference photograph.', true, 1, '2026-12-10 12:41:48.31197+00', '2026-12-10 12:41:48.31197+00');
INSERT INTO public.card_prompt_templates (id, slug, name, master_prompt, active, sort_order, created_at, updated_at) VALUES ('3a8270fb-b209-4636-9ac0-1f3aec82d363', 'secret_pet', 'Secret Pet', 'Create a delightfully rare vertical Secret Pet collectible card. Let this particular pet''s personality determine the composition, scenery, pose, toys, treats, props, sight gags, and small background jokes rather than using a rigid shared layout. Give it premium secret-card drama and include 4–6 personalized humorous stats or callouts grounded in the supplied description. Make the subject recognizable from any attached reference photograph.', true, 2, '2026-12-10 12:41:48.31197+00', '2026-12-10 12:41:48.31197+00');
INSERT INTO public.card_prompt_templates (id, slug, name, master_prompt, active, sort_order, created_at, updated_at) VALUES ('f587bfe8-f80a-46cc-9c9a-94a5ab76f330', 'legacy_pet', 'Legacy Pet', 'Create a warm, celebratory vertical Legacy Pet collectible card. Treat the specific animal with affection and dignity while allowing personality-driven scenery, meaningful props, gentle jokes, and a unique composition instead of a rigid shared layout. Include 4–6 personalized humorous or heartfelt stats/callouts based on the supplied memories. Use any attached photograph to preserve the pet''s recognizable appearance, and finish it like a treasured premium keepsake card.', true, 3, '2026-12-10 12:41:48.31197+00', '2026-12-10 12:41:48.31197+00');
INSERT INTO public.card_prompt_templates (id, slug, name, master_prompt, active, sort_order, created_at, updated_at) VALUES ('5258b62a-b8ad-41f8-9430-985a4d25ddb7', 'wag_secret_rare', 'WAG Secret Rare', 'Create a glamorous, funny vertical WAG Secret Rare collectible card for this specific subject. Build a bespoke composition around their personality and association, with individualized scenery, fashion, props, inside jokes, and background Easter eggs—not a rigid shared layout. Add 4–6 personalized humorous stats or callouts based on the supplied information. Aim for extravagant secret-rare polish and make the subject recognizable from any attached reference photograph.', true, 4, '2026-12-10 12:41:48.31197+00', '2026-12-10 12:41:48.31197+00');
INSERT INTO public.card_prompt_templates (id, slug, name, master_prompt, active, sort_order, created_at, updated_at) VALUES ('a8d669fb-6699-4f90-8206-265a44947e3c', 'custom_secret', 'Custom Secret', 'Create a one-of-one vertical Custom Secret collectible card for this particular subject. Allow the supplied story to dictate a unique composition, scenery, pose, props, jokes, and Easter eggs rather than imposing a rigid shared layout. Include 4–6 personalized humorous stats or callouts grounded in the supplied details. Deliver premium collectible-card typography, hierarchy, and finish, using any attached reference photograph to keep the subject recognizable.', true, 5, '2026-12-10 12:41:48.31197+00', '2026-12-10 12:41:48.31197+00');


INSERT INTO public.secret_collections (id, label, sort_order, active, created_at, updated_at, accent) VALUES ('cornhole', 'Cornhole Collection', 10, true, '2026-12-10 12:41:48.686701+00', '2026-12-10 12:41:48.686701+00', NULL);
INSERT INTO public.secret_collections (id, label, sort_order, active, created_at, updated_at, accent) VALUES ('wags', 'WAGs', 20, true, '2026-12-10 12:41:48.686701+00', '2026-12-10 12:41:48.686701+00', NULL);
INSERT INTO public.secret_collections (id, label, sort_order, active, created_at, updated_at, accent) VALUES ('pets', 'Pets', 30, true, '2026-12-10 12:41:48.686701+00', '2026-12-10 12:41:48.686701+00', NULL);
INSERT INTO public.secret_collections (id, label, sort_order, active, created_at, updated_at, accent) VALUES ('legacyPets', 'Legacy Pets', 40, true, '2026-12-10 12:41:48.686701+00', '2026-12-10 12:41:48.686701+00', NULL);


-- Realtime: the tables the app subscribes to

ALTER PUBLICATION supabase_realtime ADD TABLE public.awards;
ALTER PUBLICATION supabase_realtime ADD TABLE public.card_comments;
ALTER PUBLICATION supabase_realtime ADD TABLE public.card_reactions;
ALTER PUBLICATION supabase_realtime ADD TABLE public.collection_trophies;
ALTER PUBLICATION supabase_realtime ADD TABLE public.draft_selections;
ALTER PUBLICATION supabase_realtime ADD TABLE public.event_participants;
ALTER PUBLICATION supabase_realtime ADD TABLE public.events;
ALTER PUBLICATION supabase_realtime ADD TABLE public.penalties;
ALTER PUBLICATION supabase_realtime ADD TABLE public.runs;
ALTER PUBLICATION supabase_realtime ADD TABLE public.splits;
ALTER PUBLICATION supabase_realtime ADD TABLE public.stations;
ALTER PUBLICATION supabase_realtime ADD TABLE public.trades;


-- Storage: participant photos are only touched by the server

DROP POLICY IF EXISTS "participant photos service delete" ON storage.objects;
DROP POLICY IF EXISTS "participant photos service read" ON storage.objects;
DROP POLICY IF EXISTS "participant photos service update" ON storage.objects;
DROP POLICY IF EXISTS "participant photos service write" ON storage.objects;

CREATE POLICY "participant photos service delete" ON storage.objects FOR DELETE TO service_role USING ((bucket_id = 'participant-photos'::text));
CREATE POLICY "participant photos service read" ON storage.objects FOR SELECT TO service_role USING ((bucket_id = 'participant-photos'::text));
CREATE POLICY "participant photos service update" ON storage.objects FOR UPDATE TO service_role USING ((bucket_id = 'participant-photos'::text)) WITH CHECK ((bucket_id = 'participant-photos'::text));
CREATE POLICY "participant photos service write" ON storage.objects FOR INSERT TO service_role WITH CHECK ((bucket_id = 'participant-photos'::text));

RESET check_function_bodies;
