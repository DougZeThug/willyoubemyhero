import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  IdCard,
  Pencil,
  RectangleVertical,
  Rotate3d,
  type LucideIcon,
} from "lucide-react";
import { stillHere, ViewerFace, type ViewerCard } from "@/components/card-viewer";
import { CardNote, NoteToggle } from "@/components/edition-note";
import { PresentationMode } from "@/components/presentation-mode";
import { PrintImage } from "@/components/print-image";
import { TierScope } from "@/components/tier-scope";
import { favouriteIdOf, standIdOf } from "@/components/viewer-cards";
import { ZoomPanFrame } from "@/components/zoom-pan-frame";
import { useCardGyro } from "@/hooks/use-card-gyro";
import { useFocusBack } from "@/hooks/use-focus-back";
import { useBodyScrollLock, useEscape, useModalSurface } from "@/hooks/use-modal-surface";
import type { useQuietStage } from "@/hooks/use-quiet-stage";
import { useCardLabels, useSetName } from "@/hooks/use-secret-collections";
import { playFlip } from "@/lib/card-sfx";
import { swallowSecondTap } from "@/lib/double-tap";
import { formatDay } from "@/lib/format";
import { prefersReducedMotionNow } from "@/lib/motion";
import { stepIndex } from "@/lib/zoom";

/** What the Showcase puts round the print, on top of what a single card has. */
export type ShowcaseParts = {
  /** Choosing what stands here. Left out while there is nothing to choose from. */
  onEdit?: () => void;
  /** In place of a print, while there is none to show. */
  empty: ReactNode;
  /** The sheet those are chosen on, drawn into the stage: outside it, it would be under it. */
  editor: (surface: HTMLElement | null) => ReactNode;
  /** That sheet is up, so the stage is not to be reached and does not answer the keys. */
  covered: boolean;
  /** What was just changed on it, and the way back. Messages stay away while this has the screen. */
  edited: ReactNode;
};

/**
 * What has been taken off the glass: the buttons, by a tap, or everything that is not the print,
 * by asking for it. Either way the next tap brings all of it back.
 */
type Cleared = "controls" | "art" | null;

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
  line,
  said,
  showcase,
}: {
  /** Only cards that are face up to this person. */
  cards: readonly ViewerCard[];
  index: number;
  onStep: (next: number) => void;
  onClose: () => void;
  /** To the card's own page, for whoever wants more than to look at it. */
  onDetails?: () => void;
  /** What its owner calls the cards of a display together. Empty for the most part. */
  line?: string;
  /** Why it is another card than a moment ago, when nobody here turned to it. */
  said?: string;
  showcase?: ShowcaseParts;
}) {
  const card = cards[index] ?? null;
  const [cleared, setCleared] = useState<Cleared>(null);
  const note = useNoteOut(card);
  const covered = showcase?.covered ?? false;
  // As state, because the sheet over it is portalled into it: see CardViewer's menu.
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  useStageKeys({ index, count: cards.length, off: covered, onStep, onClose });
  const editButton = useFocusBack(covered);

  if (!card && !showcase) return null;

  const toggleBare = () => setCleared((now) => (now ? null : "controls"));
  return (
    <Surface card={card} showcase={!!showcase} cleared={card ? cleared : null} onNode={setSurface}>
      <PresentationMode active />
      <div aria-hidden className="card-bg fixed inset-0" />
      {/* The dark round the card brings the buttons back, and clears them, like the card
          does. Not a control: everything it can do has a button of its own. */}
      <div aria-hidden className="fixed inset-0" onClick={toggleBare} />
      {/* Which one this is, for whoever turned to it by ear. */}
      <p aria-live="polite" className="sr-only">
        {card && cards.length > 1 && `Card ${index + 1} of ${cards.length}, ${card.name}`}
      </p>

      <div inert={covered} className="nf-quiet-top nf-quiet-bar">
        <BackButton onClick={onClose} />
        {note.id && <NoteToggle id={note.id} shown={note.shown} onToggle={note.toggle} />}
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
          tap={{ label: cleared ? "Show controls" : "Hide controls", run: toggleBare }}
          onArtOnly={() => {
            // Asked for the print and nothing else. The tap that brings the buttons back is
            // often somebody else's, and what the owner wrote is not theirs to bring back.
            note.putAway();
            setCleared("art");
          }}
          strip={!!showcase}
          line={line}
          noted={note.shown}
          news={
            showcase?.edited ?? (
              <p role="status" className="nf-quiet-note text-balance empty:hidden">
                {said}
              </p>
            )
          }
        />
      ) : (
        showcase?.empty
      )}
      {showcase?.editor(surface)}
    </Surface>
  );
}

