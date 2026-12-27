import { useEffect, useRef, type RefObject } from "react";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import type { ClipName, StageName } from "@/lib/mascot/stages";
import { visit } from "@/lib/mascot/visit";
import { cn } from "@/lib/utils";

const BITS = {
  /** Two cards change hands, and he nods. He stands behind the message that says so. */
  trade: { stage: "corner", clip: "swap", place: "nf-cameo-trade" },
  /** His crown leaves his head and comes back to it, while the days are counted up. */
  streak: { stage: "figure", clip: "streak", place: "nf-cameo-streak" },
} as const satisfies Record<string, { stage: StageName; clip: ClipName; place: string }>;

/**
 * He turns up, does one thing, and is gone. Unlike a pose he has no picture under him: where he
 * can't come, nothing is missing, because the thing he came for says all there is to say.
 *
 * Positioned by its own class, on the edge he stands behind, so what it sits in never moves.
 */
export function Cameo({
  bit,
  beenRef,
}: {
  bit: keyof typeof BITS;
  /** Kept by the message he is on, where that can be taken off the page and put back. */
  beenRef?: RefObject<boolean>;
}) {
  const { stage, clip, place } = BITS[bit];
  const host = useRef<HTMLSpanElement>(null);
  const reduced = usePrefersReducedMotion();
  /** Motion turned off and on again is not another trade. */
  const own = useRef(false);
  const been = beenRef ?? own;
  useEffect(() => {
    if (reduced || been.current || !host.current) return;
    const sendOff = visit(host.current, stage, clip);
    if (!sendOff) return;
    // Not yet on the way in: a strict development build mounts everything twice.
    const seen = window.setTimeout(() => {
      been.current = true;
    });
    return () => {
      window.clearTimeout(seen);
      sendOff();
    };
  }, [reduced, stage, clip, been]);
  return <span ref={host} aria-hidden data-show="live" className={cn("nf-live nf-cameo", place)} />;
}
