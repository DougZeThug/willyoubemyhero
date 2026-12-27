import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ChevronLeft, ChevronRight, IdCard, Rotate3d } from "lucide-react";
import { ViewerFace, type ViewerCard } from "@/components/card-viewer";
import { PresentationMode } from "@/components/presentation-mode";
import { TierScope } from "@/components/tier-scope";
import { favouriteIdOf } from "@/components/viewer-cards";
import { ZoomPanFrame } from "@/components/zoom-pan-frame";
import { useCardGyro } from "@/hooks/use-card-gyro";
import { useBodyScrollLock, useModalSurface } from "@/hooks/use-modal-surface";
import type { useQuietStage } from "@/hooks/use-quiet-stage";
import { useSetName } from "@/hooks/use-secret-collections";
import { playFlip } from "@/lib/card-sfx";
import { formatDay } from "@/lib/format";
import { setSecretIntent } from "@/lib/secret-intent";
import { stepIndex } from "@/lib/zoom";

/**
 * One print, for somebody standing next to you.
 *
 * The viewer is for the person who owns the card: what it is, what it is worth, what to do
 * with it. This is the same card, in the same light and under the same gestures, with none of
 * that, because the phone is about to be turned round. The whole print fits whatever the
 * screen is, nothing on here asks anybody to do anything, and a tap clears the last of the
 * buttons away.
 *
 * Cleared is not gone. The controls are still there for a keyboard or a screen reader and
 * come back into sight the moment one of them has the focus.
 */
export function QuietStage({
  cards,
  index,
  onStep,
  onClose,
  onDetails,
}: {
  /** Only cards that are face up to this person. */
  cards: readonly ViewerCard[];
  index: number;
  onStep: (next: number) => void;
  onClose: () => void;
  /** To the card's own page, for whoever wants more than to look at it. */
  onDetails?: () => void;
}) {
  const card = cards[index] ?? null;
  const [bare, setBare] = useState(false);
  const { gyro } = useCardGyro();
  const surface = useModalSurface<HTMLDivElement>(!!card);
  useBodyScrollLock();

  // A new card always lands face up. Reset while rendering, so it never paints turned over.
  const [flipped, setFlipped] = useState(false);
  const [flippedFor, setFlippedFor] = useState(card?.id);
  if (flippedFor !== card?.id) {
    setFlippedFor(card?.id);
    setFlipped(false);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
      if (cards.length < 2) return;
      if (e.key === "ArrowLeft") onStep(stepIndex(index, cards.length, -1));
      if (e.key === "ArrowRight") onStep(stepIndex(index, cards.length, 1));
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [cards.length, index, onClose, onStep]);

  if (!card) return null;

  const go = (dir: -1 | 1) => {
    if (cards.length > 1) onStep(stepIndex(index, cards.length, dir));
  };
  const flip = () => {
    playFlip();
    setFlipped((on) => !on);
  };
  const beside = (dir: -1 | 1) => cards[stepIndex(index, cards.length, dir)]?.name ?? "";

  return (
    <TierScope
      ref={surface}
      accent={card.rarity.accent}
      edition={card.kind === "roster" ? card.edition : "standard"}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={card.name}
      data-testid="quiet-stage"
      data-bare={bare ? "" : undefined}
      className="nf-quiet"
    >
      <PresentationMode active />
      <div aria-hidden className="card-bg absolute inset-0" />
      {/* The dark round the card brings the buttons back, and clears them, like the card
          does. Not a control: everything it can do has a button of its own. */}
      <div aria-hidden className="absolute inset-0" onClick={() => setBare((on) => !on)} />

      <div className="nf-quiet-top nf-quiet-bar">
        <button type="button" onClick={onClose} className="nf-backlink">
          <ArrowLeft aria-hidden className="h-[18px] w-[18px]" />
          Back
        </button>
        {onDetails && (
          <button type="button" onClick={onDetails} className="nf-turn">
            <IdCard aria-hidden className="h-[18px] w-[18px]" />
            Details
          </button>
        )}
      </div>

      <div className="nf-quiet-card">
        <div aria-hidden className="nf-aura" />
        <ZoomPanFrame
          onSwipe={go}
          onVerticalSwipe={(dir) => {
            if (dir === 1) onClose();
          }}
          onTap={() => setBare((on) => !on)}
          note={<Caption card={card} />}
          tools={
            <>
              {cards.length > 1 && (
                <button
                  type="button"
                  className="nf-turn"
                  aria-label={`Previous: ${beside(-1)}`}
                  onClick={() => go(-1)}
                >
                  <ChevronLeft aria-hidden className="h-5 w-5" />
                </button>
              )}
              <button type="button" onClick={flip} aria-pressed={flipped} className="nf-turn">
                <Rotate3d aria-hidden className="h-[18px] w-[18px]" />
                {flipped ? "Front" : "Flip"}
              </button>
              {cards.length > 1 && (
                <button
                  type="button"
                  className="nf-turn"
                  aria-label={`Next: ${beside(1)}`}
                  onClick={() => go(1)}
                >
                  <ChevronRight aria-hidden className="h-5 w-5" />
                </button>
              )}
            </>
          }
        >
          {({ zoomed }) => (
            <ViewerFace
              card={card}
              flipped={flipped}
              onFlippedChange={setFlipped}
              still={zoomed}
              gyro={gyro}
            />
          )}
        </ZoomPanFrame>
      </div>
    </TierScope>
  );
}

