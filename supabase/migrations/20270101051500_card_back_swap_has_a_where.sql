-- The swap of the waiting card back, allowed through the API. Safe to run more than once.
-- It adds a WHERE to the last UPDATE and changes nothing else.
--
-- Everything the app calls comes in through the API, and there Supabase loads `safeupdate`, which
-- refuses an UPDATE or DELETE without a WHERE, inside a function too. So on January 1, 2027, the swap
-- was refused at every look, and the old back stayed. Neither the SQL editor nor the tests load it,
-- which is why it worked there. `tests/db/migrations.test.ts` now looks for such statements.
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
     SET back_event_id = NULL, back_path = NULL, back_path_thumb = NULL, back_path_medium = NULL
   WHERE back_path IS NOT NULL;

  RETURN COALESCE(_replaced, '{}'::text[]);
END;
$$;

REVOKE ALL ON FUNCTION public.take_launch_card_back() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.take_launch_card_back() TO service_role;
