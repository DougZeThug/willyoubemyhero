import { useEffect, useRef } from "react";
import { motion } from "motion/react";
import { HoloCard, NO_FLICK, NO_FLICK_GYRO, type HoloGestures } from "@/components/holo-card";
import { SealedBack } from "@/components/pack-card-back";
import { CardBackPanel } from "@/components/card-back-panel";
import { SecretBackPanel } from "@/components/secret-back-panel";
import type { StandParticipant } from "@/lib/stand-view";
import { rarityStyle, type Rarity } from "@/lib/card-rarity";
import { NEUTRAL_LIGHT, type LightStep } from "@/lib/reveal-ladder";
import type { Edition } from "@/lib/card-edition";
import type { CardUrls, ImageUrlSet } from "@/lib/media";
import { secretFront, type SecretCardView } from "@/lib/secret-cards";
import type { StatsBundle } from "@/lib/card-stats";
import { BEAT_MS, FACE_LANDS_AT, flipMsFor, type StandBeat } from "@/lib/stand-view";
import { cn } from "@/lib/utils";

const TAP_REFUSED: HoloGestures = { ...NO_FLICK, tapDisabled: true };

function gesturesFor(tapRefused: boolean, gyro: boolean): HoloGestures {
  if (tapRefused) return TAP_REFUSED;
  return gyro ? NO_FLICK_GYRO : NO_FLICK;
}

/**
 * The glow the card on the stand is wearing.
 *
 * `--seal-edge` is read by the `.secret-seal` keyframes in styles.css, which is
 * why this leaves the type system's beaten path — a custom property cannot be
 * expressed in CSSProperties.
 */
function standStyle(args: {
  climb: LightStep;
  onSecret: boolean;
  isRevealed: boolean;
  rarity: Rarity;
}): React.CSSProperties {
  const { climb, onSecret, isRevealed, rarity } = args;
  // Face down, the edge is the colour the light has climbed to and no more. It used
  // to be the card's own, which told you a mythic from across the garden.
  const style: Record<string, string> = { "--seal-edge": climb?.colour ?? NEUTRAL_LIGHT };
  if (climb && !isRevealed && !onSecret) {
    style.boxShadow = `0 0 0 2px ${climb.colour}`;
  } else if (onSecret && isRevealed) {
    style.boxShadow = `0 0 60px -10px ${rarity.border}`;
  }
  return style;
}

/**
 * What a face-down card is dressed in, whatever is on the other side of it.
 *
 * The bezel, the metal frame, the prism ring and the bloom are drawn on both faces,
 * so a card wearing its own would have given itself away before it was turned.
 */
const FACE_DOWN: Rarity = {
  ...rarityStyle("base"),
  label: "Face-down",
  border: "oklch(0.86 0.015 230 / 40%)",
};

/** How hard the card strains at each step, in degrees. */
const STRAIN = 3;

function faceClassName(args: {
  landing: boolean;
  onSecret: boolean;
  isRevealed: boolean;
  isDupe: boolean;
}) {
  const { landing, onSecret, isRevealed, isDupe } = args;
  return cn(
    "relative rounded-xl",
    // Mounted from the first frame so the front art decodes while
    // the deck is still in the air, and held behind `invisible`
    // rather than unmounted so the flip is warm the instant it
    // lands. `visibility: hidden` is not only paint: the card is
    // out of the accessibility tree, out of the tab order and not
    // hit-tested, so neither a thumb nor Playwright can reach a
    // card that is still travelling.
    landing && "invisible",
    // Only while sealed: a breathing ring on a card you are already
    // looking at is a notification badge, not anticipation. This
    // ring is the first thing that says "secret" — the pack's own
    // backs are identical, so the room going dark and the edge
    // starting to breathe are the whole reveal that one is here.
    onSecret && !isRevealed && "secret-seal",
    // A wink, not a parade. An upgraded copy is not a plain
    // duplicate and does not shimmer like one.
    onSecret && isRevealed && isDupe && "secret-dupe-shimmer",
  );
}

function frontUrlFor(args: {
  onSecret: boolean;
  secret: SecretCardView | null;
  ep: StandParticipant | null;
  cards: Record<string, CardUrls> | undefined;
}) {
  const { onSecret, secret, ep, cards } = args;
  if (onSecret) return secret ? secretFront(secret) : null;
  return cards?.[ep?.id ?? ""]?.front ?? null;
}

function backUrlFor(args: {
  showStats: boolean;
  onSecret: boolean;
  ep: StandParticipant | null;
  cards: Record<string, CardUrls> | undefined;
  universalBack: ImageUrlSet | null;
}) {
  const { showStats, onSecret, ep, cards, universalBack } = args;
  if (!showStats) return universalBack;
  return onSecret ? universalBack : (cards?.[ep?.id ?? ""]?.back ?? null);
}

function backContentFor(args: {
  showStats: boolean;
  onSecret: boolean;
  secret: SecretCardView | null;
  ep: StandParticipant | null;
  bundle: StatsBundle | null | undefined;
  rarity: Rarity;
  edition: Edition | null;
}) {
  const { showStats, onSecret, secret, ep, bundle, rarity, edition } = args;
  if (!showStats) return <SealedBack />;
  if (onSecret && secret) return <SecretBackPanel card={secret} rarity={rarity} />;
  if (ep) {
    return (
      <CardBackPanel ep={ep} bundle={bundle} rarity={rarity} edition={edition ?? "standard"} />
    );
  }
  return <SealedBack />;
}

