import { useEffect, useRef, useState } from "react";
import { useModalSurface } from "@/hooks/use-modal-surface";
import { motion } from "motion/react";
import { Flame } from "lucide-react";
import { HoloCard } from "@/components/holo-card";
import { SealedBack } from "@/components/pack-card-back";
import { RevealAmbience } from "@/components/reveal-ambience";
import { RevealFilm } from "@/components/reveal-film";
import { RevealLight } from "@/components/reveal-light";
import { SecretBackPanel } from "@/components/secret-back-panel";
import { useCountUp } from "@/hooks/use-count-up";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { prefersReducedMotionNow } from "@/lib/motion";
import { useSecretRevealTurn } from "@/components/secret-reveal-turn";
import { playSecretRiser } from "@/lib/card-sfx";
import { FACE_DOWN } from "@/lib/reveal-ladder";
import { secretFoil, secretFront } from "@/lib/secret-cards";
import { EASE_OUT } from "@/lib/motion";
import type { SecretCardView } from "@/lib/secret-cards";
import { secretTierFloorLabel, secretTierStyle, type SecretTier } from "@/lib/secret-rarity";
import { FLIP_MS } from "@/lib/stand-view";
import type { ImageUrlSet } from "@/lib/media";
import { cn } from "@/lib/utils";

/**
 * The milestone payoff: a flame that counts the days up, then the card it bought.
 *
 * Standalone rather than a fifth slot in stand-phase.ts. That machine's whole
 * thesis is that its phases stay exhaustible in a test, and a claim can fire from
 * the summary long after the stand has been torn down — the two have no shared
 * geometry to justify sharing a state machine.
 *
 * Mounted by the route as a SIBLING of the scene, never wrapping it: the stage
 * behind this uses backdrop-filter, which is a grouping property and flattens
 * every 3D transform inside it.
 */

const FLARE_MS = 1100;
const COUNT_MS = 900;

type Phase = "flare" | "card";

export function MilestoneReveal({
  milestone,
  streak,
  card,
  tierFloor,
  duplicate,
  film: intro,
  universalBack = null,
  onDone,
}: {
  milestone: number;
  streak: number;
  card: SecretCardView;
  /** What this rung guaranteed. Null on day 3, which promises nothing. */
  tierFloor: SecretTier | null;
  duplicate: boolean;
  /**
   * The card's introduction, out of the caller's own copy of this person's collection.
   * It is not on `card`, and it comes in a moment later than the card does.
   */
  film?: string;
  /**
   * The event's shared card back, same as the pack stand uses. Secret cards
   * almost never carry a back of their own, so `card.backUrl` alone left the
   * reveal turning onto the generated text panel instead of the artwork.
   */
  universalBack?: ImageUrlSet | string | null;
  onDone: () => void;
}) {
  // Still the hook for anything that only affects how a frame is drawn: it
  // settles a tick later, which is invisible there.
  const reduced = usePrefersReducedMotion();
  const [phase, setPhase] = useState<Phase>("flare");
  const rarity = secretFoil(card.foil, card.borderFx, card.tier);
  const days = useCountUp(phase === "flare" ? streak : null, COUNT_MS);
  // The card lands face-down and turns onto its ART. Afterwards a tap turns it to the
  // stats panel and back, exactly like the daily pull.
  const { revealed, landed, climb, turn, film } = useSecretRevealTurn({
    id: card.id,
    tier: card.tier,
    duplicate,
    rarity,
    intro,
    enabled: phase === "card",
  });
  const boxRef = useRef<HTMLDivElement>(null);
  /** What the card and the room are dressed in: nothing of its level before the turn. */
  const shown = revealed ? rarity : FACE_DOWN;

  // Driven by timeouts rather than motion callbacks, for the same reason
  // pack-ceremony.ts is: motion does not tick under jsdom, and a ceremony nobody
  // can test is one that breaks quietly.
  useEffect(() => {
    if (phase !== "flare") return;
    // Straight to the card. The flare is pure flourish, and a count-up nobody
    // asked to watch is the exact thing that setting turns off.
    if (prefersReducedMotionNow()) {
      setPhase("card");
      return;
    }
    playSecretRiser(1);
    const t = setTimeout(() => setPhase("card"), FLARE_MS);
    return () => clearTimeout(t);
  }, [phase]);

  // Same as BoughtPullReveal: role="dialog" alone still lets Tab fall through to
  // the nav behind the overlay, so the shared hook takes focus, keeps Tab inside
  // and gives it back on close. The inert half is already wired by the caller
  // (players.pack.tsx).
  const surfaceRef = useModalSurface<HTMLDivElement>();

  return (
    <div
      ref={surfaceRef}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 px-6 pt-safe pb-safe outline-none"
      data-testid="milestone-reveal"
      role="dialog"
      aria-modal="true"
      aria-label={`Day ${milestone} streak reward`}
    >
      <RevealAmbience
        rarity={shown}
        secret
        revealed={revealed}
        anticipating={!revealed}
        climb={climb}
      />

      <div className="relative z-10 text-center">
        <div className="text-label font-semibold text-muted-foreground">Streak reward</div>
        <div className="mt-1 flex items-center justify-center gap-2">
          <Flame
            aria-hidden
            className="h-7 w-7"
            style={
              {
                color: "oklch(0.82 0.19 85)",
                "--flame-edge": "oklch(0.82 0.19 85 / 55%)",
              } as React.CSSProperties
            }
          />
          <span
            className="font-display text-4xl font-black leading-none"
            style={{ color: "oklch(0.82 0.19 85)" }}
          >
            {/* The hook eases through floats; only whole days mean anything. */}
            {phase === "flare" ? Math.round(days ?? 0) : milestone}
          </span>
        </div>
        <div className="mt-1 text-label font-semibold">{milestone} days in a row</div>
        {/* What the run bought, printed next to the days that bought it. Not
            secretTierCaption: that prints the base pull rate, and under a card
            this rung guaranteed, "3.5%" is the odds of the thing that did
            not happen. */}
        {tierFloor && (
          <div
            className="mt-1 text-badge font-semibold"
            style={{ color: secretTierStyle(tierFloor).accent }}
          >
            {secretTierFloorLabel(tierFloor)}
          </div>
        )}
      </div>

      {phase === "card" && (
        <motion.div
          ref={boxRef}
          className="relative z-10 w-full max-w-[280px]"
          initial={reduced ? false : { opacity: 0, scale: 0.9 }}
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
      )}

      {/* Out while a film is due, or somebody would press it and lose both. */}
      <button
        onClick={onDone}
        className={cn("neon-btn-sm relative z-10", film.expected && "invisible")}
        data-testid="milestone-done"
      >
        {duplicate ? "Another one for the pile" : "Nice"}
      </button>
      <RevealFilm film={film} target={boxRef} />
    </div>
  );
}
