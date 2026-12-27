import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { StoredView, VaultView } from "@/lib/vault-layout";

/**
 * In to the Showcase and back out to exactly where somebody was reading.
 *
 * The binder is still there while the Showcase is up, only hidden, so the search, its answers
 * and every rolled-up shelf come back by themselves. What the browser does lose is the
 * scroll, because the page is suddenly one screen long, and the focus, because the button
 * that had it is not on the screen any more. Those two are put back by hand.
 */
export function useShowcaseView(stored: StoredView, setStored: (view: StoredView) => void) {
  const [alone, setAlone] = useState(false);
  const scrollY = useRef(0);
  const turn = useRef<"in" | "out" | null>(null);
  const wayOut = useRef<HTMLButtonElement>(null);
  const binder = useRef<HTMLDivElement>(null);

  const choose = useCallback(
    (next: VaultView) => {
      if (next !== "showcase") return setStored(next);
      scrollY.current = window.scrollY;
      turn.current = "in";
      return setAlone(true);
    },
    [setStored],
  );

  const leave = useCallback(() => {
    turn.current = "out";
    setAlone(false);
  }, []);

  useLayoutEffect(() => {
    if (turn.current === "in") {
      window.scrollTo({ top: 0, behavior: "instant" });
      wayOut.current?.focus({ preventScroll: true });
    } else if (turn.current === "out") {
      window.scrollTo({ top: scrollY.current, behavior: "instant" });
      binder.current
        ?.querySelector<HTMLElement>('[role="group"][aria-label="View"] [aria-pressed="true"]')
        ?.focus({ preventScroll: true });
    }
    turn.current = null;
  }, [alone]);

  const view: VaultView = alone ? "showcase" : stored;
  return { alone, view, choose, leave, wayOut, binder };
}
