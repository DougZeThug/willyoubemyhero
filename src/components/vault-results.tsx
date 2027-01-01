import type { Ref } from "react";

/** The set a print is from. Counted by its id: two shelves may carry one name. */
export type FromSet = { id: string; name: string };

/** Where theirs are: one set by its name, several by how many, and nothing said of the roster. */
function whereFrom(sets: readonly (FromSet | null)[]): string {
  const named = new Map(sets.map((set) => [set?.id, set?.name]));
  if (named.size === 0 || named.has(undefined)) return "";
  return named.size === 1 ? ` in ${[...named.values()][0]}` : ` in ${named.size} sets`;
}

/**
 * What a search of the binder came to, and the way to look at the cards themselves.
 *
 * Nothing in it is a secret: what this collector holds, and who on the public roster they do not.
 * That there may be more with that name is not said, here or anywhere. Each half says which
 * cards it is about: "2 yours · 1 missing" read as a third print of the two, where it was the
 * same person's roster card.
 */
export function VaultResults({
  mine,
  copies,
  sets,
  missing,
  onShow,
  showRef,
}: {
  /** Prints of theirs that answer, each of them once however many they have of it. */
  mine: number;
  /** And the copies of those, said only where that is another number. */
  copies: number;
  /** The set each of theirs is from, and null for a roster card or a set with no name yet. */
  sets: readonly (FromSet | null)[];
  /** Roster cards, which are the only ones anybody can be told they have not got. */
  missing: number;
  /** Stands the ones they hold up, one after the other. */
  onShow: () => void;
  showRef?: Ref<HTMLButtonElement>;
}) {
  const where = whereFrom(sets);
  const held =
    copies > mine
      ? `${mine} ${mine === 1 ? "print" : "prints"}${where} · ${copies} copies`
      : `${mine} yours${where}`;
  const toFind = `${missing} roster ${missing === 1 ? "card" : "cards"} to find`;
  const says = [mine > 0 && held, missing > 0 && toFind].filter(Boolean);
  return (
    <div className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-x-4">
      {/* Here from the first letter on, empty or not: a status is only read out when it was
          there before it had something to say. */}
      <p role="status" className="text-balance text-muted-foreground">
        {says.join(" · ")}
      </p>
      {mine > 0 && (
        <button ref={showRef} type="button" className="nf-textlink" onClick={onShow}>
          {mine === 1 ? "Show this card" : `Show these ${mine} cards`}
        </button>
      )}
    </div>
  );
}
