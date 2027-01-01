import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode, Ref, RefObject } from "react";

import {
  ArrowLeft,
  ArrowLeftRight,
  Clapperboard,
  GitCompareArrows,
  IdCard,
  MoreHorizontal,
  Rotate3d,
  Share2,
  Smartphone,
  Star,
} from "lucide-react";
import { HoloCard, NO_FLICK, type HoloGestures } from "@/components/holo-card";
import { LockedCard, LOCKED_RARITY } from "@/components/locked-card";
import { ZoomPanFrame } from "@/components/zoom-pan-frame";
import { badgeFor } from "@/components/card-badge";
import { CardLine } from "@/components/card-line";
import { CardStage } from "@/components/card-stage";
import { LineButton } from "@/components/line-row";
import { LevelPips } from "@/components/level-pips";
import { PresentationMode } from "@/components/presentation-mode";
import {
  CardQuote,
  CardWords,
  PrintDetails,
  rosterPrintFacts,
  secretPrintFacts,
} from "@/components/print-details";
import { peopleLine } from "@/lib/secret-cards";
import { EditionNoteButton } from "@/components/edition-note";
import { ShowcaseSpot } from "@/components/showcase-spot";
import type { DisplayPin } from "@/hooks/use-display-pin";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useCardGyro } from "@/hooks/use-card-gyro";
import { useBodyScrollLock, useModalSurface } from "@/hooks/use-modal-surface";
import { editionStyle, type Edition } from "@/lib/card-edition";
import { NOW_SAYS, type CopyNow } from "@/lib/pack-now";
import { TierScope } from "@/components/tier-scope";
import { FLIGHT_NAME } from "@/lib/card-flight";
import { swallowSecondTap } from "@/lib/double-tap";
import { holdTop } from "@/lib/hold-top";
import { useSetName } from "@/hooks/use-secret-collections";
import { playFlip } from "@/lib/card-sfx";
import type { ImageUrlSet } from "@/lib/media";
import type { Rarity } from "@/lib/card-rarity";
import { secretTierLabel, secretTierStyle } from "@/lib/secret-rarity";
import { rosterFavouriteId, secretFavouriteId, useVaultFavourites } from "@/lib/vault-favourites";
import { stepIndex } from "@/lib/zoom";

/**
 * One card, resolved. The caller owns every query; this component owns none.
 *
 * A discriminated union rather than one shape with optional halves: a secret has
 * no edition and a roster card has no level, and the two vocabularies are kept
 * apart on purpose — see the headers of card-edition.ts and secret-rarity.ts.
 */
export type ViewerCard = {
  /** Which card of a line-up this is, where the print does not say: its place in a pack. */
  place?: string;
  /**
   * Where the very copy a pack dealt is today. Left out where the card is off a shelf, which
   * holds nothing but what is there, and null for a copy nobody can follow.
   */
  now?: CopyNow | null;
  /** What each of their copies looks like, one for one, where that is known of all of them. */
  looks?: readonly string[];
} & (
  | {
      kind: "roster";
      /** `event_participants.id`. */
      id: string;
      name: string;
      rarity: Rarity;
      /** The finish on YOUR copy, not the player's. */
      edition: Edition;
      frontUrl: ImageUrlSet | null;
      /** The event's universal back while locked, this card's own once packed. */
      backUrl: ImageUrlSet | null;
      /** Drawn on the back when there is no uploaded back art. */
      back: ReactNode;
      locked: boolean;
      /** Copies you hold. 0 while locked, and where nobody can say. */
      copies: number;
      /** This card in another finish they have it in, out of these. */
      wearing?: (finish: Edition, looks: readonly Edition[]) => ViewerCard;
      /**
       * The league day this copy came out of a pack in these hands. Only the pack it was in
       * can vouch for that, so everywhere but on its receipt it is left out.
       */
      pulledOn?: string | null;
    }
  | {
      kind: "secret";
      /** `secret_cards.id`. Never reaches a URL — see the header below. */
      id: string;
      name: string;
      rarity: Rarity;
      tier: string;
      /** The set it is filed into, so the card carries its shelf in here with it. */
      collection: string | null;
      flavour: string | null;
      /**
       * The day the oldest copy they hold came out of a pack. Not always out of theirs: a
       * traded copy keeps the day its first owner pulled it.
       */
      firstPulledOn: string;
      /** The day it came out of a pack here, off the pack itself. See the roster's. */
      pulledOn?: string | null;
      /** How many PEOPLE have found this, or null uncounted. Never how many cards exist. */
      ownerCount: number | null;
      /** Who is on it and what it says, when somebody has written that down. */
      people?: readonly string[];
      cardText?: string;
      frontUrl: ImageUrlSet | string | null;
      backUrl: ImageUrlSet | null;
      back: ReactNode;
      copies: number;
      /** Whether they have finished the set it is from, which its back says. */
      completed?: boolean;
    }
);

