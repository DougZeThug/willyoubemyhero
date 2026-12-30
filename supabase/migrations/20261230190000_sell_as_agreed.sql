-- A sale to the house goes through on the terms somebody agreed to, or not at all.
-- Safe to run more than once. It adds one function and changes nothing that is there: no table, no
-- card, no price and none of the functions that sell today. The app works with and without it.
--
-- Until now the phone said "You'll keep your Rare" and then sent nothing but the id of the copy to
-- sell. With the Rare gone from another phone in between, the sale still went through, and left
-- somebody without the card they had been told they would keep. A phone can look again before it
-- asks, and does, but only here is there a moment in which nothing else can move.

-- _finish and _pays are the copy that goes and what it was said to bring. _keeps is every copy of
-- the card that was said to stay, in any order: its finish, with ':offer' or ':market' behind it
-- where it was said to be promised. An empty one is somebody who was told that it is their last.
CREATE OR REPLACE FUNCTION public.sell_copy_as_agreed(
  _participant_id uuid,
  _kind           text,
  _copy_id        uuid,
  _finish         text,
  _pays           integer,
  _keeps          text[]
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET "TimeZone" TO 'America/New_York'
    AS $$
DECLARE
  _is_finish  text;
  _would_pay  integer;
  _would_keep text[];
BEGIN
  IF _participant_id IS NULL OR _copy_id IS NULL OR _kind IS NULL
     OR _kind NOT IN ('roster', 'secret') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  -- As in both sales: a refused call touches no rows.
  IF NOT public.dust_enabled() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'disabled');
  END IF;

  -- The lock that every sale, trade, re-roll, market buy and pack takes, held until this
  -- transaction ends. The sale below takes it again, which costs nothing: what is compared here is
  -- what is still true there.
  PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;

  WITH mine AS (
    -- A finish nobody knows is shown as the plainest one, so it is compared as that too.
    SELECT c.id, c.event_participant_id AS card,
           CASE WHEN public.card_edition_rank(c.edition) < 99 THEN c.edition ELSE 'standard' END AS finish,
           CASE WHEN c.edition_asserted_by = 'server' THEN public.mill_value(c.edition) ELSE 5 END AS pays
      FROM public.card_copies c
     WHERE _kind = 'roster' AND c.participant_id = _participant_id
    UNION ALL
    SELECT p.id, p.secret_card_id,
           CASE WHEN public.secret_tier_rank(p.tier) < 99 THEN p.tier ELSE 'common' END,
           public.secret_sell_value(p.tier)
      FROM public.secret_card_pulls p
     WHERE _kind = 'secret' AND p.participant_id = _participant_id
  )
  SELECT going.finish, going.pays, ARRAY(
           -- Promised exactly where the phone is told that it is (committedCopies in
           -- trades.functions.ts): in an offer they are a side of, or in a listing of their own.
           -- Of a copy that is both, up for sale is what is said.
           SELECT stays.finish || CASE
                    WHEN EXISTS (SELECT 1 FROM public.market_listings l
                                  WHERE stays.id IN (l.card_copy_id, l.secret_pull_id)
                                    AND l.status = 'active' AND l.seller_id = _participant_id)
                    THEN ':market'
                    WHEN EXISTS (SELECT 1 FROM public.trade_offer_items i
                                   JOIN public.trade_offers o ON o.id = i.offer_id
                                  WHERE stays.id IN (i.card_copy_id, i.secret_pull_id)
                                    AND o.status = 'pending'
                                    AND _participant_id IN (o.proposer_id, o.recipient_id))
                    THEN ':offer'
                    ELSE ''
                  END
             FROM mine stays
            WHERE stays.card = going.card AND stays.id <> going.id)
    INTO _is_finish, _would_pay, _would_keep
    FROM mine going
   WHERE going.id = _copy_id;

  -- A copy that is not theirs any more has no terms, and the sale has its own word for that.
  -- Both lists are sorted here, so neither the phone nor the scan has a say in the order.
  IF FOUND AND (
       _is_finish IS DISTINCT FROM _finish
    OR _would_pay IS DISTINCT FROM _pays
    OR ARRAY(SELECT k FROM unnest(_would_keep) AS k ORDER BY k)
         IS DISTINCT FROM ARRAY(SELECT k FROM unnest(_keeps) AS k ORDER BY k)
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'changed');
  END IF;

  -- Everything else about it stays theirs: the spare rule, a copy that is promised, the ledger.
  IF _kind = 'roster' THEN
    RETURN public.mill_card_copy(_participant_id, _copy_id);
  END IF;
  RETURN public.sell_secret_card(_participant_id, _copy_id);
END;
$$;

-- Like every function that takes a participant's id: the server says who is asking, never the phone.
REVOKE ALL ON FUNCTION public.sell_copy_as_agreed(uuid, text, uuid, text, integer, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sell_copy_as_agreed(uuid, text, uuid, text, integer, text[]) TO service_role;

-- PostgREST answers from a cached copy of the schema, and would not find the new function.
NOTIFY pgrst, 'reload schema';
