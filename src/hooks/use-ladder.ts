import { useEffect, useState } from "react";
import { playLadderStep } from "@/lib/card-sfx";
import { stepAt, type Ladder, type LightStep } from "@/lib/reveal-ladder";

/**
 * Plays a card's build-up: which step it is on, and the sound of each one landing.
 *
 * Apart from the drawing, because the card, the room and the light behind the card
 * all move on the same step, and a browser without WebGL2 still gets the first two.
 *
 * `steps` must keep its identity while one card is on the stand: a new one starts
 * the climb again.
 */
export function useLadder(
  steps: Ladder["steps"] | null,
  climbing: boolean,
  cardKey: string,
): LightStep {
  const [at, setAt] = useState<(NonNullable<LightStep> & { card: string }) | null>(null);

  useEffect(() => {
    if (!climbing || !steps) return;
    const timers = steps.map((colour, i) =>
      setTimeout(() => {
        setAt({ step: i + 1, colour, card: cardKey });
        playLadderStep(i + 1);
      }, stepAt(i)),
    );
    return () => timers.forEach(clearTimeout);
  }, [climbing, steps, cardKey]);

  // Read through the card it was said about, so the next card starts dark.
  return at?.card === cardKey ? at : null;
}
