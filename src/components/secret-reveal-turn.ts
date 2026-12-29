import { useCallback, useEffect, useRef, useState } from "react";
import type { HoloCardProps } from "@/components/holo-card";
import { useLadder } from "@/hooks/use-ladder";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { useRevealFilm, type FilmAnswer } from "@/hooks/use-reveal-film";
import { celebrateSecret } from "@/lib/card-confetti";
import { cue, playReveal } from "@/lib/card-sfx";
import { preloadCard } from "@/lib/preload";
import { FILM_TURN } from "@/lib/film-landing";
import { prefersReducedMotionNow } from "@/lib/motion";
import { secretLadder, type LightStep } from "@/lib/reveal-ladder";
import { SECRET_CHIME, SECRET_DUPE_CHIME } from "@/lib/secret-cards";
import { FACE_LANDS_AT, FLIP_MS } from "@/lib/stand-view";

/** How long a face has to have been up before a tap can mean that it was seen. */
const SEEN_MS = 400;
/** And how long an empty one, with its picture still on the way, before nobody waits for it. */
const ART_WAIT_MS = 5_000;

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
  /** What the light behind it climbs to, for the same. */
  glow: string | undefined;
  /** Straight to the turn, or to the film before it. Null once either has begun. */
  hurry: (() => void) | null;
  /** The face, picture and all, has been up for a moment: putting the card away loses nothing. */
  seen: boolean;
};

/**
 * The reveal of a secret nobody has to tap: the light climbs to the card's level,
 * and the card turns itself onto its art. A first copy with an introduction plays that
 * in between, and lies face up when it is over.
 *
 * With reduced motion there is no climb to watch, so it is turned at once. And nobody has to
 * watch it either: `hurry` goes straight to what comes after it. It may be called before
 * `enabled`, and then nothing is left to wait for once it is.
 */
export function useSecretRevealTurn({
  id,
  art,
  tier,
  duplicate,
  rarity,
  intro = null,
  enabled = true,
}: {
  id: string;
  /** The picture on its face, or null where it has none. */
  art: string | null;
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
  const [seen, setSeen] = useState(false);
  const [hurried, setHurried] = useState(false);
  /** Null until somebody turns it by hand. */
  const [flipped, setFlipped] = useState<boolean | null>(null);
  const { steps, ms } = secretLadder(tier);
  const ladder = useLadder(steps, enabled && !revealed && !reduced && !hurried, "secret");
  const film = useRevealFilm({ cardId: revealed || duplicate ? null : id, url: intro });
  const filmed = turned === "by its film";
  const { play } = film;
  const [filmOver, setFilmOver] = useState<FilmAnswer>(null);
  // Read when the card turns, which must not happen again because one of them changed.
  const cardRef = useRef({ duplicate, rarity });
  useEffect(() => {
    cardRef.current = { duplicate, rarity };
  });

  // Once and never again: a second `play` while the first is waiting for its film answers that
  // there is none, and the card would turn over with the film still to come.
  const asked = useRef(false);
  useEffect(() => {
    if (!enabled || revealed || asked.current) return;
    if (reduced) {
      setTurned("by itself");
      return;
    }
    const climbed = async () => {
      asked.current = true;
      const answer = await play({ onTurn: () => setTurned("by its film") });
      if (answer) setFilmOver(answer);
      else setTurned("by itself");
    };
    const t = setTimeout(() => void climbed(), hurried ? 0 : ms);
    return () => clearTimeout(t);
  }, [enabled, revealed, reduced, hurried, ms, play]);

  const [drawn, setDrawn] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    // Here or not coming: a broken picture holds nobody up either.
    void preloadCard(art).then(() => !gone && setDrawn(art));
    return () => void (gone = true);
  }, [art]);
  const arrived = drawn === art;
  useEffect(() => {
    if (!landed) return;
    const t = setTimeout(() => setSeen(true), arrived ? SEEN_MS : ART_WAIT_MS);
    return () => clearTimeout(t);
  }, [landed, arrived]);

  // Somebody who hurries can have the film up within the same double tap, and its skip under the
  // second half of it.
  const { up: filmUp, layer } = film;
  const upSince = useRef(0);
  useEffect(() => {
    if (filmUp) upSince.current = performance.now();
  }, [filmUp]);
  const skip = layer?.onSkip;
  const onSkip = useCallback(() => {
    if (hurried && performance.now() - upSince.current < SEEN_MS) return;
    skip?.();
  }, [hurried, skip]);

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
    // Nor on paper that is falling already.
    if (filmOver !== "feted") void celebrateSecret(cardRef.current.rarity);
  }, [filmOver]);

  const hurryUp = useCallback(() => setHurried(true), []);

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
    film: { ...film, layer: layer && { ...layer, onSkip } },
    glow: steps.at(-1),
    hurry: revealed || hurried || film.up ? null : hurryUp,
    seen,
  };
}
