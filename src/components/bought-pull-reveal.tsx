import { useRef } from "react";
import { useModalSurface } from "@/hooks/use-modal-surface";
import { motion } from "motion/react";
import { HoloCard } from "@/components/holo-card";
import { SealedBack } from "@/components/pack-card-back";
import { RevealAmbience } from "@/components/reveal-ambience";
import { RevealDone } from "@/components/reveal-done";
import { RevealFilm } from "@/components/reveal-film";
import { RevealLight } from "@/components/reveal-light";
import { RevealRoom } from "@/components/reveal-room";
import { SecretBackPanel } from "@/components/secret-back-panel";
import { useSecretRevealTurn } from "@/components/secret-reveal-turn";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { FACE_DOWN } from "@/lib/reveal-ladder";
import { secretFoil, secretFront } from "@/lib/secret-cards";
import { EASE_OUT } from "@/lib/motion";
import type { OwnedSecret, SecretCardView } from "@/lib/secret-cards";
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
  mark = "Bought pull",
  label = "Bought secret card",
  onDone,
}: {
  /** With its introduction, when it has one: the shop reads the card out of the vault. */
  card: SecretCardView & Pick<OwnedSecret, "intro">;
  duplicate: boolean;
  /**
   * The event's shared back. Secret cards rarely carry one of their own, and
   * without this the turn lands on the generated text panel instead of art —
   * the same bug the milestone reveal was fixed for.
   */
  universalBack?: ImageUrlSet | string | null;
  /** Over the card, and what a screen reader calls the room: how this one was come by. */
  mark?: string;
  label?: string;
  onDone: () => void;
}) {
  const rarity = secretFoil(card.foil, card.borderFx, card.tier);
  const tier = secretTierStyle(card.tier);
  const reduced = usePrefersReducedMotion();
  const reveal = useSecretRevealTurn({
    id: card.id,
    art: card.artUrl,
    tier: card.tier,
    duplicate,
    rarity,
    intro: card.intro,
  });
  const { revealed, landed, climb, turn, film } = reveal;
  const boxRef = useRef<HTMLDivElement>(null);
  /** What the card and the room are dressed in: nothing of its level before the turn. */
  const shown = revealed ? rarity : FACE_DOWN;

  // A user-dismissed full-screen dialog has to own focus while it is open —
  // role="dialog" alone still lets Tab fall through to the nav behind the
  // overlay, which is painted and reachable. The shared hook also hands focus
  // back to whatever opened this.
  const surfaceRef = useModalSurface<HTMLDivElement>();

  return (
    <>
      <RevealRoom
        ref={surfaceRef}
        modal
        testId="bought-pull-reveal"
        label={label}
        tint={landed ? rarity.accent : null}
        ambience={
          <RevealAmbience
            rarity={shown}
            secret
            revealed={revealed}
            anticipating={!revealed}
            climb={climb}
          />
        }
        head={
          <>
            <p className="nf-mark">{mark}</p>
            <h2 className="nf-title mt-1">{landed ? card.name : "Who's inside?"}</h2>
            {/* A blank line until the card has turned, so its level is the card's to say and
                the card does not move when it does. */}
            <p
              className="mt-1 text-badge font-semibold"
              style={{ color: revealed ? tier.accent : undefined }}
            >
              {revealed ? tier.label : "\u00a0"}
              {landed && duplicate && (
                <span className="text-muted-foreground"> · You already had this one</span>
              )}
            </p>
          </>
        }
        foot={
          <RevealDone
            turn={reveal}
            duplicate={duplicate}
            onDone={onDone}
            testId="bought-pull-done"
          />
        }
      >
        <motion.div
          ref={boxRef}
          className="relative w-full"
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
            {...turn}
            backContent={landed ? <SecretBackPanel card={card} rarity={rarity} /> : <SealedBack />}
          />
        </motion.div>
      </RevealRoom>
      <RevealFilm film={film} target={boxRef} glow={reveal.glow} />
    </>
  );
}
