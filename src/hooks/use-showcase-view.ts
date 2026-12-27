import { useCallback, useLayoutEffect, useRef } from "react";
import type { VaultView } from "@/lib/vault-layout";

/**
 * In to the Showcase and back out to exactly where somebody was reading.
 *
 * The binder is still there while the Showcase is up, only hidden, so the search, its answers
 * and every rolled-up shelf come back by themselves. What the browser does lose is the
 * scroll, because the page is suddenly one screen long, and the focus, because the button
 * that had it is not on the screen any more. Those two are put back by hand.
 */
export function useShowcaseView(view: VaultView, setView: (view: VaultView) => void) {
  const from = useRef<{ view: VaultView; scrollY: number }>({ view: "binder", scrollY: 0 });
  const turn = useRef<"in" | "out" | null>(null);
  const wayOut = useRef<HTMLButtonElement>(null);
  const binder = useRef<HTMLDivElement>(null);

  const choose = useCallback(
    (next: VaultView) => {
      if (next === "showcase" && view !== "showcase") {
        from.current = { view, scrollY: window.scrollY };
        turn.current = "in";
      }
      setView(next);
    },
    [view, setView],
  );

  const leave = useCallback(() => {
    turn.current = "out";
    setView(from.current.view);
  }, [setView]);

  useLayoutEffect(() => {
    if (turn.current === "in") {
      window.scrollTo({ top: 0, behavior: "instant" });
      wayOut.current?.focus({ preventScroll: true });
    } else if (turn.current === "out") {
      window.scrollTo({ top: from.current.scrollY, behavior: "instant" });
      binder.current
        ?.querySelector<HTMLElement>('[role="group"][aria-label="View"] [aria-pressed="true"]')
        ?.focus({ preventScroll: true });
    }
    turn.current = null;
  }, [view]);

  return { choose, leave, wayOut, binder };
}
