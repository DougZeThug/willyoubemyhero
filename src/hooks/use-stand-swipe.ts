import { useEffect, useRef, useState } from "react";
import { animate, useMotionValue } from "motion/react";
import { SWIPE, swipeDirection } from "@/lib/zoom";

/**
 * The card follows the finger through a swipe, instead of waiting for the lift.
 *
 * A spike: whether it feels right can only be judged on a phone. One line turns
 * it off, and with it off the stand is back to reading the throw on pointerup.
 */
// Typed `boolean` so the linter does not read the guards below as dead code:
// they are the off switch until the phone feel check in plans/014 is done.
const TRACK_SWIPE: boolean = true; // skipcq: JS-0331
/** Where the card leaves to when nothing dragged it anywhere. */
const EXIT_X = -64;
/** Travel before the card slides at all, so the wobble of a tap leaves it where it is. */
const DEAD = 8;
/** Coming back this far says the finger is moving the card about, not throwing it. */
const TURN = SWIPE.dist / 2;

/** One finger on the stand, from landing to lifting. */
type Gesture = {
  id: number;
  x: number;
  y: number;
  at: number;
  /** The furthest it has been towards the next card. Never above 0. */
  furthest: number;
  /** It went that way and came back, so for the rest of the touch the card only leans. */
  turned: boolean;
  /** Set once the card follows it: the travel the slide began at, and where the card was then. */
  slide: { from: number; base: number } | null;
};

/**
 * Whether a finger that has not slid the card yet has started to.
 *
 * Only while it could still be a throw. After that somebody is looking at the card,
 * and it should lean under the finger and stay where it is.
 */
function startsSlide(dx: number, dy: number, ms: number): boolean {
  return ms <= SWIPE.ms && Math.abs(dx) >= DEAD && Math.abs(dx) >= Math.abs(dy) * SWIPE.bias;
}

/**
 * The stand's step gesture: swiping the card away is how you move on.
 *
 * Reads the per-render facts it needs rather than owning them, and its handlers
 * are deliberately new functions every render — they close over `canAdvance`,
 * `reduced` and `onAdvance`, and a stale copy of any of those would let a card
 * that cannot step be thrown, or throw one with the old callback.
 */
