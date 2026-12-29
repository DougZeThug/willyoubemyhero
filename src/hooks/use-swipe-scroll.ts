import { useEffect, type RefObject } from "react";

/** At rest on the card for this long, a finger came to move the card and not the page. */
const HOLD_MS = 300;
/** Decided before the browser decides, which takes a drag over after about ten pixels. */
const SLOP = 6;

/**
 * A page that a card nearly fills, and that can still be scrolled from the card.
 *
 * With `touch-action: pan-y` alone the browser has every drag that starts up or down, for good:
 * the card only ever leans sideways, and a pull down at the top closes nothing. So the frame says
 * pan-y, and the card keeps the drags the page has no use for by refusing their first move: one
 * that rested first, one that pulls down at the top, and all of them where nothing is left over
 * to scroll.
 */
export function useSwipeScroll(frame: RefObject<HTMLElement | null>, page: string | undefined) {
  useEffect(() => {
    const el = frame.current;
    if (!el || !page) return;
    let from: { x: number; y: number; at: number } | null = null;
    let cards = false;

    const onStart = (e: TouchEvent) => {
      const finger = e.touches[0];
      cards = false;
      from =
        finger && e.touches.length === 1
          ? { x: finger.clientX, y: finger.clientY, at: e.timeStamp }
          : null;
    };
    const onMove = (e: TouchEvent) => {
      const finger = e.touches[0];
      if (from && finger) {
        const down = finger.clientY - from.y;
        if (Math.hypot(finger.clientX - from.x, down) < SLOP) return;
        const room = el.closest(page);
        cards =
          !room ||
          room.scrollHeight - room.clientHeight <= 1 ||
          (down > 0 && room.scrollTop <= 0) ||
          e.timeStamp - from.at > HOLD_MS;
        from = null;
      }
      if (cards && e.cancelable) e.preventDefault();
    };

    el.addEventListener("touchstart", onStart, { passive: true });
    // React's own is passive, and a passive listener can refuse nothing.
    el.addEventListener("touchmove", onMove, { passive: false });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
    };
  }, [frame, page]);
}
