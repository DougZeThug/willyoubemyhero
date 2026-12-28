import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { flyCard } from "@/lib/card-flight";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** A card is standing on the quiet stage. Which one is nobody's business but the page's. */
    quietStage?: true;
  }
}

type QuietOpen = {
  /** What can be swiped to, as it stood when the stage went up. Empty for the Showcase. */
  ids: readonly string[];
  /** The one standing there. Empty for a Showcase nobody has turned yet: its featured print. */
  id: string;
  showcase: boolean;
  /** What their owner calls these cards together, where they were picked up from a display. */
  line?: string;
};

/**
 * The quiet stage's place in the history, so the phone's own Back puts the card away.
 *
 * It opens over the page rather than on one of its own. The page never unmounts, so closing
 * is back at the same print and the same scroll without anybody having to put either back.
 * The entry says only that a stage is up. A secret's id in there would be an address for it,
 * and it has to stay a card without one.
 *
 * `ids` are the vault's favourite ids, which is what the sleeves are named after.
 */
export function useQuietStage() {
  const router = useRouter();
  const navigate = useNavigate();
  const up = useRouterState({ select: (s) => s.location.state.quietStage === true });
  const [open, setOpen] = useState<QuietOpen | null>(null);
  // Ahead of the state above: a flight changes the screen a frame late, and the entry can
  // land in between.
  const standing = useRef<string | null>(null);
  /** Whether it came from a button, so there is no sleeve for a card to fly out of or home to. */
  const still = useRef(false);
  const wasUp = useRef(false);
  const stepping = useRef(false);

  const goHome = useCallback(() => {
    const id = standing.current;
    standing.current = null;
    if (id === null) return;
    if (still.current) setOpen(null);
    else flyCard(id, "close", () => setOpen(null));
  }, []);

  useEffect(() => {
    if (up) {
      wasUp.current = true;
      // A reload, or Forward: the entry outlived the card it was for. Back over it, since the
      // page it was opened from is the entry before, and a second one of those is a Back that
      // does nothing.
      // Once: Back is a moment on its way, and a second one before it lands is out of the app.
      if (standing.current !== null || stepping.current) return;
      stepping.current = true;
      if (router.history.canGoBack()) router.history.back();
      else void navigate({ to: ".", search: true, state: {}, replace: true, resetScroll: false });
      return;
    }
    // Its entry has gone, by whichever way back.
    if (wasUp.current) goHome();
    wasUp.current = false;
    stepping.current = false;
  }, [up, router, navigate, goHome]);

  const show = useCallback(
    (ids: readonly string[], id: string, line?: string) => {
      standing.current = id;
      still.current = false;
      flyCard(id, "open", () => setOpen({ ids, id, showcase: false, line }));
      void navigate({ to: ".", search: true, state: { quietStage: true }, resetScroll: false });
    },
    [navigate],
  );

  /**
   * The whole display, from a button rather than from a card, so nothing flies. It has no ids
   * of its own: what stands there is whatever is staged, and that can be changed from in here.
   */
  const present = useCallback(() => {
    standing.current = "";
    still.current = true;
    setOpen({ ids: [], id: "", showcase: true });
    void navigate({ to: ".", search: true, state: { quietStage: true }, resetScroll: false });
  }, [navigate]);

  /**
   * These cards and no others, from a button. Nothing flies, and that matters on the way back
   * too: a card going home scrolls to its sleeve, and whoever pressed the button was at the
   * button.
   */
  const lineUp = useCallback(
    (ids: readonly string[]) => {
      const [first] = ids;
      if (first === undefined) return;
      standing.current = first;
      still.current = true;
      setOpen({ ids, id: first, showcase: false });
      void navigate({ to: ".", search: true, state: { quietStage: true }, resetScroll: false });
    },
    [navigate],
  );

  const step = useCallback((id: string) => {
    standing.current = id;
    setOpen((now) => now && { ...now, id });
  }, []);

  const close = useCallback(() => {
    // Asked of the history itself. Going back from a stage whose entry never landed would
    // be going back from the page.
    if (router.history.location.state.quietStage) router.history.back();
    else goHome();
  }, [router, goHome]);

  /**
   * Gone at once, for another screen that is about to stand where it stood. The caller
   * replaces the entry, or asks for it to be taken out of the history here.
   */
  const leave = useCallback(
    (entry: "keep" | "drop") => {
      standing.current = null;
      setOpen(null);
      if (entry === "drop" && router.history.location.state.quietStage) router.history.back();
    },
    [router],
  );

  return { open, show, present, lineUp, step, close, leave };
}
