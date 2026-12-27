import { useEffect, useRef } from "react";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { cue } from "@/lib/card-sfx";
import { atHand } from "@/lib/mascot/actor";
import { standBy } from "@/lib/mascot/paparazzi";
import { visit } from "@/lib/mascot/visit";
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
  const reduced = usePrefersReducedMotion();
  useEffect(() => {
    let sendOff: (() => void) | null = null;
    const off = standBy(() => {
      if (!corner.current) return false;
      // Two cards shared in a row: he starts again rather than standing there twice.
      sendOff?.();
      sendOff = visit(corner.current, "corner", "snap");
      if (!sendOff) return false;
      cue("shutter");
      return true;
    });
    const early = window.setTimeout(() => {
      if (!prefersReducedMotionNow()) atHand();
    }, STANDBY_MS);
    return () => {
      window.clearTimeout(early);
      off();
      sendOff?.();
    };
    // Motion turned down while he is up takes him, and his flash, off the screen.
  }, [reduced]);
  return <div ref={corner} aria-hidden data-show="live" className="nf-live nf-paparazzi" />;
}
