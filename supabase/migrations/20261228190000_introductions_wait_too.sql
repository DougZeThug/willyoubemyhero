-- An introduction for a card that is already out can wait for the launch as well.
-- Safe to run more than once. It hides nothing that plays today.
--
-- A film has never had a row: it is there when its file lies beside the card's art, and the app that
-- is published plays it from the moment it does. So a film that waits lies at another address, which
-- that app does not know, and this is the list of them with the time each one starts to play.

CREATE TABLE IF NOT EXISTS public.launch_films (
  -- The card's art, which is what a film belongs to: new art has another path, and no film.
  art_path     text PRIMARY KEY,
  goes_live_at timestamptz NOT NULL
);

COMMENT ON TABLE public.launch_films IS 'Introductions added while a launch was planned, for cards that were already out. One plays once its time has come. Server-only, because it says that something is coming.';

ALTER TABLE public.launch_films ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.launch_films FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.launch_films TO service_role;

-- Has the introduction of this art to wait? Answers true when it does, and has then written it down.
CREATE OR REPLACE FUNCTION public.hold_film(_art_path text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _at timestamptz;
BEGIN
  -- Locked, so that a launch moved in this very second waits for this film and takes it along.
  SELECT goes_live_at INTO _at FROM public.card_launch WHERE goes_live_at > now() FOR SHARE;
  IF _at IS NULL THEN RETURN false; END IF;
  -- A card nobody can have yet hides its film with it.
  IF EXISTS (SELECT 1 FROM public.secret_cards
              WHERE art_path = _art_path AND NOT public.card_is_out(goes_live_at)) THEN
    RETURN false;
  END IF;
  INSERT INTO public.launch_films (art_path, goes_live_at) VALUES (_art_path, _at)
  ON CONFLICT (art_path) DO UPDATE SET goes_live_at = EXCLUDED.goes_live_at
    WHERE launch_films.goes_live_at > now();
  -- One that came with an earlier launch plays from this very address. Held again it would stop, and
  -- the new one would be read early by every phone that still has the link.
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This card got its introduction with an earlier launch. Change it once the next one is out.';
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.hold_film(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hold_film(text) TO service_role;


-- A launch that is moved, or thrown by hand, takes the waiting films along. A trigger rather than a
-- line in the two functions that do it: running an older file again would put those back without it,
-- and the films would come out on a day that is no longer the one.
CREATE OR REPLACE FUNCTION public.move_waiting_films() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  UPDATE public.launch_films SET goes_live_at = NEW.goes_live_at WHERE goes_live_at > now();
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.move_waiting_films() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER move_waiting_films
  AFTER UPDATE OF goes_live_at ON public.card_launch
  FOR EACH ROW WHEN (NEW.goes_live_at IS NOT NULL)
  EXECUTE FUNCTION public.move_waiting_films();
