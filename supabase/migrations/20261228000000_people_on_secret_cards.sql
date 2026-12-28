-- Who is on a secret card, and what is printed on it, as somebody wrote it down for this app.
-- Safe to run more than once. Adds two columns and changes nothing that is there.
--
-- Read by the vault's search and by the open card, and only ever for somebody who holds the card:
-- getMySecrets is the one member answer that carries either. No names belong in this file. The
-- repository is public, and which cards exist is not. They are typed in under Admin, or come from
-- the owner's own script.

ALTER TABLE public.secret_cards
  ADD COLUMN IF NOT EXISTS people text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS card_text text;

-- The server refuses both of these already. This is the backstop under it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.secret_cards'::regclass AND conname = 'secret_cards_people_max') THEN
    ALTER TABLE public.secret_cards
      ADD CONSTRAINT secret_cards_people_max CHECK (cardinality(people) <= 12);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.secret_cards'::regclass AND conname = 'secret_cards_card_text_len') THEN
    ALTER TABLE public.secret_cards
      ADD CONSTRAINT secret_cards_card_text_len CHECK (char_length(card_text) <= 2000);
  END IF;
END
$$;

COMMENT ON COLUMN public.secret_cards.people IS 'The names printed on the card, in the order they are printed, as an editor approved them. A short name stays short: nobody guesses a surname. Reaches a collector only with a card they hold.';
COMMENT ON COLUMN public.secret_cards.card_text IS 'What the card says, typed out so it can be read at any size. Reaches a collector only with a card they hold.';

-- PostgREST answers from a cached copy of the schema, and would refuse a write to a new column.
NOTIFY pgrst, 'reload schema';
