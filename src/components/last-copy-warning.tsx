import { useEffect, useRef } from "react";
import { DealWarning } from "@/components/trade-table";

/**
 * What stands over the button that lets a card go: that this is their last copy, or why it cannot
 * go at all.
 *
 * Read out when it turns up over terms that are open already; one that was there from the start is
 * read with the rest.
 */
export function LastCopyWarning({
  id,
  name,
  then,
  stop,
  news,
  onRead,
}: {
  /** For the button that is described by it. */
  id: string;
  name: string;
  /** What becomes of the card, as a sentence of its own. */
  then: string;
  /** Why it cannot go as things are now. */
  stop: string | null;
  /** It has become their last copy since they opened this, and they have not said that they know. */
  news: boolean;
  onRead: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const says = stop ?? news;
  // The press that found it out switched its own button off, and the focus was on that one. A
  // price that is being typed keeps it.
  useEffect(() => {
    const at = document.activeElement;
    const lost = at === document.body || at?.matches(":disabled, [role=dialog]");
    if (says && lost) box.current?.focus({ preventScroll: true });
  }, [says]);
  return (
    <div ref={box} tabIndex={-1} role={says ? "alert" : undefined} className="rounded-lg">
      <DealWarning>
        <span id={id}>
          {stop ?? (
            <>
              {news ? "This is now your last copy of " : "Last copy of "}
              <b>{name}</b>. {then}
            </>
          )}
        </span>
      </DealWarning>
      {!stop && news && (
        <button
          type="button"
          className="nf-btn nf-btn-outline nf-btn-sm mt-2 w-full"
          onClick={onRead}
        >
          Got it
        </button>
      )}
    </div>
  );
}