/** The level or the finish of the copy that is up: what tells two prints of one card apart. */
export const lookOf = (card: ViewerCard): string =>
  card.kind === "secret" ? card.tier : card.edition;
export const lookLabel = (card: ViewerCard) =>
  card.kind === "secret" ? secretTierLabel(card.tier) : editionStyle(card.edition).label;

/** What changed on turning to this one: the look of a card, or which card it is as well. */
function turnedTo(cards: readonly ViewerCard[], index: number): string {
  const card = cards[index];
  if (!card) return "";
  const which = cards.every((one) => one.id === card.id) ? "" : `${card.name}, `;
  return `${which}${lookLabel(card)}, ${index + 1} of ${cards.length}`;
}

/** Whether that copy is still theirs, as far as anybody has said. */
export const stillHere = ({ now }: Pick<ViewerCard, "now">) =>
  now !== "gone" && now !== "checking" && now !== "unread";

/** What there is to know about where it is. A copy that is simply there needs no word. */
const whereabouts = ({ now }: ViewerCard) =>
  now && now !== "held" && now !== "confirming" && now !== "last" ? NOW_SAYS[now] : null;

/** How much of a finger is the card's is for the frame round it to say, so the card claims none. */
const IN_FRAME: HoloGestures = { ...NO_FLICK, pageScroll: true };
const IN_FRAME_GYRO: HoloGestures = { ...IN_FRAME, gyro: true };

/**
 * The print itself, at full size: turned by its owner, lit by the hand holding it.
 *
 * What the viewer and the quiet stage both put in the light, and the end of the card's
 * flight out of its sleeve (card-flight.ts) whichever of the two it lands on.
 */
export function ViewerFace({
  card,
  flipped,
  onFlippedChange,
  still,
  gyro,
  tap,
}: {
  card: ViewerCard;
  flipped: boolean;
  onFlippedChange: (flipped: boolean) => void;
  /** Magnified, or under a film. While magnified the frame owns the pointer, and a card
      leaning under a pan would make the thing you are reading move. Under a film it gives
      its light's WebGL context back, for the film's own. */
  still: boolean;
  gyro: boolean;
  /** Where a tap does something other than turn the card. For a keyboard and a screen
      reader, whose press lands on the card: a thumb's is the frame's (use-card-zoom.ts). */
  tap?: { label: string; run: () => void };
}) {
  return (
    <div data-testid="card-viewer-card" style={{ viewTransitionName: FLIGHT_NAME }}>
      {card.kind === "roster" && card.locked ? (
        <LockedCard back={card.backUrl} name={card.name} />
      ) : (
        <HoloCard
          frontUrl={card.frontUrl}
          backUrl={card.backUrl}
          name={card.name}
          rarity={card.rarity}
          edition={card.kind === "roster" ? card.edition : undefined}
          tilt="hero"
          whole
          flipped={flipped}
          onFlippedChange={onFlippedChange}
          interactive={!still}
          // The horizontal throw means "next card" here.
          gestures={gyro ? IN_FRAME_GYRO : IN_FRAME}
          backContent={card.back}
          onClick={tap?.run}
          clickLabel={tap?.label}
        />
      )}
    </div>
  );
}

