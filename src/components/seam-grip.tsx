import type { Ref } from "react";
import { ChevronsRight } from "lucide-react";
import { motion, type MotionValue } from "motion/react";
import { cn } from "@/lib/utils";

/**
 * Where to take hold of the pack, and which way to pull. Stood on the seam of the pack that
 * is on screen, and gone once the foil starts to give. It takes no touches: the pack does,
 * with a GripHold inside it for the part of the grip that stands clear of the foil.
 */
export function SeamGrip({
  ref,
  opacity,
}: {
  ref?: Ref<HTMLDivElement>;
  opacity?: MotionValue<number>;
}) {
  return (
    <motion.div ref={ref} aria-hidden className="nf-grip" style={{ opacity }}>
      <i className="tear-hint">
        <ChevronsRight />
      </i>
      <span />
      <b />
    </motion.div>
  );
}

/**
 * The place under the grip's arrow, for the finger that goes for the arrow.
 *
 * The arrow stands on the corner of the foil and mostly beside it, so a drag that began on it
 * began next to the pack, and nothing tore. This has to be inside the element that handles the
 * tear, whose own box stays what it was: that is what the tear is measured against. Stood in
 * the same frame as the grip and at the same tilt, and still, while the arrow nudges.
 */
export function GripHold({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("pointer-events-none absolute inset-0", className)}>
      <span data-testid="grip-hold" className="nf-grip-hold" />
    </span>
  );
}
