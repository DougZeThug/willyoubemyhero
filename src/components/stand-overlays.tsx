import type { ComponentProps, ReactNode } from "react";
import { motion, AnimatePresence, useIsPresent } from "motion/react";
import { StandDeck, StandEntrance } from "@/components/stand-entrance";
import { deckShade, type PackHandoff, type SlotRect } from "@/lib/pack-handoff";
import type { ImageUrlSet } from "@/lib/media";
import { SLAM_MS, type StandBeat } from "@/lib/stand-view";

/** How long the held light takes to let go. */
const BLOOM_MS = 280;

/**
 * Everything else on the page steps back for a secret once it is face up. Not before: a room
 * that went dark round a face-down card would have told you what it was.
 */
export function SecretScrim({ onSecret, reduced }: { onSecret: boolean; reduced: boolean }) {
  return (
    <AnimatePresence>
      {onSecret && (
        <motion.div
          aria-hidden
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.5 }}
          className="pointer-events-none fixed inset-0 z-0 bg-background/55"
        />
      )}
    </AnimatePresence>
  );
}

/**
 * The secret landing.
 *
 * White through the secret's own colour, up within a frame or two of the face arriving and then
 * slowly off it. No blackout before it: the scrim has the room dark by then, and black over the
 * card for a frame was seen as the screen dropping out, not as something to be brighter than.
 * This is the frame the whole sequence has been building to and it is allowed to be the
 * loudest thing the app does.
 */
export function SlamFlash({
  slam,
  reduced,
  accent,
}: {
  slam: boolean;
  reduced: boolean;
  /** The card's own colour, which the flash passes through on its way to white. */
  accent: string;
}) {
  return (
    <AnimatePresence>
      {slam && !reduced && (
        <motion.div
          aria-hidden
          className="pointer-events-none fixed inset-0 z-20"
          style={{
            background: `radial-gradient(70% 50% at 50% 44%, oklch(1 0 0 / 92%) 0%, ${accent} 42%, transparent 78%)`,
          }}
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, 0.95, 0] }}
          exit={{ opacity: 0 }}
          transition={{ duration: SLAM_MS / 1000, times: [0, 0.16, 1], ease: "easeOut" }}
        />
      )}
    </AnimatePresence>
  );
}

/**
 * One card's place on the stand, from being the next in the deck to being gone.
 *
 * On its way out it is a picture and nothing else: it lies over the next card for a third of a
 * second, and a tap there is meant for the card that is staying.
 */
export function StandMark({
  shaded,
  children,
  ...mark
}: Omit<ComponentProps<typeof motion.div>, "children"> & {
  /** It comes up out of the deck, where it was the darker for lying under another card. */
  shaded: boolean;
  children: ReactNode;
}) {
  const here = useIsPresent();
  return (
    <motion.div
      {...mark}
      inert={!here}
      aria-hidden={!here || undefined}
      className="absolute inset-0"
    >
      {children}
      {shaded && (
        <motion.div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-xl bg-black"
          initial={{ opacity: deckShade(1) }}
          animate={{ opacity: 0 }}
          transition={{ duration: 0.3, ease: "easeOut" }}
        />
      )}
    </motion.div>
  );
}

/**
 * What is left of the pack, waiting behind this card.
 *
 * A sibling that has to come *before* the card in the slot, so it is its own
 * piece rather than part of what follows it.
 */
export function DeckBehind({
  count,
  art,
  slot,
}: {
  count: number;
  art: ImageUrlSet | null;
  /** The stand's own measured box, or null before it has been measured. */
  slot: SlotRect | null;
}) {
  return <StandDeck count={count} art={art} width={slot?.width ?? 0} />;
}

/**
 * The things that sit over the card in its slot: the beat and the deck arriving.
 *
 * Siblings of the card and never children of it: whatever is animated in the
 * card's own subtree is in the 3D context it turns in.
 */
export function StandCardOverlays({
  beat,
  entry,
  landing,
  universalBack,
  onLanded,
}: {
  beat: StandBeat;
  entry: { from: PackHandoff; slot: SlotRect } | null;
  landing: boolean;
  universalBack: ImageUrlSet | null;
  onLanded: () => void;
}) {
  return (
    <>
      {/* The beat between "it's Bob" and "…in Gold".

          A black scrim rather than a brightness filter, and not an opacity on
          anything above the card either. `filter` is a grouping property — an
          element carrying one is flattened out of its 3D context and the flip
          stops being a rotation and becomes a squash (see .holo-turning in
          styles.css) — and `opacity` groups the same way. This composites the face at 60% and touches
          nothing the card is made of.

          `initial` at zero is load-bearing rather than taste:
          usePrefersReducedMotion answers false on the first client commit by
          design, so a stand mounting on an already-revealed card holds for one
          frame before the reduced pass cancels it. Ramping from nothing means
          that frame is invisible.

          pointer-events-none because the card underneath is tappable the
          instant it lands — its back is one tap away — and a hit test would
          otherwise find this instead. */}
      <AnimatePresence>
        {beat === "held" && (
          <motion.div
            aria-hidden
            data-testid="reveal-beat"
            className="pointer-events-none absolute inset-0 rounded-xl bg-black"
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.4 }}
            exit={{ opacity: 0 }}
            transition={{ duration: BLOOM_MS / 1000, ease: "easeOut" }}
          />
        )}
      </AnimatePresence>

      {/* The deck arriving, over the top of the card it is becoming. */}
      {entry && landing && (
        <StandEntrance
          from={entry.from}
          slot={entry.slot}
          art={universalBack}
          onLanded={onLanded}
        />
      )}
    </>
  );
}
