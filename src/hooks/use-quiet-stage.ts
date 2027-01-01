import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useRouter, useRouterState, type HistoryState } from "@tanstack/react-router";
import { flyCard } from "@/lib/card-flight";
import { overDetails } from "@/lib/over-details";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** A card is standing on the quiet stage. Which one is nobody's business but the page's. */
    quietStage?: true;
    /** And its details are open over it, so the first Back is the stage again. */
    quietDetails?: true;
  }
}

type QuietOpen = {
  /** Whose cards they are, and of which event: see the hook. */
  owner?: string | null;
  eventId?: string | null;
  /** What can be swiped to, as it stood when the stage went up. Empty for the Showcase. */
  ids: readonly string[];
  /** The one standing there. Empty for a Showcase nobody has turned yet: its featured print. */
  id: string;
  showcase: boolean;
  /** What their owner calls these cards together, where they were picked up from a display. */
  line?: string;
  /** Whether it came from a button, so there is no sleeve for a card to fly out of or home to. */
  still?: boolean;
};

/**
 * The stage as it stood when its page was left for one deeper, so that Back finds the same
 * card up. In memory and never in the history entry, for the reason below: a reload forgets it.
 *
 * `keys` are the entries it stood on.
 */
let kept: { keys: readonly string[]; open: QuietOpen } | null = null;

/** How many entries lie over the stage's own: the details, and what is up over those. */
const overStage = (state: HistoryState) =>
  Number(state.quietDetails ?? false) + Number(overDetails(state));

/** An event that has not been read yet is not another one. */
const isOf = (open: QuietOpen, owner: string | null, eventId: string | null) =>
  open.owner === owner && (!eventId || !open.eventId || open.eventId === eventId);

/**
 * The quiet stage's place in the history, so the phone's own Back puts the card away.
 *
 * It opens over the page rather than on one of its own. The page never unmounts, so closing
 * is back at the same print and the same scroll without anybody having to put either back.
 * The entry says only that a stage is up. A secret's id in there would be an address for it,
 * and it has to stay a card without one.
 *
 * `ids` are the vault's favourite ids, which is what the sleeves are named after.
 *
 * `owner` is whoever is using the phone, and `eventId` the event whose cards these are. The way back
 * from a page deeper finds the stage as it was left, for them and for nobody else, and a stage that
 * is up when either of them changes goes.
 */
export function useQuietStage(owner: string | null, eventId: string | null) {
  const router = useRouter();
  const navigate = useNavigate();
  const up = useRouterState({ select: (s) => s.location.state.quietStage === true });
  const details = useRouterState({ select: (s) => s.location.state.quietDetails === true });
  const key = useRouterState({ select: (s) => s.location.state.__TSR_key ?? "" });
  const path = useRouterState({ select: (s) => s.location.pathname });
  /** The page it stands over. */
  const [page] = useState(path);
  const [raised, setOpen] = useState<QuietOpen | null>(() =>
    up && kept && isOf(kept.open, owner, eventId) && kept.keys.includes(key) ? kept.open : null,
  );
  // Somebody else is signed in by now, from another tab. The line-up and its title were not theirs.
  const stale = raised !== null && !isOf(raised, owner, eventId);
  const open = stale ? null : raised;
  // Ahead of the state above: a flight changes the screen a frame late, and the entry can
  // land in between.
  const standing = useRef<string | null>(open?.id ?? null);
  const still = useRef(open?.still ?? false);
  const wasUp = useRef(false);
  /** The entry a step back was already asked for from. */
  const stepping = useRef<string | null>(null);

  const goHome = useCallback(() => {
    const id = standing.current;
    standing.current = null;
    kept = null;
    if (id === null) return;
    if (still.current) setOpen(null);
    else flyCard(id, "close", () => setOpen(null));
  }, []);

  useEffect(() => {
    if (!open || !up) return;
    const before = kept?.open.owner === owner ? kept.keys : [];
    kept = { keys: before.includes(key) ? before : [...before, key], open };
  }, [open, up, key, owner]);

  useEffect(() => {
    if (up) {
      wasUp.current = true;
      // A reload, or Forward: the entry outlived the card it was for. Back over it, since the
      // page it was opened from is the entry before, and a second one of those is a Back that
      // does nothing.
      // Once from each: Back is a moment on its way, and a second one before it lands is out of
      // the app. The details have an entry of their own, so a reload in there is two steps.
      if (standing.current !== null || stepping.current === key) return;
      stepping.current = key;
      if (router.history.canGoBack()) router.history.back();
      else void navigate({ to: ".", search: true, state: {}, replace: true, resetScroll: false });
      return;
    }
    // On to another page, which the router says before this one goes: left as it stands, for
    // the way back.
    if (path !== page) return;
    // Its entry has gone, by whichever way back.
    if (wasUp.current) goHome();
    wasUp.current = false;
    stepping.current = null;
  }, [up, key, path, page, router, navigate, goHome]);

  const show = useCallback(
    (ids: readonly string[], id: string, line?: string) => {
      kept = null;
      standing.current = id;
      still.current = false;
      flyCard(id, "open", () => setOpen({ owner, eventId, ids, id, showcase: false, line }));
      void navigate({ to: ".", search: true, state: { quietStage: true }, resetScroll: false });
    },
    [navigate, owner, eventId],
  );

  /**
   * The whole display, from a button rather than from a card, so nothing flies. It has no ids
   * of its own: what stands there is whatever is staged, and that can be changed from in here.
   */
  const present = useCallback(() => {
    kept = null;
    standing.current = "";
    still.current = true;
    setOpen({ owner, eventId, ids: [], id: "", showcase: true, still: true });
    void navigate({ to: ".", search: true, state: { quietStage: true }, resetScroll: false });
  }, [navigate, owner, eventId]);

  /**
   * These cards and no others, from a button. Nothing flies, and that matters on the way back
   * too: a card going home scrolls to its sleeve, and whoever pressed the button was at the
   * button.
   */
  const lineUp = useCallback(
    (ids: readonly string[]) => {
      const [first] = ids;
      if (first === undefined) return;
      kept = null;
      standing.current = first;
      still.current = true;
      setOpen({ owner, eventId, ids, id: first, showcase: false, still: true });
      void navigate({ to: ".", search: true, state: { quietStage: true }, resetScroll: false });
    },
    [navigate, owner, eventId],
  );

  const step = useCallback((id: string) => {
    standing.current = id;
    setOpen((now) => now && { ...now, id });
  }, []);

  /** Away with all of it, from the stage or from the details over it. */
  const close = useCallback(() => {
    // Asked of the history itself. Going back from a stage whose entry never landed would
    // be going back from the page.
    const { state } = router.history.location;
    if (state.quietStage) router.history.go(-(overStage(state) + 1));
    else goHome();
  }, [router, goHome]);
  useEffect(() => {
    if (stale) close();
  }, [stale, close]);

  /** The card that is up, to read about. The same cards in the same order lie under it. */
  const openDetails = useCallback(() => {
    void navigate({
      to: ".",
      search: true,
      state: { quietStage: true, quietDetails: true },
      resetScroll: false,
    });
  }, [navigate]);

  /** And back to the stage, at whichever card was up last. */
  const closeDetails = useCallback(() => {
    const over = overStage(router.history.location.state);
    if (over > 0) router.history.go(-over);
  }, [router]);

  return {
    open,
    details: open !== null && details,
    show,
    present,
    lineUp,
    step,
    close,
    openDetails,
    closeDetails,
  };
}
