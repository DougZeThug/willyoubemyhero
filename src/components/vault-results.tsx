import type { Ref } from "react";

/**
 * What a search of the binder came to, and the way to look at the cards themselves.
 *
 * Two numbers and neither of them a secret: what this collector holds, and who on the public
 * roster they do not. That there may be more with that name is not said, here or anywhere.
 */
export function VaultResults({
  mine,
  missing,
  onShow,
  showRef,
}: {
  mine: number;
  missing: number;
  /** Stands the ones they hold up, one after the other. */
  onShow: () => void;
  showRef?: Ref<HTMLButtonElement>;
}) {
  const says = [mine > 0 && `${mine} yours`, missing > 0 && `${missing} missing`].filter(Boolean);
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
