-- What else a secret card can be found by: the team on the print, or a full name somebody checked.
-- Safe to run more than once. Adds one column and changes nothing that is there.
--
-- Read by the vault's search, and only ever for somebody who holds the card, exactly as the people
-- on it are (20261228000000). No names belong in this file either: the repository is public.

ALTER TABLE public.secret_cards
  ADD COLUMN IF NOT EXISTS aliases text[] NOT NULL DEFAULT '{}';

-- The server refuses more already. This is the backstop under it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.secret_cards'::regclass AND conname = 'secret_cards_aliases_max') THEN
    ALTER TABLE public.secret_cards
      ADD CONSTRAINT secret_cards_aliases_max CHECK (cardinality(aliases) <= 12);
  END IF;
END
$$;

COMMENT ON COLUMN public.secret_cards.aliases IS 'Other names this card can be found by, as an editor approved them: the team printed on it, or a full name that was checked with whoever it is. A short name on a print never proves a surname. Reaches a collector only with a card they hold.';

NOTIFY pgrst, 'reload schema';