/**
 * Which print is up. A card at another level, or in another finish, is another one: a line-up can
 * hold both. And which place it has, where a pack holds the same one twice.
 */
const standing = (card: ViewerCard) => `${card.place ?? ""} ${card.id} ${lookOf(card)}`;

/**
 * The next print starts at its own top, with nothing about it unfolded yet. It used to come up as
 * far down as the last one had been read, with the way out and half the card above the glass.
 *
 * Before the first paint of it, and by what it is: a copy of the same card in another place of a
 * pack is another print, and the same one asked for again is not, so a reader keeps their place.
 * By hand and not with a key, which would take the button that turned the page away with the page.
 */
function useFreshRoom(print: string | null, surface: RefObject<HTMLElement | null>) {
  const room = useRef<HTMLDivElement>(null);
  const shown = useRef(print);
  /** Lets go of the last page that was held at its top. */
  const letGo = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => letGo.current?.(), []);
  useLayoutEffect(() => {
    if (shown.current === print) return;
    shown.current = print;
    if (!room.current) return;
    letGo.current?.();
    letGo.current = holdTop(room.current);
    for (const fold of room.current.querySelectorAll("details")) fold.open = false;
    // On a line the next card does not have, the focus went with it.
    if (document.activeElement === document.body) surface.current?.focus({ preventScroll: true });
  }, [print, surface]);
  return room;
}

/**
 * The card, as big as the phone allows, before anything else.
 *
 * §6: the card detail screen was the top 45% of a stats page, and the secret was
 * a 92vw dialog with the card capped at 320px. This is the one surface both of
 * them open into now — same gestures, same controls, same size rule, whichever
 * half of the collection you tapped.
 *
 * IT HOLDS NO DATA AND TOUCHES NO ROUTER. The caller passes a resolved list and
 * says what stepping and closing mean, which is what lets the vault open a secret
 * with no URL at all while the player page keeps `?view=1` for a roster card. A
 * secret card's id must never be addressable — a URL is shareable, and that is
 * the one thing a secret card must not be. See the header of the sheet this
 * replaced, and `players.index.tsx` for the two call sites.
 */
// eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it. skipcq: JS-R1005
export function CardViewer({
  cards,
  index,
  onStep,
  onClose,
  onDetails,
  onShare,
  sharing = false,
  onCompare,
  onOffer,
  missing,
  introduction,
  display,
  backLabel = "Vault",
  counts,
  fromStage = false,
  copies,
  also,
  looking = false,
  over,
}: {
  cards: ViewerCard[];
  index: number;
  /** Where a swipe lands. Wrapping is done here; the caller just goes there. */
  onStep: (next: number) => void;
  /** The way back, Escape, and a pull down all mean this. */
  onClose: () => void;
  /** Drop to the stats page. Omitted for a secret, which has no second step. */
  onDetails?: () => void;
  onShare?: () => void;
  sharing?: boolean;
  onCompare?: () => void;
  /** Hand this card over. Offered only when there is a spare of it. */
  onOffer?: () => void;
  /** What stands under a card nobody here has packed: `MissingCard`, off the page's own data. */
  missing?: ReactNode;
  /** Plays the card's introduction. Left out for a card with none, or a phone that cannot. */
  introduction?: Introduction;
  /** The vault's three-card stage: whether this one stands on it, and the tap for that. */
  display?: DisplayPin;
  /** Where closing goes. */
  backLabel?: string;
  /**
   * What the number at the top is a number of, where the list somebody picked this card out of
   * holds more than is turned here: a search finds prints of the sets and of the roster.
   */
  counts?: string;
  /**
   * Opened over the quiet stage, with the cards that stand on it. Closing is that stage again at
   * the card that is up by then, so the way back says which one of them that is.
   */
  fromStage?: boolean;
  /** What there is to say about how many of it they have: see `useCardLooks`. */
  copies?: ReactNode;
  /** The way to the cards of theirs that belong with it: see `useAlsoHeld`. */
  also?: ReactNode;
  /**
   * Here to be looked at and nothing to do with it: the looks of the card right behind this, or
   * the ones that belong with that. The favorite, the Showcase, a trade and the note stay there.
   */
  looking?: boolean;
  /**
   * Something that has the screen for now: the introduction playing. Drawn inside this
   * surface, so the viewer keeps its place, its dark room and the focus it has to give
   * back, and stands still underneath.
   */
  over?: ReactNode;
}) {
  const card = cards[index] ?? null;
  const [flipped, setFlipped] = useState(false);
  // The surface node, for the menu below. State rather than reading the ref
  // during render: the ref is null on the first pass, and a portal target that
  // arrives late leaves the menu portalled to the body for its whole life.
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  // Tracked rather than left to the DOM, because the keyboard below has to defer
  // to it: Escape over an open menu means "shut the menu", and the arrow keys
  // mean "move down it" — neither of them means "leave the card".
  const [menuOpen, setMenuOpen] = useState(false);
  /** The sheet that is up: a note being written, or which card leaves the Showcase for this one. */
  const [sheet, setSheet] = useState<"note" | "spot" | null>(null);
  // Nothing to do with a copy that has left, or that nobody can find: it is looked at, and no more.
  // The sheet that was up for it goes too, or it would go on holding the viewer still.
  const theirs =
    card !== null && !looking && !(card.kind === "roster" && card.locked) && stillHere(card);
  if (!theirs && sheet) setSheet(null);
  const covered = Boolean(over) || sheet !== null;
  const favourites = useVaultFavourites();
  const { gyro, toggle: toggleGyro } = useCardGyro();
  // role="dialog" and aria-modal describe an overlay; they do not confine one.
  // The shared hook takes focus, cycles Tab inside and hands it back on close.
  const surfaceRef = useModalSurface<HTMLDivElement>(!!card);

  /**
   * One node, wanted two ways: as a ref by the focus trap, and as a value by the
   * menu below, which needs somewhere to portal to while it renders.
   *
   * Memoised, and that is the whole point of it being here rather than inline. A
   * fresh callback identity every render makes React detach and reattach the ref
   * on every one of them — so an inline version runs `setSurface(null)` and then
   * `setSurface(node)` per render, and leans on batching collapsing the pair back
   * to a no-op to avoid a loop. Stable, it attaches once and detaches on unmount.
   */
  const holdSurface = useCallback(
    (node: HTMLDivElement | null) => {
      surfaceRef.current = node;
      setSurface(node);
    },
    [surfaceRef],
  );

  // A new card always lands face up, however the last one was left.
  // Reset during render when the card changes, so the new one never paints flipped.
  const print = card && standing(card);
  const [flippedFor, setFlippedFor] = useState(print);
  if (flippedFor !== print) {
    setFlippedFor(print);
    setFlipped(false);
  }

  const room = useFreshRoom(print, surfaceRef);

  // Escape, and the arrow keys for the swipe. Nothing else in this codebase
  // hand-rolls an Escape handler — every other dialog is Radix or vaul and gets
  // one for free — so it is spelled out here rather than assumed. Capture, so a
  // control inside the viewer cannot swallow it first.
  useEffect(() => {
    if (menuOpen || covered) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      if (cards.length < 2) return;
      if (e.key === "ArrowLeft") onStep(stepIndex(index, cards.length, -1));
      if (e.key === "ArrowRight") onStep(stepIndex(index, cards.length, 1));
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [cards.length, index, menuOpen, covered, onClose, onStep]);

  // The page underneath is still a very long one on the details page: a drag over
  // the card's margins would scroll the stats around behind the viewer.
  useBodyScrollLock();

  if (!card) return null;

  const locked = card.kind === "roster" && card.locked;
  const where = whereabouts(card);
  // The withholding is structural, exactly as in locked-card.tsx: a card you have
  // not packed wears the locked tier here, never its own. §6 flags the details
  // page's ribbon for printing "DNF" over art nobody has seen, which is the one
  // spoiler the vault's LOCKED_RARITY_RANK goes to lengths to avoid.
  const tint = locked ? LOCKED_RARITY : card.rarity;
  const edition: Edition = card.kind === "roster" && !locked ? card.edition : "standard";
  const favouriteId =
    card.kind === "roster" ? rosterFavouriteId(card.id) : secretFavouriteId(card.id);
  const pinned = favourites.isFavourite(favouriteId);

  const backToPlace = cards.length > 1 ? `Back to ${index + 1} of ${cards.length}` : "Back";
  const go = (dir: -1 | 1) => {
    if (cards.length < 2) return;
    onStep(stepIndex(index, cards.length, dir));
  };

  // The sound rides here rather than on HoloCard's own toggle: the zoom frame
  // swallows the click, so on a full-size surface that toggle never fires.
  const toggleFlip = () => {
    playFlip();
    setFlipped((f) => !f);
  };

  const menu: {
    key: string;
    label: string;
    icon: ReactNode;
    disabled?: boolean;
    /** Set on a switch rather than an action, so a screen reader hears its state. */
    checked?: boolean;
    onSelect: () => void;
  }[] = [];
  // The three that act on the card itself are meaningless while it is face-down:
  // there is no face to export, and nothing to line up against another card.
  if (onShare && !locked) {
    menu.push({
      key: "share",
      label: sharing ? "Rendering…" : "Share",
      icon: <Share2 className="h-4 w-4" />,
      // The export refetches the signed URLs and then reads the DOM after a
      // settle delay; a second one started over the top of the first races it
      // for the same node. The details page's own chip is disabled the same way.
      disabled: sharing,
      onSelect: onShare,
    });
  }
  // This tap is also the gesture iOS needs before it will hand over the sensor. A
  // locked card has no tilt to switch.
  if (!locked) {
    menu.push({
      key: "tilt",
      label: "Tilt",
      icon: <Smartphone className="h-4 w-4" />,
      checked: gyro,
      onSelect: () => {
        toggleGyro().catch(() => undefined);
      },
    });
  }
  if (onCompare && !locked) {
    menu.push({
      key: "compare",
      label: "Compare",
      icon: <GitCompareArrows className="h-4 w-4" />,
      onSelect: onCompare,
    });
  }
  const turn = (dir: -1 | 1) => {
    const to = cards.length > 1 ? cards[stepIndex(index, cards.length, dir)] : undefined;
    if (!to) return undefined;
    // The same card at its other level is told apart by nothing but that.
    const look = to.id === card.id && lookOf(to) !== lookOf(card) ? `, ${lookLabel(to)}` : "";
    return {
      label: `${dir === 1 ? "Next" : "Previous"}: ${to.name}${look}`,
      go: () => go(dir),
    };
  };

  return (
    // Outside the details page's subtree, so the viewer is a tier scope of its own.
    <TierScope
      ref={holdSurface}
      accent={tint.accent}
      edition={edition}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={
        looking
          ? `${card.name}, ${lookLabel(card)}`
          : locked
            ? `${card.name} — missing from your Vault`
            : card.name
      }
      data-testid="card-viewer"
      className="fixed inset-0 z-50 outline-none"
    >
      {/* The shell gets out of the way: nav faded and inert, toasts and the
          offline banner stood down. Released on unmount, by the component. */}
      <PresentationMode active />
      {/* Its own ground, and solid: the page underneath has the same name in the same
          place, and through a dimmed glass the two were read together. */}
      <div aria-hidden className="card-bg absolute inset-0" />

      {/* The one thing that changes from one of them to the next, for whoever turned by ear. */}
      <p aria-live="polite" className="sr-only">
        {looking && cards.length > 1 && turnedTo(cards, index)}
      </p>

      <div ref={room} inert={covered} className="nf-viewer">
        <div className="nf-inspect-top">
          <button
            type="button"
            onClick={(e) => {
              swallowSecondTap(e);
              onClose();
            }}
            className="nf-backlink"
          >
            <ArrowLeft aria-hidden className="h-[18px] w-[18px]" />
            {fromStage ? backToPlace : backLabel}
          </button>
          {cards.length > 1 && !fromStage ? (
            <span className="nf-mark text-muted-foreground">
              {/* Over it and not before it: between three buttons there is no width for both. */}
              {counts && <span className="block">{counts} </span>}
              {`${index + 1} / ${cards.length}`}
            </span>
          ) : (
            <span />
          )}
          <div>
            {/* Never on a locked slot: there is nothing to pin about a card you have not
                seen, and no copy to draw on the shelf if you did. */}
            {theirs && (
              <button
                type="button"
                aria-pressed={pinned}
                aria-label={
                  pinned
                    ? `Remove ${card.name} from your favorites`
                    : `Add ${card.name} to your favorites`
                }
                onClick={() => favourites.toggle(favouriteId)}
                className="nf-icon-btn nf-star-btn"
              >
                <Star aria-hidden className="h-5 w-5" />
              </button>
            )}
            {/* Not modal: the viewer already owns the screen, and a second layer
                juggling the body's pointer-events over the top of it is how a menu
                ends up leaving the page inert after it has closed. */}
            {menu.length > 0 && (
              <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label="More actions" className="nf-icon-btn">
                    <MoreHorizontal aria-hidden className="h-5 w-5" />
                  </button>
                </DropdownMenuTrigger>
                {/* Portalled INTO the viewer, not onto the body. useModalSurface
                    cycles Tab within this surface and pulls focus back the moment it
                    lands outside it — which, with the menu on the body, meant Tab
                    over an open menu jumped to the first button instead of reaching
                    Radix's own handler. */}
                <DropdownMenuContent container={surface} align="end" className="min-w-[11rem]">
                  {menu.map((a) => (
                    <DropdownMenuItem
                      key={a.key}
                      onSelect={a.onSelect}
                      disabled={a.disabled}
                      role={a.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                      aria-checked={a.checked}
                      className="min-h-11 gap-2 text-label font-semibold"
                    >
                      {a.icon}
                      {a.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>

        <div className="nf-duo">
          <CardStage prev={turn(-1)} next={turn(1)}>
            <ZoomPanFrame
              subject={standing(card)}
              scrolls=".nf-viewer"
              onSwipe={go}
              // Down to leave, up for more, where the page has no use for the finger. The one
              // gesture reader owns both, so there is no second layer contending for the same
              // pointer.
              onVerticalSwipe={(dir) => (dir === 1 ? onClose() : onDetails?.())}
              onTap={() => {
                if (!locked) toggleFlip();
              }}
              tools={
                <>
                  <button
                    type="button"
                    onClick={toggleFlip}
                    disabled={locked}
                    aria-pressed={flipped}
                    className="nf-turn"
                  >
                    <Rotate3d aria-hidden className="h-[18px] w-[18px]" />
                    {flipped ? "Front" : "Flip"}
                  </button>
                  {introduction && <IntroductionButton {...introduction} />}
                </>
              }
            >
              {({ zoomed }) => (
                <ViewerFace
                  card={card}
                  flipped={flipped}
                  onFlippedChange={setFlipped}
                  still={zoomed || covered}
                  gyro={gyro}
                />
              )}
            </ZoomPanFrame>
          </CardStage>

          <section className="nf-curator" aria-label="About the card">
            <h2 className="nf-title text-[clamp(2rem,10vw,3.5rem)] text-balance [overflow-wrap:anywhere]">
              {card.name}
            </h2>
            <CardFacts card={card} locked={locked} />
            {where && <p className="mt-2 text-muted-foreground">{where}</p>}
            {locked ? (
              missing
            ) : (
              <>
                {card.kind === "secret" && (
                  <CardQuote flavour={card.flavour} text={card.cardText} />
                )}
                {theirs && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {display && (
                      <ShowcaseSpot
                        key={card.id}
                        display={display}
                        id={favouriteId}
                        name={card.name}
                        asking={sheet === "spot"}
                        onAsking={(up) => setSheet(up ? "spot" : null)}
                        container={surface}
                      />
                    )}
                    {/* Spares, not copies: handing over the only one you hold is a decision the
                      trade screen makes you look at, not something to start from a button. */}
                    {onOffer && card.copies > 1 && (
                      <button
                        type="button"
                        onClick={onOffer}
                        aria-label={`Trade a spare ${card.name}`}
                        className="nf-btn nf-btn-alt"
                      >
                        <ArrowLeftRight aria-hidden className="h-4 w-4" />
                        Trade
                      </button>
                    )}
                    <EditionNoteButton
                      id={favouriteId}
                      name={card.name}
                      open={sheet === "note"}
                      onOpenChange={(up) => setSheet(up ? "note" : null)}
                      container={surface}
                    />
                  </div>
                )}
              </>
            )}
            <div className="mt-3">
              {/* The second step, and only ever a step down: the card is the thing and
                  the stats are what you go looking for. A flick up does the same. */}
              {onDetails && (
                <LineButton
                  icon={<IdCard />}
                  title="Player details"
                  detail="Times, splits and what people said"
                  onClick={onDetails}
                />
              )}
              {also}
              {copies}
              {card.kind === "secret" && card.cardText?.trim() && (
                <CardWords text={card.cardText} />
              )}
              {/* Shut on a slot nobody has opened: what the copy is would give the card away. */}
              {!locked && (
                <PrintDetails
                  facts={
                    card.kind === "secret"
                      ? secretPrintFacts(card, !!copies)
                      : rosterPrintFacts(card, !!copies)
                  }
                />
              )}
            </div>
          </section>
        </div>
      </div>
      {over}
    </TierScope>
  );
}

type Introduction = {
  /** For whoever plays it, to put the focus back here afterwards. */
  ref: Ref<HTMLButtonElement>;
  play: () => void;
};

function IntroductionButton({ ref, play }: Introduction) {
  return (
    <button ref={ref} type="button" aria-label="Introduction" onClick={play} className="nf-turn">
      <Clapperboard aria-hidden className="h-[18px] w-[18px]" />
      {/* By the room in the row (`.nf-studio`) and the size of the text in it: the ways to the
          cards beside this one may be standing at its ends. */}
      <span className="@min-[23.5rem]:hidden">Intro</span>
      <span className="hidden @min-[23.5rem]:inline">Introduction</span>
    </button>
  );
}

/** Which shelf it is from and what this copy is, under its name. */
function CardFacts({ card, locked }: { card: ViewerCard; locked: boolean }) {
  const setName = useSetName()(card.kind === "secret" ? card.collection : null);
  if (card.kind === "roster") {
    const badge = locked ? null : badgeFor(card.rarity, card.edition);
    return (
      <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3.5">
        <CardLine
          from="Roster"
          copy={
            badge && {
              label: badge.headline,
              color: badge.isEdition ? "var(--edn)" : "var(--tier)",
            }
          }
        />
        {/* Why it is that: "Station King" is only a flex if you know what it took. */}
        {badge?.sub && <p className="text-meta text-muted-foreground">{badge.sub}</p>}
      </div>
    );
  }
  const people = peopleLine(card.people);
  return (
    <div className="mt-1.5">
      {people && <p className="mb-1.5 text-base font-bold">{people}</p>}
      <CardLine
        // Which page of the binder this is, now that the card is on its own. Still no
        // size: a name is not a count.
        from={setName}
        // The level of this copy, in its own colour. The foil is the card's look and
        // says nothing about how lucky the pull was.
        copy={{ label: secretTierLabel(card.tier), color: secretTierStyle(card.tier).accent }}
      />
      <LevelPips tier={card.tier} className="mt-1.5" />
    </div>
  );
}
