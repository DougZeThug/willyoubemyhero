import { useCallback, useEffect, useState, type ReactNode, type Ref } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  IdCard,
  Pencil,
  Rotate3d,
  type LucideIcon,
} from "lucide-react";
import { ViewerFace, type ViewerCard } from "@/components/card-viewer";
import { CardNote, NoteToggle } from "@/components/edition-note";
import { PresentationMode } from "@/components/presentation-mode";
import { PrintImage } from "@/components/print-image";
import { TierScope } from "@/components/tier-scope";
import { favouriteIdOf } from "@/components/viewer-cards";
import { ZoomPanFrame } from "@/components/zoom-pan-frame";
import { useCardGyro } from "@/hooks/use-card-gyro";
import { useFocusBack } from "@/hooks/use-focus-back";
import { useBodyScrollLock, useModalSurface } from "@/hooks/use-modal-surface";
import type { useQuietStage } from "@/hooks/use-quiet-stage";
import { useCardLabels, useSetName } from "@/hooks/use-secret-collections";
import { playFlip } from "@/lib/card-sfx";
import { formatDay } from "@/lib/format";
import { setSecretIntent } from "@/lib/secret-intent";
import { stepIndex } from "@/lib/zoom";

/** What the Showcase puts round the print, on top of what a single card has. */
export type ShowcaseParts = {
  /** What its owner calls the three together. Empty for the most part, and then not there. */
  line: string;
  /** Choosing what stands here. Left out while there is nothing to choose from. */
  onEdit?: () => void;
  /** In place of a print, while there is none to show. */
  empty: ReactNode;
  /** The sheet those are chosen on, drawn into the stage: outside it, it would be under it. */
  editor: (surface: HTMLElement | null) => ReactNode;
  /** That sheet is up, so the stage is not to be reached and does not answer the keys. */
  covered: boolean;
};

/**
 * One print, for somebody standing next to you.
 *
 * The viewer is for the person who owns the card: what it is, what it is worth, what to do
 * with it. This is the same card, in the same light and under the same gestures, with none of
 * that, because the phone is about to be turned round. The whole print fits whatever the
 * screen is, nothing on here asks anybody to do anything, and a tap clears the last of the
 * buttons away.
 *
 * It starts clean. A note somebody left with the card is for its owner to bring out, one card at
 * a time: the next card and the next time start without it again.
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
  showcase,
}: {
  /** Only cards that are face up to this person. */
  cards: readonly ViewerCard[];
  index: number;
  onStep: (next: number) => void;
  onClose: () => void;
  /** To the card's own page, for whoever wants more than to look at it. */
  onDetails?: () => void;
  showcase?: ShowcaseParts;
}) {
  const card = cards[index] ?? null;
  const [bare, setBare] = useState(false);
  // Reset while rendering, like the flip below, so no card is ever painted with a note its
  // owner brought out for another one, and none has it still out when they come back to it.
  const cardId = card ? favouriteIdOf(card) : null;
  const [note, setNote] = useState({ card: cardId, shown: false });
  if (note.card !== cardId) setNote({ card: cardId, shown: false });
  const covered = showcase?.covered ?? false;
  // As state, because the sheet over it is portalled into it: see CardViewer's menu.
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  useStageKeys({ index, count: cards.length, off: covered, onStep, onClose });
  const editButton = useFocusBack(covered);

  if (!card && !showcase) return null;

  const toggleBare = () => setBare((on) => !on);
  return (
    <Surface card={card} showcase={!!showcase} bare={bare && !!card} onNode={setSurface}>
      <PresentationMode active />
      <div aria-hidden className="card-bg absolute inset-0" />
      {/* The dark round the card brings the buttons back, and clears them, like the card
          does. Not a control: everything it can do has a button of its own. */}
      <div aria-hidden className="absolute inset-0" onClick={toggleBare} />
      {/* Which one this is, for whoever turned to it by ear. */}
      <p aria-live="polite" className="sr-only">
        {card && cards.length > 1 && `Card ${index + 1} of ${cards.length}, ${card.name}`}
      </p>

      <div inert={covered} className="nf-quiet-top nf-quiet-bar">
        <button type="button" onClick={onClose} className="nf-backlink">
          <ArrowLeft aria-hidden className="h-[18px] w-[18px]" />
          Back
        </button>
        {cardId && (
          <NoteToggle
            id={cardId}
            shown={note.shown}
            onToggle={() => setNote({ card: cardId, shown: !note.shown })}
          />
        )}
        {onDetails && <TopButton icon={IdCard} label="Details" onClick={onDetails} />}
        {showcase?.onEdit && (
          <TopButton ref={editButton} icon={Pencil} label="Edit" onClick={showcase.onEdit} />
        )}
      </div>

      {card ? (
        <Print
          card={card}
          cards={cards}
          index={index}
          onStep={onStep}
          onClose={onClose}
          covered={covered}
          tap={{ label: bare ? "Show controls" : "Hide controls", run: toggleBare }}
          strip={!!showcase}
          line={showcase?.line}
          noted={note.shown && note.card === cardId}
        />
      ) : (
        showcase?.empty
      )}
      {showcase?.editor(surface)}
    </Surface>
  );
}

