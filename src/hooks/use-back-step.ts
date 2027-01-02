import { useCallback, useEffect, useRef } from "react";
import {
  useNavigate,
  useRouter,
  useRouterState,
  type HistoryState,
  type RouterHistory,
} from "@tanstack/react-router";
import { overDetails } from "@/lib/over-details";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** A secret is up over the vault. Which one is nobody's business but the page's. */
    vaultCard?: true;
    /** The looks of a card they have several copies of are up, over its details. */
    cardLooks?: true;
    /** A card that belongs with the one under it is up, over its details. */
    cardAlso?: true;
    /** An introduction plays over a pack's recap. */
    recapIntro?: true;
    pullSettings?: true;
    pullViewer?: true;
    communitySheet?: true;
    matchedReview?: true;
    wishPage?: true;
    wishPicker?: true;
  }
}

type Step =
  | "vaultCard"
  | "cardLooks"
  | "cardAlso"
  | "recapIntro"
  | "pullSettings"
  | "pullViewer"
  | "matchedReview"
  | "wishPage"
  | "wishPicker"
  | "communitySheet";

// Browser history.go is asynchronous. A new community owner on the same
// route may mount while the previous one is still dismissing its drawer.
const closing = new WeakSet<RouterHistory>();
function beginCommunityBack(history: RouterHistory) {
  if (!history.location.state.communitySheet || closing.has(history)) return false;
  closing.add(history);
  const unsubscribe = history.subscribe(() => {
    closing.delete(history);
    unsubscribe();
  });
  return true;
}

/** How far back what lies under it is. */
export const stepsBack = (step: Step | null, state: HistoryState) =>
  overDetails(state) && step !== "cardLooks" && step !== "cardAlso" ? 2 : 1;

/**
 * An entry of its own in the history for something that opens over a page, so that the phone's
 * own Back puts that away and leaves the page standing.
 *
 * The entry says no more than that something is up. What it is stays with whoever opened it, and
 * goes with a reload: a secret must not have an address, and an entry is one.
 *
 * `onBack` is told once it has gone, by whichever way back.
 */
export function useBackStep(step: Step, onBack: () => void) {
  const router = useRouter();
  const navigate = useNavigate();
  const up = useRouterState({ select: (s) => s.location.state[step] === true });
  const path = useRouterState({ select: (s) => s.location.pathname });
  /** The page it was opened over. */
  const page = useRef(path);
  /** Taken by this very screen, and not left over from before a reload or another page. */
  const taken = useRef(false);
  const wasUp = useRef(false);
  /** A step back that is still on its way. A second one would be out of the page. */
  const leaving = useRef(false);
  const gone = useRef(onBack);
  useEffect(() => {
    gone.current = onBack;
  });

  const stepBack = useCallback(() => {
    if (leaving.current) return;
    const { history } = router;
    if (step === "communitySheet" && !beginCommunityBack(history)) return;
    leaving.current = true;
    if (history.canGoBack()) history.go(-stepsBack(step, history.location.state));
    else void navigate({ to: ".", search: true, state: {}, replace: true, resetScroll: false });
  }, [router, navigate, step]);

  useEffect(() => {
    if (up) {
      // Nothing is up for it any more, so it would be a Back that does nothing.
      if (!taken.current) return stepBack();
      wasUp.current = true;
      return;
    }
    leaving.current = false;
    // On to another page, which the router says before this one goes.
    if (path !== page.current || !wasUp.current) return;
    wasUp.current = false;
    taken.current = false;
    gone.current();
  }, [up, path, stepBack]);

  // A recap can expire or paused sharing can disappear while its drawer
  // is open. Only unwind this owner's step, never a navigation away.
  useEffect(() => {
    return () => {
      const { location } = router.history;
      if (
        step === "communitySheet" &&
        taken.current &&
        location.pathname === page.current &&
        location.state[step]
      )
        stepBack();
    };
  }, [router, step, stepBack]);

  const take = useCallback(() => {
    taken.current = true;
    page.current = path;
    void navigate({
      to: ".",
      search: true,
      state: (old) => ({ ...old, [step]: true }),
      resetScroll: false,
    });
  }, [navigate, step, path]);

  const back = useCallback(() => {
    if (router.history.location.state[step]) return stepBack();
    // Its entry never landed. Back from here would be back from the page.
    taken.current = false;
    gone.current();
  }, [router, step, stepBack]);

  return { up, take, back };
}
