-- Claiming used to file whatever card ids the phone sent. It now files only cards
-- the server recorded as dealt to this person while they were a guest; anything
-- else waits on a restore list the commissioner reads, so nothing is lost quietly.

CREATE TABLE IF NOT EXISTS public.card_restore_requests (
  participant_id uuid NOT NULL REFERENCES public.participants(id) ON DELETE CASCADE,
  event_participant_id uuid NOT NULL REFERENCES public.event_participants(id) ON DELETE CASCADE,
  requested_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (participant_id, event_participant_id)
);
CREATE INDEX IF NOT EXISTS card_restore_requests_card_idx
  ON public.card_restore_requests (event_participant_id);

COMMENT ON TABLE public.card_restore_requests IS 'Cards a phone said it held that no recorded pack backs. Server-only: a commissioner restores or dismisses each one.';

REVOKE ALL ON public.card_restore_requests FROM anon, authenticated;
GRANT ALL ON public.card_restore_requests TO service_role;
ALTER TABLE public.card_restore_requests ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.adopt_card_copies(_participant_id uuid, _event_participant_ids uuid[], _editions text[] DEFAULT NULL::text[]) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _n  int := 0;
  _ep record;
BEGIN
  IF _participant_id IS NULL OR _event_participant_ids IS NULL THEN RETURN 0; END IF;

  -- The lock serialises with record_card_pulls and mill_card_copy, so the
  -- "no copy held yet" read cannot interleave with a pack landing or a copy leaving.
  PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;

  -- Active roster only.
  WITH wanted AS (
    SELECT DISTINCT ep.id
      FROM unnest(_event_participant_ids) AS t(id)
      JOIN public.event_participants ep ON ep.id = t.id
      JOIN public.events e ON e.id = ep.event_id AND e.active
  ),
  -- A slot dealt to a guest carries no `edition`: nothing was minted for it. A
  -- member's own slot does, and its copy was filed when the pack was opened, so
  -- it can never be filed a second time from here.
  earned AS (
    SELECT w.id FROM wanted w
     WHERE EXISTS (
       SELECT 1
         FROM public.pack_opens p
        CROSS JOIN LATERAL jsonb_array_elements(p.cards) AS s
        WHERE p.participant_id = _participant_id
          AND s->>'kind' = 'roster'
          AND s->>'id' = w.id::text
          AND NOT (s ? 'edition'))
  ),
  -- The rest wait for the commissioner, unless this pair has been through
  -- adoption before or the card is already held.
  waiting AS (
    INSERT INTO public.card_restore_requests (participant_id, event_participant_id)
    SELECT _participant_id, w.id FROM wanted w
     WHERE w.id NOT IN (SELECT id FROM earned)
       AND NOT EXISTS (
         SELECT 1 FROM public.card_adoptions a
          WHERE a.participant_id = _participant_id AND a.event_participant_id = w.id)
       AND NOT EXISTS (
         SELECT 1 FROM public.card_copies c
          WHERE c.participant_id = _participant_id AND c.event_participant_id = w.id)
    ON CONFLICT DO NOTHING
  ),
  -- Noted before filing, and noted even for a card they already hold: the
  -- ledger says "this pair has been through adoption", not "a copy was filed".
  noted AS (
    INSERT INTO public.card_adoptions (participant_id, event_participant_id)
    SELECT _participant_id, id FROM earned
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

CREATE OR REPLACE FUNCTION public.resolve_card_restore(_event_id uuid, _participant_id uuid, _event_participant_id uuid, _restore boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM 1 FROM public.participants WHERE id = _participant_id FOR UPDATE;

  DELETE FROM public.card_restore_requests r
   USING public.event_participants ep
   WHERE r.participant_id = _participant_id
     AND r.event_participant_id = _event_participant_id
     AND ep.id = r.event_participant_id
     AND ep.event_id = _event_id;
  IF NOT FOUND THEN RETURN false; END IF;

  -- Settled either way, so the same phone cannot put it back on the list.
  INSERT INTO public.card_adoptions (participant_id, event_participant_id)
  VALUES (_participant_id, _event_participant_id)
  ON CONFLICT DO NOTHING;

  IF _restore AND NOT EXISTS (
    SELECT 1 FROM public.card_copies c
     WHERE c.participant_id = _participant_id AND c.event_participant_id = _event_participant_id) THEN
    INSERT INTO public.card_copies
      (participant_id, event_participant_id, edition, acquired_on, source, edition_asserted_by)
    VALUES (_participant_id, _event_participant_id, 'standard', NULL, 'grant', 'client');
    PERFORM public.resync_card_pull(_participant_id, _event_participant_id);
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_card_restore(uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_card_restore(uuid, uuid, uuid, boolean) TO service_role;