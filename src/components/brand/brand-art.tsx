import { BRAND_NAME, MASCOT, POSES, WORDMARK, type Pose } from "@/lib/brand";
import { cn } from "@/lib/utils";

/** The mascot's head. Decoration everywhere it stands beside the words. */
export function Mascot({ className }: { className?: string }) {
  return (
    <img
      src={MASCOT.src}
      width={MASCOT.width}
      height={MASCOT.height}
      alt=""
      draggable={false}
      className={cn("h-auto w-[42px] shrink-0 select-none", className)}
    />
  );
}

/** The lettering. It is the app's name, so it says so. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <img
      src={WORDMARK.src}
      width={WORDMARK.width}
      height={WORDMARK.height}
      alt={BRAND_NAME}
      draggable={false}
      className={cn("h-auto w-[min(38vw,165px)] select-none", className)}
    />
  );
}

/**
 * The mascot doing something, for an empty shelf or a finished job. Never for an error a
 * person has to act on, and never two on one screen.
 */
export function MascotPose({ pose, className }: { pose: Pose; className?: string }) {
  return (
    <img
      src={POSES[pose]}
      width={288}
      height={288}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      className={cn("h-auto w-[92px] shrink-0 select-none", className)}
    />
  );
}
