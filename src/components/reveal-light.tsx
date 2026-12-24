import { useEffect, useRef, useState } from "react";
import type { LeakLight } from "@/lib/leak-light";
import { LEAK_REACH, type LightStep } from "@/lib/reveal-ladder";

/** Light behind a card is soft, so half the screen's pixels are plenty. */
const DPR = 1;

/**
 * The light behind the card on the stand.
 *
 * One canvas for the whole pack, mounted with the stand and idle between climbs,
 * so the first step of a build-up never waits for a shader.
 */
export function RevealLight({
  at,
  turned,
  flipMs,
}: {
  at: LightStep;
  turned: boolean;
  /** How long the card on the stand takes to turn. */
  flipMs: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lightRef = useRef<LeakLight | null>(null);
  const wakeRef = useRef<() => void>(() => undefined);
  const [drawn, setDrawn] = useState(false);
  const [plain, setPlain] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let live = true;
    let frame = 0;
    let last = 0;
    const draw = (now: number) => {
      frame = 0;
      const light = lightRef.current;
      if (!light) return;
      const w = Math.round(canvas.clientWidth * DPR);
      const h = Math.round(canvas.clientHeight * DPR);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      light.frame(last ? Math.min((now - last) / 1000, 0.05) : 1 / 60);
      last = now;
      if (light.dark) last = 0;
      else frame = requestAnimationFrame(draw);
    };
    wakeRef.current = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const lost = () => setPlain(true);
    canvas.addEventListener("webglcontextlost", lost);
    import("@/lib/leak-light")
      .then(({ createLeakLight }) => {
        if (!live) return;
        lightRef.current = createLeakLight(canvas);
        if (!lightRef.current) return setPlain(true);
        // Drawn once in the dark, so the shader is built before the first step.
        lightRef.current.frame(0);
        setDrawn(true);
      })
      // A dead spot in the garden, or a chunk a deploy has replaced.
      .catch(lost);
    return () => {
      live = false;
      canvas.removeEventListener("webglcontextlost", lost);
      cancelAnimationFrame(frame);
      lightRef.current?.stop();
      lightRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!drawn) return;
    if (!at) lightRef.current?.out();
    else if (turned) lightRef.current?.release(flipMs / 1000);
    else lightRef.current?.climb(at.step, at.colour);
    wakeRef.current();
  }, [at, turned, drawn, flipMs]);

  const reach = `${(-LEAK_REACH * 100).toFixed(0)}%`;
  return (
    <>
      <canvas
        ref={canvasRef}
        aria-hidden
        className="pointer-events-none absolute z-0"
        style={{
          left: reach,
          top: `${(-LEAK_REACH * (5 / 7) * 100).toFixed(2)}%`,
          width: `${(100 + LEAK_REACH * 200).toFixed(0)}%`,
          height: `${(100 + LEAK_REACH * (5 / 7) * 200).toFixed(2)}%`,
        }}
      />
      {plain && at && !turned && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-0 rounded-xl transition-shadow duration-200"
          style={{
            boxShadow: `0 0 ${16 + at.step * 14}px ${at.step * 4}px ${at.colour}`,
          }}
        />
      )}
    </>
  );
}
