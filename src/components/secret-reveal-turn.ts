import { useEffect, useRef, useState } from "react";
import type { HoloCardProps } from "@/components/holo-card";
import { useLadder } from "@/hooks/use-ladder";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { useRevealFilm, type FilmAnswer } from "@/hooks/use-reveal-film";
import { celebrateSecret } from "@/lib/card-confetti";
import { cue, playReveal } from "@/lib/card-sfx";
import { FILM_TURN } from "@/lib/film-landing";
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
  /** The card's side of it: which way it lies, how it turns, and the taps afterwards. */
  turn: Pick<HoloCardProps, "faceDown" | "flipped" | "onFlippedChange" | "flipMs" | "shineDelayMs">;
  /** The card's introduction, for `RevealFilm`. */
  film: ReturnType<typeof useRevealFilm>;
};

/**
 * The reveal of a secret nobody has to tap: the light climbs to the card's level,
 * and the card turns itself onto its art. A first copy with an introduction plays that
 * in between, and lies face up when it is over.
 *
 * With reduced motion there is no climb to watch, so it is turned at once.
 */
export function useSecretRevealTurn({
  id,
  tier,
  duplicate,
  rarity,
  intro = null,
  enabled = true,
}: {
  id: string;
  tier: string;
  duplicate: boolean;
  rarity: Parameters<typeof celebrateSecret>[0];
  /** The address of its film, or null. It may still come in while the card waits. */
  intro?: string | null;
  /** False while something else still has the screen. */
  enabled?: boolean;
}): SecretTurn {
  const reduced = usePrefersReducedMotion();
  const [turned, setTurned] = useState<"by itself" | "by its film" | null>(null);
  const revealed = turned !== null;
  const [landed, setLanded] = useState(false);
  /** Null until somebody turns it by hand. */
  const [flipped, setFlipped] = useState<boolean | null>(null);
  const { steps, ms } = secretLadder(tier);
  const ladder = useLadder(steps, enabled && !revealed && !reduced, "secret");
  const film = useRevealFilm({ cardId: revealed || duplicate ? null : id, url: intro });
  const filmed = turned === "by its film";
  const { play } = film;
  const [filmOver, setFilmOver] = useState<FilmAnswer>(null);
  // Read when the card turns, which must not happen again because one of them changed.
  const cardRef = useRef({ duplicate, rarity });
  useEffect(() => {
    cardRef.current = { duplicate, rarity };
  });

  useEffect(() => {
    if (!enabled || revealed) return;
    if (reduced) {
      setTurned("by itself");
      return;
    }
    const climbed = async () => {
      const answer = await play({ onTurn: () => setTurned("by its film") });
      if (answer) setFilmOver(answer);
      else setTurned("by itself");
    };
    const t = setTimeout(() => void climbed(), ms);
    return () => clearTimeout(t);
  }, [enabled, revealed, reduced, ms, play]);

  useEffect(() => {
    if (turned !== "by itself") return;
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
  }, [turned]);

  // The film is off the card. Never a duplicate, and never the impact: that is a card
  // slamming down, and this one has been on screen for seconds.
  useEffect(() => {
    if (!filmOver) return;
    // One that ran to its end has only just finished on music of its own.
    if (filmOver === "cut") playReveal(SECRET_CHIME);
    setLanded(true);
    void celebrateSecret(cardRef.current.rarity);
  }, [filmOver]);

  return {
    revealed,
    landed,
    // The ladder keeps answering its last step, and the light draws until it is told to stop.
    climb: film.up || filmed ? null : ladder,
    turn: {
      faceDown: !revealed,
      flipped: flipped === true,
      onFlippedChange: revealed ? setFlipped : undefined,
      ...(filmed && flipped === null && FILM_TURN),
    },
    film,
  };
}
