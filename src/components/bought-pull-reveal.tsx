import { useState } from "react";
import { useModalSurface } from "@/hooks/use-modal-surface";
import { motion } from "motion/react";
import { HoloCard } from "@/components/holo-card";
import { SealedBack } from "@/components/pack-card-back";
import { RevealAmbience } from "@/components/reveal-ambience";
import { RevealLight } from "@/components/reveal-light";
import { SecretBackPanel } from "@/components/secret-back-panel";
import { useSecretRevealTurn } from "@/components/secret-reveal-turn";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { FACE_DOWN } from "@/lib/reveal-ladder";
import { secretFoil, secretFront } from "@/lib/secret-cards";
import { EASE_OUT } from "@/lib/motion";
import type { SecretCardView } from "@/lib/secret-cards";
import { secretTierStyle } from "@/lib/secret-rarity";
import { FLIP_MS } from "@/lib/stand-view";
import type { ImageUrlSet } from "@/lib/media";

/**
 * The card a purchase bought, turned over in front of you.
 *
 * The shop used to close a 150-dust purchase on "check your secrets", which is
 * the one way of getting a secret that never showed you the card — people went
 * hunting through the vault guessing which one was new. Every other route to a
 * secret (the daily pull, the streak rung) ends in a turn, so this one does too.
 *
 * Deliberately NOT a fifth phase of MilestoneReveal: that component's whole top
 * half is a flame counting a streak up, and a purchase has no streak to count.
 * What it shares — the face-down beat, the ambience, the tap-to-read back — is
 * shared by composition instead.
 */

export function BoughtPullReveal({
  card,
  duplicate,
  universalBack = null,
  onDone,
}: {
  card: SecretCardView;
  duplicate: boolean;
  /**
   * The event's shared back. Secret cards rarely carry one of their own, and
   * without this the turn lands on the generated text panel instead of art —
   * the same bug the milestone reveal was fixed for.
   */
  universalBack?: ImageUrlSet | string | null;
  onDone: () => void;
}) {
  const [flipped, setFlipped] = useState(false);
  const rarity = secretFoil(card.foil, card.borderFx, card.tier);
  const tier = secretTierStyle(card.tier);
  const reduced = usePrefersReducedMotion();
  const { revealed, landed, climb } = useSecretRevealTurn({ tier: card.tier, duplicate, rarity });
  /** What the card and the room are dressed in: nothing of its level before the turn. */
  const shown = revealed ? rarity : FACE_DOWN;

  // A user-dismissed full-screen dialog has to own focus while it is open —
  // role="dialog" alone still lets Tab fall through to the nav behind the
  // overlay, which is painted and reachable. The shared hook also hands focus
  // back to whatever opened this.
  const surfaceRef = useModalSurface<HTMLDivElement>();

  return (
    <div
      ref={surfaceRef}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 px-6 pt-safe pb-safe outline-none"
      data-testid="bought-pull-reveal"
      role="dialog"
      aria-modal="true"
      aria-label="Bought secret card"
    >
      <RevealAmbience
        rarity={shown}
        secret
        revealed={revealed}
        anticipating={!revealed}
        climb={climb}
      />

      <div className="relative z-10 text-center">
        <div className="text-label font-semibold text-muted-foreground">Bought pull</div>
        {/* A blank line until the card has turned, so its level is the card's to say and
            the card does not move when it does. */}
        <div
          className="mt-1 text-badge font-semibold"
          style={{ color: revealed ? tier.accent : undefined }}
        >
          {revealed ? tier.label : "\u00a0"}
        </div>
        {duplicate && (
          <div className="mt-1 text-meta text-muted-foreground">You already had this one</div>
        )}
      </div>

      <motion.div
        className="relative z-10 w-full max-w-[280px]"
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.35, ease: EASE_OUT }}
      >
        {!reduced && <RevealLight at={climb} turned={revealed} flipMs={FLIP_MS} />}
        <HoloCard
          frontUrl={secretFront(card)}
          backUrl={universalBack ?? card.backUrl}
          // Its name would tell a screen reader which card it is before anybody can see it.
          name={revealed ? card.name : "Your new card"}
          rarity={shown}
          tilt="hero"
          faceDown={!revealed}
          flipped={revealed ? flipped : false}
          onFlippedChange={revealed ? setFlipped : undefined}
          backContent={landed ? <SecretBackPanel card={card} rarity={rarity} /> : <SealedBack />}
        />
      </motion.div>

      <button onClick={onDone} className="neon-btn-sm relative z-10" data-testid="bought-pull-done">
        {duplicate ? "Another one for the pile" : "Nice"}
      </button>
    </div>
  );
}