/**
 * The card on the stand: its layout wrapper and the HoloCard inside it.
 *
 * Everything it needs comes in as a prop, because the keyed wrapper that mounts
 * and unmounts it, the gesture and the effects that drive the reveal all stay in
 * PackStand. This is the part that only ever draws.
 */
export function StandCardFace({
  slotId,
  shownIndex,
  onSecret,
  climb,
  reduced,
  landing,
  isRevealed,
  isDupe,
  tapRefused,
  gyro,
  showStats,
  beat,
  flipped,
  setFlipped,
  rarity,
  edition,
  secret,
  ep,
  name,
  cards,
  universalBack,
  bundle,
  onReveal,
}: {
  slotId: string;
  shownIndex: number;
  onSecret: boolean;
  /** The step the light behind it has climbed to, or null at rest. */
  climb: LightStep;
  reduced: boolean;
  landing: boolean;
  isRevealed: boolean;
  isDupe: boolean;
  tapRefused: boolean;
  /** Lean with the phone. The stand only says so once the card is its own to look at. */
  gyro: boolean;
  showStats: boolean;
  beat: StandBeat;
  flipped: boolean;
  setFlipped: (next: boolean) => void;
  rarity: Rarity;
  edition: Edition | null;
  secret: SecretCardView | null;
  ep: StandParticipant | null;
  name: string;
  cards: Record<string, CardUrls> | undefined;
  universalBack: ImageUrlSet | null;
  bundle: StatsBundle | null | undefined;
  onReveal: (i: number) => void;
}) {
  const step = isRevealed || reduced ? 0 : (climb?.step ?? 0);
  // Each step shoves the card from behind, a little harder than the last, to one
  // side and then the other. Played straight on the element: it is over in a quarter
  // of a second and nothing else needs to know.
  const strainRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (step === 0) return;
    const lean = (step % 2 ? 1 : -1) * (STRAIN + step * 1.6);
    const at = (y: number, turn: number) => ({
      transform: `perspective(900px) translateY(${y}px) rotateY(${turn}deg) rotateZ(${turn * 0.12}deg)`,
    });
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- jsdom has no animate
    strainRef.current?.animate?.([at(0, 0), at(-step * 1.5, lean), at(1, -lean * 0.35), at(0, 0)], {
      duration: 340,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    });
  }, [step]);

  return (
    <motion.div
      // The layout id is what carries this card into its column when the
      // sequence ends. On a wrapper, never on HoloCard itself, whose
      // subtree is preserve-3d and projects badly.
      layoutId={`pack-card-${slotId}`}
      animate={{ scale: 1 + step * 0.012 }}
      transition={{ type: "spring", stiffness: 420, damping: 22 }}
      className={faceClassName({ landing, onSecret, isRevealed, isDupe })}
      style={standStyle({ climb, onSecret, isRevealed, rarity })}
    >
      <div ref={strainRef}>
        <HoloCard
          edition={isRevealed ? (edition ?? "standard") : "standard"}
          // Mounted while the card is still face-down, so the art is
          // decoded before the turn rather than during it. The front face
          // is backface-hidden and explicitly `invisible` until the flip
          // passes edge-on, so nothing shows through early.
          frontUrl={frontUrlFor({ onSecret, secret, ep, cards })}
          backUrl={backUrlFor({ showStats, onSecret, ep, cards, universalBack })}
          name={isRevealed ? name : "Your next card"}
          rarity={isRevealed ? rarity : FACE_DOWN}
          tilt="hero"
          flipMs={flipMsFor(onSecret)}
          // A held pull sweeps when it blooms rather than when it
          // lands: fired under the scrim, the sweep would be spent on
          // a card nobody can see.
          shineDelayMs={
            beat === "none" ? undefined : Math.round(flipMsFor(onSecret) * FACE_LANDS_AT) + BEAT_MS
          }
          faceDown={!isRevealed}
          flipped={isRevealed ? flipped : false}
          onFlippedChange={isRevealed ? setFlipped : undefined}
          backContent={backContentFor({
            showStats,
            onSecret,
            secret,
            ep,
            bundle,
            rarity,
            edition,
          })}
          // A card still face-down owns its tap: turning it has to run the
          // ceremony, not just rotate quietly. Handing the tap back once
          // revealed is what re-arms HoloCard's own flip, so examining the
          // back needs no code here.
          //
          // Dropped during the hold, while the automatic run owns the
          // sequence, and while the card before this one is still being
          // revealed. A card holds face-down for 900ms (1600ms for a
          // secret) before it turns, and every tap in that window used to
          // start another ceremony over the same card.
          onClick={isRevealed || tapRefused ? undefined : () => onReveal(shownIndex)}
          // And refused rather than merely unhandled. Without this a tap
          // in those windows falls through to HoloCard's own flip and
          // turns a face-down card to its sealed back — the card would
          // answer, just not with the thing it offered.
          //
          // A horizontal throw is the stand's own gesture now — it means
          // "next card", read by the wrapper above — so the card must not
          // also answer to it. Same split as the player detail page.
          gestures={gesturesFor(tapRefused, gyro)}
        />
      </div>
    </motion.div>
  );
}
