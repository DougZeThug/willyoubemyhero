import type { Ref } from "react";

/**
 * What a search of the binder came to, and the way to look at the cards themselves.
 *
 * Nothing in it is a secret: what this collector holds, and who on the public roster they do not.
 * That there may be more with that name is not said, here or anywhere.
 */
export function VaultResults({
  mine,
  copies,
  missing,
  onShow,
  showRef,
}: {
  /** Prints of theirs that answer, each of them once however many they have of it. */
  mine: number;
  /** And the copies of those, said only where that is another number. */
  copies: number;
  missing: number;
  /** Stands the ones they hold up, one after the other. */
  onShow: () => void;
  showRef?: Ref<HTMLButtonElement>;
}) {
  const held =
    copies > mine
      ? `${mine} ${mine === 1 ? "print" : "prints"} · ${copies} copies`
      : `${mine} yours`;
  const says = [mine > 0 && held, missing > 0 && `${missing} missing`].filter(Boolean);
  return (
    <div className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-x-4">
      {/* Here from the first letter on, empty or not: a status is only read out when it was
          there before it had something to say. */}
      <p role="status" className="text-muted-foreground">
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