export function useStandSwipe({
  reduced,
  canAdvance,
  onAdvance,
  shownKey,
}: {
  reduced: boolean;
  canAdvance: boolean;
  onAdvance: () => void;
  /** What is on the stand, as an identity — see PackStand. */
  shownKey: string;
}) {
  // The step gesture. Swiping the card away is how you move on — there is no
  // Next button — so the whole stand reads the throw, not just the card.
  const swipeRef = useRef<Gesture | null>(null);
  // A swipe can end in a click the browser synthesises over whatever the finger
  // lifted on, and the card underneath must not also treat that as a tap —
  // same trap useCardZoom swallows. Cleared again on the next pointerdown,
  // because a touch drag produces no click at all and a stale flag here would
  // eat the next genuine tap.
  const swallowClickRef = useRef(false);

  // Following the finger. `dragX` is the keyed wrapper's own x, so the entrance
  // and exit springs animate the very value the finger writes to.
  const dragX = useMotionValue(0);
  // The spring-back, held so the next touch can stop it rather than fight it.
  const settleRef = useRef<ReturnType<typeof animate> | null>(null);
  // Whether the card is off its mark because of a finger. A tap must not spring back
  // a card that is still arriving on its entrance, which is also `dragX`.
  const displacedRef = useRef(false);
  // Where the card on its way out is headed. A swipe sets it to wherever the
  // finger left the card, so the exit carries on from there rather than gliding
  // back to the default while it fades; the arrow key leaves it alone.
  const [exitX, setExitX] = useState(EXIT_X);
  // Not on the card's key in a layout effect: that would run while the old card
  // is still exiting on this same value and snap it to 0. The incoming card
  // resets `dragX` itself — motion sets a style motion value to the element's
  // `initial` when it mounts.
  // The last card is still on its way out, on this same `dragX`. A slide would stop
  // that exit for good, and the next card, which waits for it, would never arrive.
  const leavingRef = useRef(false);
  const lastKeyRef = useRef(shownKey);
  useEffect(() => {
    setExitX(EXIT_X);
    if (lastKeyRef.current !== shownKey) leavingRef.current = true;
    lastKeyRef.current = shownKey;
    // A finger still down when the arrow key steps on was holding the last card, not this one.
    swipeRef.current = null;
    settleRef.current = null;
    displacedRef.current = false;
  }, [shownKey]);

  /** Send the card home: a snap when the finger lets go, a glide while it is still down. */
  function settle(how: "snap" | "glide") {
    if (!displacedRef.current || settleRef.current) return;
    settleRef.current = animate(dragX, 0, {
      ...(how === "snap"
        ? { type: "spring", duration: 0.4, bounce: 0.2 }
        : { duration: 0.6, ease: "easeInOut" }),
      // Only on arrival. A touch that stops it halfway leaves the card displaced, and
      // lifting has to send it home again.
      onComplete: () => {
        displacedRef.current = false;
        settleRef.current = null;
      },
    });
  }

  function handleSwipeDown(e: React.PointerEvent) {
    swallowClickRef.current = false;
    settleRef.current?.stop();
    settleRef.current = null;
    swipeRef.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      at: Date.now(),
      furthest: 0,
      turned: false,
      slide: null,
    };
  }
  function handleSwipeMove(e: React.PointerEvent) {
    // Reduced motion and a card that cannot step stay exactly as they were: the
    // throw is read on release and nothing slides.
    if (!TRACK_SWIPE || reduced || !canAdvance) return;
    const gesture = swipeRef.current;
    if (!gesture || gesture.id !== e.pointerId || gesture.turned || leavingRef.current) return;
    const dx = e.clientX - gesture.x;
    gesture.furthest = Math.min(gesture.furthest, dx);
    if (gesture.furthest <= -DEAD && dx - gesture.furthest > TURN) {
      gesture.turned = true;
      settle("glide");
      return;
    }
    // Asked once per touch, never again on every move: a finger circling on the card
    // passes in and out of "reads as a swipe" all the way round, and a card that slides
    // only while it does jumps across the gap each time.
    if (!gesture.slide) {
      if (!startsSlide(dx, e.clientY - gesture.y, Date.now() - gesture.at)) return;
      // From where the card is, which may be halfway through its entrance.
      gesture.slide = { from: dx, base: dragX.get() };
      displacedRef.current = true;
    }
    const travel = dx - gesture.slide.from;
    // Away from the next card it resists, so it reads as the wrong way.
    // `jump`, not `set`: it also stops an animation still running on the value.
    dragX.jump(gesture.slide.base + (travel < 0 ? travel * 0.9 : travel * 0.25));
  }
  function handleSwipeUp(e: React.PointerEvent) {
    // The finger that landed last has the card, here as in useCardTilt.
    const start = swipeRef.current;
    if (!start || start.id !== e.pointerId) return;
    swipeRef.current = null;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const ms = Date.now() - start.at;
    let dir = swipeDirection(dx, dy, ms);
    // A short, fast flick is a throw too: half the distance, if it is quick.
    const flick =
      TRACK_SWIPE &&
      !reduced &&
      dir === 0 &&
      dx < -SWIPE.dist / 2 &&
      Math.abs(dx) >= Math.abs(dy) * SWIPE.bias &&
      Math.abs(dx) / Math.max(ms, 1) > 0.11;
    if (flick) dir = 1;
    // A finger that turned back was moving the card about, wherever it happened to lift.
    const committed = dir === 1 && canAdvance && !start.turned;
    if (committed) {
      // Batched with the advance below, so the exit sees it as its `custom`.
      if (TRACK_SWIPE && !reduced) setExitX(Math.min(dragX.get(), EXIT_X));
    } else {
      settle("snap");
    }
    if (dir === 0) return;
    // Swallowed for either direction, advanced or not: a throw across a
    // face-down card must not fall through and run the reveal ceremony.
    swallowClickRef.current = true;
    if (committed) onAdvance();
  }
  function handleSwipeCancel(e: React.PointerEvent) {
    if (swipeRef.current && swipeRef.current.id !== e.pointerId) return;
    swipeRef.current = null;
    settle("snap");
  }
  function handleSwipeClickCapture(e: React.MouseEvent) {
    if (!swallowClickRef.current) return;
    swallowClickRef.current = false;
    e.preventDefault();
    e.stopPropagation();
  }

  return {
    dragX,
    exitX,
    /** For the stand's AnimatePresence: the last card has gone and the mark is free. */
    onExited: () => {
      leavingRef.current = false;
    },
    handlers: {
      onPointerDown: handleSwipeDown,
      onPointerMove: handleSwipeMove,
      onPointerUp: handleSwipeUp,
      onPointerCancel: handleSwipeCancel,
      onClickCapture: handleSwipeClickCapture,
    },
  };
}
