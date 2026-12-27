import type { Ref } from "react";
import { ChevronsRight } from "lucide-react";
import { motion, type MotionValue } from "motion/react";

/**
 * Where to take hold of the pack, and which way to pull. Stood on the seam of the pack that
 * is on screen, and gone once the foil starts to give. It takes no touches: the pack does.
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