/**
 * Where it is from and when it was pulled, under the print and never on it. Each half is left
 * out where nobody can vouch for it, and a card that knows neither has no caption.
 */
function Caption({ card }: { card: ViewerCard }) {
  const setName = useSetName();
  const set = card.kind === "roster" ? "Roster" : setName(card.collection);
  const day = card.kind === "secret" ? card.firstPulledOn : card.pulledOn;
  const pulled = day && formatDay(day) !== "—" ? `Pulled ${formatDay(day)}` : null;
  const line = [set, pulled].filter(Boolean).join(" · ");
  if (!line) return null;
  return <p className="nf-quiet-note nf-mark">{line}</p>;
}

/**
 * The stage a page opens over itself: whichever of `cards` its history entry is standing up.
 *
 * `cards` is everything that can be swiped to from there, in the order it was on the page.
 */
export function QuietDisplay({
  quiet,
  cards,
  onDetails,
}: {
  quiet: ReturnType<typeof useQuietStage>;
  cards: readonly ViewerCard[];
  onDetails?: (card: ViewerCard) => void;
}) {
  const { open, step, close } = quiet;
  const index = open ? cards.findIndex((card) => favouriteIdOf(card) === open.id) : -1;
  // Traded away from another phone while it stood here. The page behind is inert as long as
  // the stage is up, so a stage with nothing on it has to go.
  const lost = open !== null && index < 0;
  useEffect(() => {
    if (lost) close();
  }, [lost, close]);
  if (index < 0) return null;
  return (
    <QuietStage
      cards={cards}
      index={index}
      onStep={(next) => {
        const card = cards[next];
        if (card) step(favouriteIdOf(card));
      }}
      onClose={close}
      onDetails={
        onDetails &&
        (() => {
          const card = cards[index];
          if (card) onDetails(card);
        })
      }
    />
  );
}

/**
 * The same, from any page but the vault: there a card's details are a screen away.
 *
 * They take the stage's place in the history instead of standing on top of it, so one Back
 * from the details is the page the card was picked up from.
 */
export function QuietDisplayAway(props: {
  quiet: ReturnType<typeof useQuietStage>;
  cards: readonly ViewerCard[];
}) {
  const navigate = useNavigate();
  return (
    <QuietDisplay
      {...props}
      onDetails={(card) => {
        props.quiet.leave("keep");
        if (card.kind === "secret") {
          // The vault opens it. A secret has no address to be sent to.
          setSecretIntent(card.id);
          void navigate({ to: "/players", replace: true });
        } else {
          void navigate({
            to: "/players/$id",
            params: { id: card.id },
            search: { view: 1 },
            replace: true,
          });
        }
      }}
    />
  );
}
