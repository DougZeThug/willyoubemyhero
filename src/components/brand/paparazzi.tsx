import { useEffect, useRef } from "react";
import { cue } from "@/lib/card-sfx";
import { atHand, enter, type Actor } from "@/lib/mascot/actor";
import { standBy } from "@/lib/mascot/paparazzi";
import { prefersReducedMotionNow } from "@/lib/motion";

/** When the photographer is sent for, on a screen where nothing else has needed him by then. */
const STANDBY_MS = 4000;

/**
 * You're Nobody Famous, but you've still got paparazzi.
 *
 * Sharing a card brings him up in the corner of the screen for under a second: camera up, flash,
 * gone. Over everything, because the button he answers to can be on a sheet, and in the way of
 * nothing, because nothing here can be touched.
 */
export function Paparazzi() {
  const corner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let actor: Actor | null = null;
    const gone = () => {
      actor?.leave();
      actor = null;
    };
    const off = standBy(() => {
      // Not if he has to be fetched first: he would come up seconds after the picture he is
      // taking had been sent, and somebody would have waited for a flash that never went.
      if (!corner.current || prefersReducedMotionNow() || !atHand()) return false;
      // Two cards shared in a row: he starts again rather than standing there twice.
      gone();
      actor = enter(corner.current, "corner", "snap", {
        onReady: () => undefined,
        onDone: gone,
        onFail: gone,
      });
      if (!actor) return false;
      // Told before he has answered. Making the picture is about to keep this thread busy, and
      // the worker takes its messages in order whatever this thread is doing.
      actor.play("snap");
      cue("shutter");
      return true;
    });
    const early = window.setTimeout(() => {
      if (!prefersReducedMotionNow()) atHand();
    }, STANDBY_MS);
    return () => {
      window.clearTimeout(early);
      off();
      gone();
    };
  }, []);
  return <div ref={corner} aria-hidden data-show="live" className="nf-live nf-paparazzi" />;
}
