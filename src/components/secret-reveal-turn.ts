import { useEffect, useRef, useState } from "react";
import { useLadder } from "@/hooks/use-ladder";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { celebrateSecret } from "@/lib/card-confetti";
import { cue, playReveal } from "@/lib/card-sfx";
import { prefersReducedMotionNow } from "@/lib/motion";
import { secretLadder, type LightStep } from "@/lib/reveal-ladder";
import { SECRET_CHIME, SECRET_DUPE_CHIME } from "@/lib/secret-cards";
import { FACE_LANDS_AT, FLIP_MS } from "@/lib/stand-view";

export type SecretTurn = {
  /** The card has been turned over. */
  revealed: boolean;
  /** And its face has arrived, so its back is out of sight and may change. */
  landed: boolean;
  /** The step the light behind it has climbed to, or null at rest. */
  climb: LightStep;
};

/**
 * The reveal of a secret nobody has to tap: the light climbs to the card's level,
 * and the card turns itself onto its art.
 *
 * With reduced motion there is no climb to watch, so it is turned at once.
 */
export function useSecretRevealTurn({
  tier,
  duplicate,
  rarity,
  enabled = true,
}: {
  tier: string;
  duplicate: boolean;
  rarity: Parameters<typeof celebrateSecret>[0];
  /** False while something else still has the screen. */
  enabled?: boolean;
}): SecretTurn {
  const reduced = usePrefersReducedMotion();
  const [revealed, setRevealed] = useState(false);
  const [landed, setLanded] = useState(false);
  const { steps, ms } = secretLadder(tier);
  const climb = useLadder(steps, enabled && !revealed && !reduced, "secret");
  // Read when the card turns, which must not happen again because one of them changed.
  const cardRef = useRef({ duplicate, rarity });
  useEffect(() => {
    cardRef.current = { duplicate, rarity };
  });

  useEffect(() => {
    if (!enabled || revealed) return;
    if (reduced) {
      setRevealed(true);
      return;
    }
    const t = setTimeout(() => setRevealed(true), ms);
    return () => clearTimeout(t);
  }, [enabled, revealed, reduced, ms]);

  useEffect(() => {
    if (!revealed) return;
    const card = cardRef.current;
    cue("secretImpact");
    playReveal(card.duplicate ? SECRET_DUPE_CHIME : SECRET_CHIME);
    const land = () => {
      setLanded(true);
      // A duplicate is still yours, but it does not get the cannon.
      if (!card.duplicate) void celebrateSecret(card.rarity);
    };
    if (prefersReducedMotionNow()) {
      land();
      return;
    }
    const t = setTimeout(land, FLIP_MS * FACE_LANDS_AT);
    return () => clearTimeout(t);
  }, [revealed]);

  return { revealed, landed, climb };
}