/**
 * Whether the card standing there has its note out.
 *
 * Art only puts it away for good, and a plain clearing of the buttons only for as long as that lasts.
 * Reset while rendering, like the flip below, so no card is ever painted with the note its owner
 * brought out for another one, and none has it still out when they come back to it. The same goes
 * for a copy that leaves while it stands there: the button for the note goes with it, and there
 * would be nothing left to put the note away with.
 */
function useNoteOut(card: ViewerCard | null) {
  const at = card && standIdOf(card);
  const here = card !== null && stillHere(card);
  const [note, setNote] = useState({ at, shown: false });
  if (note.at !== at || (note.shown && !here)) setNote({ at, shown: false });
  return {
    /** None beside a copy that has left: it was written for one of theirs. */
    id: here ? favouriteIdOf(card) : null,
    shown: here && note.at === at && note.shown,
    toggle: () => setNote({ at, shown: !note.shown }),
    putAway: () => setNote({ at, shown: false }),
  };
}

/** Whether a print in the middle of the glass has one of the buttons at the top lying on it. */
function liesUnderBar(room: HTMLElement, box: HTMLElement) {
  const bar = room.querySelector<HTMLElement>(".nf-quiet-top");
  if (!bar || (room.clientHeight - box.offsetHeight) / 2 >= bar.offsetHeight - 1) return false;
  // On a phone on its side they stand to the left and the right of it, and take nothing.
  const { left, right } = box.getBoundingClientRect();
  return [...bar.querySelectorAll("button")].some((button) => {
    const at = button.getBoundingClientRect();
    return at.right > left && at.left < right;
  });
}

/**
 * A stage with more under the print than the glass can hold: a short phone, large text, a title
 * and a note all at once. It scrolls then, and the print keeps a size worth looking at.
 *
 * Measured and not left to the overflow, because the light round the card is wider than the
 * screen on every phone and would have all of them scroll.
 */
