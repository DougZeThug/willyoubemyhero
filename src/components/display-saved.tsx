import { useEffect, useRef, useState, type RefObject } from "react";
import { Pin } from "lucide-react";
import { sameDisplay } from "@/lib/showcase";
import type { DisplayChange, DisplayEdit } from "@/hooks/use-display-change";

/**
 * What was just done to the Showcase, and the way back: a line of the page or the card it was
 * done from, and not a message in the corner, which nobody sees while a card has the screen.
 */
export function DisplaySaved({
  change: { before, after, says, saved, back },
  filled = true,
  onRetry,
  onUndo,
  undoRef,
  textRef,
}: {
  change: DisplayChange;
  /** The card this is about stands in it. */
  filled?: boolean;
  onRetry: () => void;
  onUndo: () => void;
  undoRef?: RefObject<HTMLButtonElement | null>;
  textRef?: RefObject<HTMLSpanElement | null>;
}) {
  return (
    <p className="nf-staged">
      <Pin aria-hidden className="h-4 w-4 shrink-0" fill={filled ? "currentColor" : "none"} />
      <span ref={textRef} tabIndex={-1} role="status" className="outline-none">
        {says ?? (saved ? "Showcase saved" : "Showcase changed")}
        {!saved && ". This phone didn't save it, and a reload loses it."}
      </span>
      {!saved && (
        <button type="button" onClick={onRetry} className="nf-turn">
          Try again
        </button>
      )}
      {/* Nothing to take back from a display that was saved as it was. */}
      {!(back && saved) && !sameDisplay(before, after) && (
        <button key="undo" ref={undoRef} type="button" onClick={onUndo} className="nf-turn -mr-2.5">
          Undo
        </button>
      )}
    </p>
  );
}

/** The same for what was done on the editor's sheet, under the display it was opened from. */
export function DisplayEdited({ edit: { last, retry, undo } }: { edit: DisplayEdit }) {
  const text = useRef<HTMLSpanElement>(null);
  // The button they press is gone with the press, for the most part, and the focus would go too.
  const [presses, setPresses] = useState(0);
  useEffect(() => {
    if (presses > 0) text.current?.focus({ preventScroll: true });
  }, [presses]);
  const press = (run: () => void) => () => {
    run();
    setPresses((n) => n + 1);
  };
  return (
    last && (
      <DisplaySaved change={last} onRetry={press(retry)} onUndo={press(undo)} textRef={text} />
    )
  );
}