/** Escape puts it away and the arrows turn to the next one, while nothing lies over it. */
function useStageKeys({
  index,
  count,
  off,
  onStep,
  onClose,
}: {
  index: number;
  count: number;
  off: boolean;
  onStep: (next: number) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (off) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
      if (count < 2) return;
      if (e.key === "ArrowLeft") onStep(stepIndex(index, count, -1));
      if (e.key === "ArrowRight") onStep(stepIndex(index, count, 1));
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [count, index, off, onClose, onStep]);
}

/** The room it is all in, which has the screen and the keyboard to itself. */
function Surface({
  card,
  showcase,
  bare,
  onNode,
  children,
}: {
  card: ViewerCard | null;
  showcase: boolean;
  bare: boolean;
  onNode: (node: HTMLDivElement | null) => void;
  children: ReactNode;
}) {
  const surfaceRef = useModalSurface<HTMLDivElement>();
  const take = useCallback(
    (node: HTMLDivElement | null) => {
      surfaceRef.current = node;
      onNode(node);
    },
    [surfaceRef, onNode],
  );
  useBodyScrollLock();
  return (
    <TierScope
      ref={take}
      accent={card?.rarity.accent ?? "var(--gold)"}
      edition={card?.kind === "roster" ? card.edition : "standard"}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={showcase ? "Showcase" : card?.name}
      data-testid="quiet-stage"
      data-bare={bare ? "" : undefined}
      data-showcase={showcase ? "" : undefined}
      className="nf-quiet"
    >
      {children}
    </TierScope>
  );
}

const filed = (card: ViewerCard) => ({
  id: card.id,
  name: card.name,
  collection: card.kind === "secret" ? card.collection : undefined,
});

