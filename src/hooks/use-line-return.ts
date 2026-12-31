import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { ParsedLocation } from "@tanstack/react-router";

type Place = {
  entry: string;
  line: string;
  top: number;
  /** Whoever left it is on the page again and busy with something else. */
  busy: boolean;
};

/**
 * The line of a receipt somebody went to the Trading Post from.
 *
 * In memory, like the card they took along (trade-intent.ts): it is about a print, and neither an
 * address nor the history may say which. It belongs to one entry of the history, so every way back
 * to that entry finds it and a pack page opened afresh starts at its top.
 */
let left: Place | null = null;
let unwatch = () => {};

const entryHere = () => (window.history.state as ParsedLocation["state"] | null)?.__TSR_key ?? null;

/** Listens for a hand on that page. What is done on the way to it or on the way back is not one. */
function watch(place: Place) {
  const over = new AbortController();
  const hand = () => {
    if (entryHere() === place.entry) place.busy = true;
  };
  for (const does of ["pointerdown", "wheel", "keydown"]) {
    window.addEventListener(does, hand, { signal: over.signal, passive: true });
  }
  return () => over.abort();
}

/** Called in the press that leaves the page. */
export function leaveLine(line: string, el: Element) {
  unwatch();
  left = null;
  const entry = entryHere();
  if (entry === null) return;
  left = { entry, line, top: el.getBoundingClientRect().top, busy: false };
  // From now on and not from when the receipt is there again: on a slow phone the page is come back
  // to seconds before that, and can be scrolled all the while.
  unwatch = watch(left);
}

/** How long the page is held: the router puts its own distance back a moment after this has run. */
const FRAMES = 8;

/**
 * Puts a receipt back where it was, with the focus on the line somebody left it from.
 *
 * The page is new by then. The router remembers how far down it was, but a recap come back to is
 * not the height of one just finished, and the focus starts over at the top of the page. So the
 * line goes back to its place on the glass, and has the focus as soon as what it ends in is known.
 *
 * Whoever does something else first is left alone: a page scrolled by hand stays where it is, and
 * a focus that has gone to something else stays there. `focus` must not move the page.
 *
 * @returns whether this receipt is one that was come back to.
 */
export function useLineReturn({
  list,
  lines,
  unknown,
  focus,
}: {
  list: RefObject<HTMLElement | null>;
  /** Every line's own name, in order. */
  lines: readonly string[];
  /** Whether it is still being asked what can be done with the copy on this line. */
  unknown: (index: number) => boolean;
  focus: (line: Element) => void;
}): boolean {
  const [back] = useState(() => {
    if (!left || typeof window === "undefined" || left.entry !== entryHere()) return null;
    const index = lines.indexOf(left.line);
    return index < 0 ? null : { index, place: left };
  });
  const toFocus = useRef(focus);
  useEffect(() => {
    toFocus.current = focus;
  });

  useEffect(() => {
    if (!back) return;
    left = null;
    unwatch();
    return watch(back.place);
  }, [back]);

  const waiting = back !== null && unknown(back.index);
  useLayoutEffect(() => {
    if (!back) return;
    let frame = 0;
    const hold = (frames: number) => {
      const line = list.current?.children[back.index];
      if (!line) return;
      const off = line.getBoundingClientRect().top - back.place.top;
      if (Math.abs(off) > 1 && !back.place.busy) window.scrollBy({ top: off, behavior: "instant" });
      // The page itself takes the focus on every change of screen, before or after this. While
      // nothing else has it, it is owed to this line, and it can go there without the page moving:
      // also for somebody who has scrolled on by now.
      if (!waiting && document.activeElement?.matches("body, main")) toFocus.current(line);
      if (frames > 0) frame = requestAnimationFrame(() => hold(frames - 1));
    };
    hold(FRAMES);
    return () => cancelAnimationFrame(frame);
  }, [back, waiting, list]);

  return back !== null;
}