function useLongStage() {
  const box = useRef<HTMLDivElement>(null);
  const measure = useCallback(() => {
    const room = box.current?.closest<HTMLElement>(".nf-quiet");
    if (!box.current || !room) return;
    const tall = box.current.offsetHeight;
    // A display always keeps the bar's room above the print, and a single card only once it is
    // long: counted for that one, it would come and go with its own answer. So what is asked of
    // it is where it would stand without that room, in the middle of the glass.
    const style = getComputedStyle(room);
    const long =
      room.dataset.showcase === undefined
        ? tall > room.clientHeight + 1 || liesUnderBar(room, box.current)
        : tall + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) >
          room.clientHeight + 1;
    room.toggleAttribute("data-long", long);
  }, []);
  // After every render: a note, a title or another card is one.
  useLayoutEffect(measure);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);

  /**
   * To the end of it (-1) or back to the print (1), and whether there was anywhere to go. The
   * print claims every finger that lands on it, so a throw is the way there.
   */
  const reach = (dir: -1 | 1) => {
    const room = box.current?.closest<HTMLElement>(".nf-quiet[data-long]");
    if (!room || (dir === 1 && room.scrollTop <= 0)) return false;
    room.scrollTo({
      top: dir === 1 ? 0 : room.scrollHeight,
      behavior: prefersReducedMotionNow() ? "auto" : "smooth",
    });
    return true;
  };
  return { box, reach };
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
  label = card?.name,
  showcase,
  cleared,
  onNode,
  children,
}: {
  card: ViewerCard | null;
  label?: string;
  showcase: boolean;
  cleared: Cleared;
  onNode?: (node: HTMLDivElement | null) => void;
  children: ReactNode;
}) {
  const surfaceRef = useModalSurface<HTMLDivElement>();
  const take = useCallback(
    (node: HTMLDivElement | null) => {
      surfaceRef.current = node;
      onNode?.(node);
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
      aria-label={showcase ? "Showcase" : label}
      data-testid="quiet-stage"
      data-bare={cleared ?? undefined}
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
  onArtOnly,
  strip,
  line,
  noted,
  news,
}: {
  card: ViewerCard;
  cards: readonly ViewerCard[];
  index: number;
  onStep: (next: number) => void;
  onClose: () => void;
  covered: boolean;
  tap: { label: string; run: () => void };
  onArtOnly: () => void;
  /** The others small underneath, for a display that is a few cards and not a whole pack. */
  strip: boolean;
  /** What stands over the caption, about the display and not about this one card. */
  line?: string;
  /** Its owner has brought its note out. */
  noted: boolean;
  /** What has just changed about what stands here. */
  news: ReactNode;
}) {
  const { gyro } = useCardGyro();
  const { box, reach } = useLongStage();

  // A new card always lands face up. Reset while rendering, so it never paints turned over.
  const [flipped, setFlipped] = useState(false);
  const id = standIdOf(card);
  const [flippedFor, setFlippedFor] = useState(id);
  if (flippedFor !== id) {
    setFlippedFor(id);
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
    <div ref={box} inert={covered} className="nf-quiet-card">
      <div aria-hidden className="nf-aura" />
      <ZoomPanFrame
        subject={id}
        onSwipe={go}
        onVerticalSwipe={(dir) => {
          if (!reach(dir) && dir === 1) onClose();
        }}
        onTap={tap.run}
        crowded
        note={
          <>
            <div className="nf-under" data-testid="under">
              {line && !alone && <p className="nf-trio">{line}</p>}
              {/* Read out when it comes, because the button that brought it is up in the bar. */}
              <div aria-live="polite">{noted && <CardNote id={favouriteIdOf(card)} />}</div>
              {news}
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
            onArtOnly={onArtOnly}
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

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        swallowSecondTap(e);
        onClick();
      }}
      className="nf-backlink"
    >
      <ArrowLeft aria-hidden className="h-[18px] w-[18px]" />
      Back
    </button>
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
  onArtOnly,
}: {
  /** Whose cards are on either side. Null where this is the only one. */
  before: string | null;
  after: string | null;
  onGo: (dir: -1 | 1) => void;
  flipped: boolean;
  onFlip: () => void;
  onArtOnly: () => void;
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
      <button type="button" onClick={onArtOnly} className="nf-turn">
        <RectangleVertical aria-hidden className="h-[18px] w-[18px]" />
        <span className="max-[345px]:sr-only">Art only</span>
      </button>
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

/** What the details of a card are handed, by the stage they are opened over. */
export type StageDetails = {
  cards: ViewerCard[];
  index: number;
  onStep: (next: number) => void;
  /** Back to the stage, at the card that is up by then. */
  onClose: () => void;
  fromStage: true;
};

/**
 * Who stands there once the one that did has gone: the next of them, or else the last there is.
 * In the order they were lined up, so it is the place that is kept and not only the show.
 */
function heirOf(ids: readonly string[], gone: string, cards: readonly ViewerCard[]) {
  const left = new Set(cards.map(standIdOf));
  const at = ids.indexOf(gone);
  const others = [...ids.slice(at + 1), ...ids.slice(0, Math.max(at, 0)).reverse()];
  return others.find((id) => left.has(id));
}

export type Read = "waiting" | "failed" | "known";

/**
 * Which of `cards` the history entry is standing up, and who takes over when that one has gone.
 *
 * Gone is only what a whole answer says: with some of the cards still on their way, or a read that
 * broke, one that is missing may well be theirs.
 */
function useStanding(
  { open: standing, step, close, closeDetails }: ReturnType<typeof useQuietStage>,
  cards: readonly ViewerCard[],
  read: Read,
) {
  // The Showcase is a stage of its own: see showcase-display.tsx.
  const open = standing?.showcase ? null : standing;
  const index = open ? cards.findIndex((card) => standIdOf(card) === open.id) : -1;
  // Traded away from another phone while it stood here, or while somebody read its details.
  const gone = open !== null && read === "known" && index < 0 ? open.id : null;
  const heir = open && gone ? heirOf(open.ids, gone, cards) : undefined;
  /** The card that took over, for as long as it is the one that is up. */
  const [tookOver, setTookOver] = useState<string | null>(null);
  useEffect(() => {
    if (gone === null) return;
    // The page behind is inert as long as the stage is up, so one with nobody on it has to go.
    if (heir === undefined) return close();
    setTookOver(heir);
    step(heir);
    closeDetails();
  }, [gone, heir, step, close, closeDetails]);
  const onStep = (next: number) => {
    const to = cards[next];
    setTookOver(null);
    if (to) step(standIdOf(to));
  };
  const lacks =
    open !== null &&
    ((read === "waiting" && cards.length < open.ids.length) || (read === "failed" && index < 0));
  return { open, index, card: cards[index], onStep, lacks, replaced: tookOver === open?.id };
}

/**
 * The stage a page opens over itself: whichever of `cards` its history entry is standing up.
 *
 * `cards` is everything that can be swiped to from there, in the order it was on the page. The
 * details lie over it with the same cards in the same order, and Back from them is the stage
 * again: somebody halfway through showing a team has not finished because they read one card.
 */
export function QuietDisplay({
  quiet,
  cards,
  read = "known",
  onRetry,
  details,
}: {
  quiet: ReturnType<typeof useQuietStage>;
  cards: readonly ViewerCard[];
  /** Whether `cards` is all of them. Not yet, on the way back from another page. */
  read?: Read;
  /** For a read that failed. */
  onRetry?: () => void;
  /** The viewer to open over the stage. */
  details: (viewer: StageDetails) => ReactNode;
}) {
  const { close, closeDetails } = quiet;
  const { open, index, card, onStep, lacks, replaced } = useStanding(quiet, cards, read);
  if (lacks) return <StageWaiting failed={read === "failed"} onRetry={onRetry} onClose={close} />;
  if (!open || !card) return null;
  if (quiet.details) {
    return details({ cards: [...cards], index, onStep, onClose: closeDetails, fromStage: true });
  }
  return (
    <QuietStage
      cards={cards}
      index={index}
      onStep={onStep}
      onClose={close}
      line={open.line}
      said={replaced ? "The card that was up has left your Vault." : undefined}
      onDetails={quiet.openDetails}
    />
  );
}

/** Back from another page, and what was on the stage is still being read, or could not be. */
function StageWaiting({
  failed,
  onRetry,
  onClose,
}: {
  failed: boolean;
  onRetry?: () => void;
  onClose: () => void;
}) {
  useEscape(onClose);
  return (
    <Surface card={null} label="Your cards" showcase={false} cleared={null}>
      <PresentationMode active />
      <div aria-hidden className="card-bg fixed inset-0" />
      <div className="nf-quiet-top nf-quiet-bar">
        <BackButton onClick={onClose} />
      </div>
      <div className="nf-quiet-empty">
        <p role="status" className="text-muted-foreground">
          {failed ? "Couldn't get your cards out" : "Getting your cards out…"}
        </p>
        {failed && onRetry && (
          <button type="button" onClick={onRetry} className="nf-btn mt-5 w-full">
            Try again
          </button>
        )}
      </div>
    </Surface>
  );
}