function Print({
  card,
  cards,
  index,
  onStep,
  onClose,
  covered,
  tap,
  strip,
  line,
  noted,
}: {
  card: ViewerCard;
  cards: readonly ViewerCard[];
  index: number;
  onStep: (next: number) => void;
  onClose: () => void;
  covered: boolean;
  tap: { label: string; run: () => void };
  /** The others small underneath, for a display that is a few cards and not a whole pack. */
  strip: boolean;
  /** What stands over the caption, about the display and not about this one card. */
  line?: string;
  /** Its owner has brought its note out. */
  noted: boolean;
}) {
  const { gyro } = useCardGyro();

  // A new card always lands face up. Reset while rendering, so it never paints turned over.
  const [flipped, setFlipped] = useState(false);
  const [flippedFor, setFlippedFor] = useState(card.id);
  if (flippedFor !== card.id) {
    setFlippedFor(card.id);
    setFlipped(false);
  }
  const flip = () => {
    playFlip();
    setFlipped((on) => !on);
  };

  const alone = cards.length < 2;
  const labelOf = useCardLabels(cards.map(filed));
  const go = (dir: -1 | 1) => {
    if (!alone) onStep(stepIndex(index, cards.length, dir));
  };
  const beside = (dir: -1 | 1) => {
    const next = alone ? undefined : cards[stepIndex(index, cards.length, dir)];
    return next ? labelOf(next) : null;
  };

  return (
    <div inert={covered} className="nf-quiet-card">
      <div aria-hidden className="nf-aura" />
      <ZoomPanFrame
        subject={card.id}
        onSwipe={go}
        onVerticalSwipe={(dir) => {
          if (dir === 1) onClose();
        }}
        onTap={tap.run}
        note={
          <>
            <div className="nf-under">
              {line && !alone && <p className="nf-trio">{line}</p>}
              {/* Read out when it comes, because the button that brought it is up in the bar. */}
              <div aria-live="polite">{noted && <CardNote id={favouriteIdOf(card)} />}</div>
            </div>
            <Caption card={card} />
          </>
        }
        foot={
          strip && !alone && <Strip cards={cards} index={index} onStep={onStep} labelOf={labelOf} />
        }
        tools={
          <PrintTools
            before={beside(-1)}
            after={beside(1)}
            onGo={go}
            flipped={flipped}
            onFlip={flip}
          />
        }
      >
        {({ zoomed }) => (
          <ViewerFace
            card={card}
            flipped={flipped}
            onFlippedChange={setFlipped}
            still={zoomed || covered}
            gyro={gyro}
            tap={tap}
          />
        )}
      </ZoomPanFrame>
    </div>
  );
}

function TopButton({
  icon: Icon,
  label,
  onClick,
  ref,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button ref={ref} type="button" onClick={onClick} className="nf-turn">
      <Icon aria-hidden className="h-[18px] w-[18px]" />
      {label}
    </button>
  );
}

/** Over to the next one, and over to its back. */
function PrintTools({
  before,
  after,
  onGo,
  flipped,
  onFlip,
}: {
  /** Whose cards are on either side. Null where this is the only one. */
  before: string | null;
  after: string | null;
  onGo: (dir: -1 | 1) => void;
  flipped: boolean;
  onFlip: () => void;
}) {
  return (
    <>
      {before !== null && (
        <button
          type="button"
          className="nf-turn"
          aria-label={`Previous: ${before}`}
          onClick={() => onGo(-1)}
        >
          <ChevronLeft aria-hidden className="h-5 w-5" />
        </button>
      )}
      <button type="button" onClick={onFlip} aria-pressed={flipped} className="nf-turn">
        <Rotate3d aria-hidden className="h-[18px] w-[18px]" />
        {flipped ? "Front" : "Flip"}
      </button>
      {after !== null && (
        <button
          type="button"
          className="nf-turn"
          aria-label={`Next: ${after}`}
          onClick={() => onGo(1)}
        >
          <ChevronRight aria-hidden className="h-5 w-5" />
        </button>
      )}
    </>
  );
}

/** The rest of the display, small, for a thumb that knows which one it wants. */
function Strip({
  cards,
  index,
  onStep,
  labelOf,
}: {
  cards: readonly ViewerCard[];
  index: number;
  onStep: (next: number) => void;
  labelOf: (card: ViewerCard) => string;
}) {
  return (
    <div role="group" aria-label="On display" className="nf-strip">
      {cards.map((card, i) => (
        <button
          key={card.id}
          type="button"
          aria-label={`Show ${labelOf(card)}`}
          aria-current={i === index ? "true" : undefined}
          onClick={() => onStep(i)}
        >
          <PrintImage url={card.frontUrl} name={card.name} sizes="60px" />
        </button>
      ))}
    </div>
  );
}

/**
 * Where it is from, under the print and never on it, and the day it was pulled where the pack
 * itself is there to say so. Held up out of the vault it has no day: a card that came in a
 * trade carries somebody else's, and this is no place to be wrong about it.
 */
function Caption({ card }: { card: ViewerCard }) {
  const setName = useSetName();
  const set = card.kind === "roster" ? "Roster" : setName(card.collection);
  const day = card.pulledOn;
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
  const { open: standing, step, close } = quiet;
  // The Showcase is a stage of its own: see showcase-display.tsx.
  const open = standing?.showcase ? null : standing;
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
