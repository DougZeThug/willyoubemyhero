import { useEffect, useRef } from "react";
import { prefersReducedMotionNow } from "@/lib/motion";
import { useModalSurface } from "@/hooks/use-modal-surface";
import { motion, AnimatePresence } from "motion/react";
import { formatTime } from "@/lib/format";
import { oklchToHex } from "@/lib/color";

/** Thrown for whoever just finished. Gold, paper and violet, as the canvas reads them. */
const CONFETTI = ["oklch(0.871 0.146 86)", "oklch(0.957 0.0531 89)", "oklch(0.762 0.138 296)"].map(
  oklchToHex,
);

export function FinishCelebration({
  runId,
  name,
  timeMs,
  deltaMs,
  onDone,
}: {
  /** Which run this celebration is for. See the effect deps below. */
  runId: string | null;
  name: string | null;
  timeMs: number | null;
  deltaMs: number | null;
  onDone: () => void;
}) {
  // /live passes an inline onDone, so its identity changes on every parent
  // render — and the bundle refetching on realtime means renders every few
  // seconds. Reading it through a ref keeps it out of the effect deps: with
  // onDone in the deps each render tore the effect down, which cleared the
  // auto-dismiss timer, and the one-shot latch that papered over the re-fires
  // meant finishers two through thirteen got a blocking overlay with no
  // confetti and no timer. The effect now keys on the celebration itself.
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });

  // Focus follows the takeover, so the label above is read and Escape or
  // Enter reaches the dismiss rather than whatever was focused underneath — and
  // goes back where it came from once the next athlete's card takes over.
  const surfaceRef = useModalSurface<HTMLButtonElement>(!!name);
  useEffect(() => {
    if (!name) return;
    let cancelled = false;
    const reduce = prefersReducedMotionNow();
    if (!reduce) {
      import("canvas-confetti").then(({ default: confetti }) => {
        if (cancelled) return;
        const end = Date.now() + 1200;
        (function frame() {
          confetti({
            particleCount: 6,
            angle: 60,
            spread: 55,
            origin: { x: 0, y: 0.6 },
            colors: CONFETTI,
          });
          confetti({
            particleCount: 6,
            angle: 120,
            spread: 55,
            origin: { x: 1, y: 0.6 },
            colors: CONFETTI,
          });
          if (Date.now() < end) requestAnimationFrame(frame);
        })();
      });
    }
    const t = setTimeout(() => onDoneRef.current(), 4200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // The run id, because it is the only thing here that is unique per
    // celebration. /live advances its queue with slice(1), which promotes the
    // next finisher in the same commit — there is no null render in between —
    // so these deps are the only thing that re-arms the confetti and the
    // dismiss timer. name+timeMs looked unique enough and is not: two official
    // runs for one athlete can carry the same time, and then the second
    // finisher got a static overlay that sat there until somebody tapped it.
  }, [runId, name, timeMs]);

  return (
    <AnimatePresence>
      {name && (
        <motion.button
          key="celebration"
          ref={surfaceRef}
          onClick={onDone}
          // A full-screen takeover that neither announced itself nor took
          // focus: a screen reader user got a silent overlay they could not
          // find, over a page they could still tab through.
          role="dialog"
          aria-modal="true"
          aria-label={`${name} finished in ${formatTime(timeMs ?? 0)}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.15, ease: [0.23, 1, 0.32, 1] } }}
          className="fixed inset-0 z-50 grid place-items-center bg-background/85 pt-safe pb-safe backdrop-blur"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.85, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{
              opacity: 0,
              scale: 0.9,
              transition: { duration: 0.15, ease: [0.23, 1, 0.32, 1] },
            }}
            transition={{ type: "spring", stiffness: 220, damping: 18 }}
            className="nf-score mx-4 max-w-lg p-8 text-center shadow-2xl"
          >
            <div className="nf-mark text-mint">Finish</div>
            <div className="mt-2 nf-title text-4xl">{name}</div>
            <div className="mt-4 timer-digits text-6xl text-primary">{formatTime(timeMs ?? 0)}</div>
            {deltaMs != null && (
              <div className="mt-2 text-sm font-semibold">
                {deltaMs === 0 ? (
                  <span className="text-primary">New leader</span>
                ) : (
                  <span className="text-muted-foreground">+{formatTime(deltaMs)} off lead</span>
                )}
              </div>
            )}
            <div className="mt-6 text-label font-semibold text-muted-foreground">
              Tap to dismiss
            </div>
          </motion.div>
        </motion.button>
      )}
    </AnimatePresence>
  );
}
