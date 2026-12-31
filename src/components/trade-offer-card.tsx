import { useState, type ReactNode } from "react";
import { Check, ChevronDown, TriangleAlert } from "lucide-react";
import { ParticipantAvatar } from "@/components/participant-avatar";
import { TradeTable } from "@/components/trade-table";
import type { HeldOf } from "@/hooks/use-held";
import { listed, timeAgo } from "@/lib/format";
import { HoloCard } from "@/components/holo-card";
import { SealedBack } from "@/components/pack-card-back";
import { rarityStyle, type Rarity } from "@/lib/card-rarity";
import { editionLabel, editionStyle, toEdition } from "@/lib/card-edition";
import type { ImageUrlSet } from "@/lib/media";
import type { Gain, GainOf } from "@/lib/trade-gain";
import { secretFoil } from "@/lib/secret-cards";
import { secretTierStyle } from "@/lib/secret-rarity";
import { LevelPips } from "@/components/level-pips";
import { SetChip } from "@/components/set-chip";
import { OfferButton } from "@/components/offer-button";
import {
  OFFER_UNREAD,
  UNKNOWN_CARDS,
  offerPerspective,
  offerStatusLabel,
  offerStatusTone,
  tradeItemBareName,
  tradeItemName,
  tradeItemsLabel,
  type TradeItemView,
  type TradeOfferView,
  type GoneCard,
} from "@/lib/trades";
import { cn, nth } from "@/lib/utils";

/** Everything the card needs to turn an event_participant_id into a face. */
export type RosterCardLookup = (eventParticipantId: string) => {
  name: string;
  /** Whatever HoloCard takes — a srcset from useEventCardUrls, or a bare url. */
  frontUrl: ImageUrlSet | string | null;
  rarity: Rarity;
  /** What else it is looked up by: a nickname, a fantasy team. */
  known?: readonly string[];
};

type TradeItemTileProps = {
  item: TradeItemView;
  lookup: RosterCardLookup;
  /** Rendered as a control rather than a picture. */
  onClick?: () => void;
  selected?: boolean;
  /** Rendered dimmed with this caption instead of as a control. */
  blockedLabel?: string;
  /**
   * `sm` is a receipt, `lg` a picker or a tray, and `felt` is a live offer: the
   * loudest thing on the screen, as wide as its half of the table lets it be.
   */
  size?: TileSize;
  /**
   * Render face-down against the universal deck back instead of showing the art.
   *
   * Used for a counterparty's cards you have never pulled: the name and tier stay
   * readable — you cannot judge an offer otherwise — but the art is not spoiled
   * by scrolling somebody else's spares.
   */
  concealed?: boolean;
  /** How many copies of it the person choosing has, where that is worth saying: from two. */
  copies?: number;
  /** The same, once some of them are chosen: what there is now, and what would be left. */
  held?: { now: number; after: number } | null;
  /** On a card that would come to the person looking: how it does against the one they have. */
  gain?: Gain | null;
  /** The list this stands in has said over all of it that every card there is an only copy. */
  lastSaid?: boolean;
  /** The event's universal back, for `concealed`. Falls back to the sealed pack face. */
  backUrl?: ImageUrlSet | string | null;
};

type TileSize = "sm" | "lg" | "felt";

const TILE_WIDTH: Record<TileSize, string> = {
  sm: "w-[84px]",
  lg: "w-[110px]",
  felt: "w-full",
};

/**
 * One card on the table.
 *
 * A roster card renders as itself, because it is public and everybody already
 * knows what it looks like. A secret renders its art and the level of THIS COPY
 * — which is the whole reason a staked secret is shown at all: "a secret card"
 * is not something anyone can say yes or no to.
 */
// eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it
export function TradeItemTile({
  item,
  lookup,
  onClick,
  selected,
  blockedLabel,
  size = "sm",
  concealed = false,
  copies = 1,
  held = null,
  gain = null,
  lastSaid = false,
  backUrl = null,
}: TradeItemTileProps) {
  const width = TILE_WIDTH[size];
  const big = size !== "sm";
  const roster = item.kind === "roster" ? lookup(item.eventParticipantId) : null;
  // Two reads of the same field: the style for the word, the raw level for the
  // pips. Kept as one narrowing here rather than repeated in the JSX below.
  const level = item.kind === "secret" ? item.tier : null;
  const tier = level == null ? null : secretTierStyle(level);
  const name = tradeItemBareName(item, () => roster?.name ?? "—");

  // The finish on THIS copy, which is the thing a trade now actually moves — so
  // the tile has to show it or there is no way to tell two of your Alices apart.
  const finish = item.kind === "roster" ? editionLabel(item.edition) : null;

  const body = (
    <>
      <HoloCard
        // Not handed over at all while it is concealed: a face that is only turned away has
        // still been fetched, and is one "inspect" from being seen.
        frontUrl={
          concealed ? null : item.kind === "roster" ? (roster?.frontUrl ?? null) : item.artUrl
        }
        backUrl={concealed ? backUrl : null}
        // Controlled at false with `faceDown`, so a concealed card shows the deck
        // back and stays there — tapping the tile stages the card, it does not
        // turn it over.
        faceDown={concealed}
        flipped={concealed ? false : undefined}
        backContent={concealed ? <SealedBack /> : undefined}
        name={name}
        // secretFoil with no foil id IS SECRET_RARITY — a trade item carries no
        // stored look — but routed through it so a legendary or mythic copy
        // picks up the glow the rest of the app gives it.
        rarity={
          item.kind === "roster"
            ? (roster?.rarity ?? rarityStyle("base"))
            : secretFoil(null, null, level)
        }
        edition={item.kind === "roster" ? item.edition : undefined}
        // Subtle in a picker strip, where eight foils at once are noise. A live
        // offer is one card a side, so it gets the real shine.
        intensity={big ? "full" : "subtle"}
        interactive={false}
      />
      <div className={cn("nf-tile-text text-center", big ? "mt-2" : "mt-1.5")}>
        <div
          className={cn(
            "font-bold leading-tight [overflow-wrap:anywhere]",
            big ? "line-clamp-3 text-[0.875rem]" : "truncate text-meta",
          )}
        >
          {name}
        </div>
        {tier && (
          <>
            <LevelPips tier={level} className="mt-0.5" />
            <div className="text-badge font-semibold" style={{ color: tier.accent }}>
              {tier.label}
            </div>
          </>
        )}
        {/* Says why the art is hidden, so a face-down tile reads as a rule rather
            than as missing artwork. */}
        {concealed && (
          <div className="text-meta font-semibold text-muted-foreground">Not yours yet</div>
        )}
        {/* Which shelf it came off, on a screen that has no shelves.
            Never on a concealed tile, and NOT because the server withheld it —
            inside an offer it did not. `getTradeSpares` conceals a counterparty's
            unowned card, but `getMyTradeOffers` hydrates with concealment off,
            because you cannot judge an offer sight unseen. That exception is
            scoped to the card's NAME. A set is a different fact: it says which
            shelf of yours has something missing from it, which is the one thing
            the whole feature withholds. So the tile gates it here as well. */}
        {/* On as many lines as it takes: half a set's name is not its name. */}
        {!concealed && item.kind === "secret" && (
          <SetChip
            line
            collection={item.collection}
            className="-mx-1 mt-0.5 [overflow-wrap:anywhere]"
          />
        )}
        {/* Any secret copy is tradeable now, single or not, so this is the only
            thing standing between somebody and giving away their only mythic.
            A marker rather than a dialog: visible, not in the way. */}
        {item.kind === "secret" && item.lastCopy && <LastCopyMark quiet={lastSaid && !selected} />}
        {/* Null for a standard finish — 70% of copies — so the metal only shows
            up where it means something. Same rule editionLabel applies everywhere. */}
        {finish && (
          <div
            className="text-badge font-semibold"
            style={{ color: editionStyle(toEdition(item.kind === "roster" ? item.edition : null)).accent }} // prettier-ignore
          >
            {finish}
          </div>
        )}
        {gain && (
          <div className="mt-0.5 text-meta text-muted-foreground">
            {gain.best && <b className="block text-mint">New best</b>}
            You own {gain.owned}
          </div>
        )}
        {/* The one line for both, so choosing a copy moves nothing. */}
        {copies > 1 && (
          <div
            className={cn(
              "text-meta",
              held?.after === 0 ? "font-bold text-warn" : "text-muted-foreground",
            )}
          >
            {held ? `${held.now} → ${held.after} held` : `${copies} copies`}
          </div>
        )}
      </div>
    </>
  );

  // Untradeable, and saying so where the card is: a card that simply vanishes
  // from the picker reads as data loss, which is what people actually report.
  if (blockedLabel) {
    return (
      <div className={cn(width, "shrink-0 opacity-40 grayscale")} aria-disabled="true">
        {body}
        <div className="mt-0.5 text-center text-meta font-semibold text-muted-foreground">
          {blockedLabel}
        </div>
      </div>
    );
  }

  if (!onClick) return <div className={cn(width, "shrink-0")}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        width,
        "nf-pickable relative shrink-0 rounded-[10px] p-1 text-left transition-[background-color,box-shadow] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]",
        selected && "bg-mint/10 ring-2 ring-mint",
      )}
    >
      {body}
      {selected && (
        <span aria-hidden className="nf-picked">
          <Check className="h-4 w-4" strokeWidth={3} />
        </span>
      )}
    </button>
  );
}

/**
 * `quiet` where it has been said once for the whole list. The card is still called one for somebody
 * who hears it, and has the line kept for it: choosing it brings the mark back and moves nothing.
 */
function LastCopyMark({ quiet }: { quiet: boolean }) {
  return (
    <div
      style={quiet ? { opacity: 0 } : undefined}
      className="flex items-center gap-1 text-meta font-bold text-warn"
    >
      <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
      Last copy
    </div>
  );
}

function CardStrip({
  items,
  since,
  lookup,
  conceal = false,
  backUrl = null,
}: {
  items: TradeItemView[];
  /** Cards that were in the swap and have no copy to draw any more. */
  since: readonly GoneCard[];
  lookup: RosterCardLookup;
  /** Hide the art on anything in this strip the viewer does not already hold. */
  conceal?: boolean;
  backUrl?: ImageUrlSet | string | null;
}) {
  if (items.length + since.length === 0) {
    // An item whose card has since been deleted is dropped on the way out, so a
    // side can arrive empty and must still render as something.
    return (
      <p className="text-meta">
        {UNKNOWN_CARDS}
        <span className="block text-muted-foreground">What was here is no longer around.</span>
      </p>
    );
  }
  return (
    <>
      {items.length > 0 && (
        <div className="flex snap-x snap-mandatory gap-2 overflow-x-auto scroll-px-1 pb-1">
          {items.map((item) => (
            <div key={item.kind === "secret" ? item.pullId : item.copyId} className="snap-start">
              <TradeItemTile
                item={item}
                lookup={lookup}
                concealed={conceal && item.viewerOwns === false}
                backUrl={backUrl}
              />
            </div>
          ))}
        </div>
      )}
      {since.length > 0 && (
        <p className="text-meta">
          {listed(since.map((card) => card.name))}
          {/* The record of a trade has the names. Which finish it was went with the copy. */}
          <span className="block text-muted-foreground">
            {since.length === 1
              ? "That copy is no longer around, and its finish is not on record."
              : "Those copies are no longer around, and their finishes are not on record."}
          </span>
        </p>
      )}
    </>
  );
}

/**
 * The status, and the only thing on an offer wearing its colour (§15).
 *
 * Lifted out of the header because a folded receipt needs it on the control that
 * opens it — a chip you have to expand a receipt to read is not a status.
 * Deliberately not exported: the shop has its own vocabulary and its own chip
 * (see marketStatusLabel), and one shared component would drag trade words into
 * it the first time either side gained a state.
 */
function StatusChip({ offer }: { offer: TradeOfferView }) {
  const tone = offerStatusTone(offer.status);
  return (
    <span
      className={cn(
        "nf-seal nf-mark",
        tone === "live"
          ? "text-violet"
          : tone === "won"
            ? "text-mint"
            : tone === "dead"
              ? "text-destructive"
              : "text-muted-foreground",
      )}
    >
      {offerStatusLabel(offer.status)}
    </span>
  );
}

/** One side of a settled offer: what is on it, and what was and has been sold since. */
type Side = { items: TradeItemView[]; since: readonly GoneCard[] };

/**
 * An offer in one line.
 *
 * `tradeItemsLabel` COUNTS roster cards — under a row of tiles that is fine. On a folded
 * receipt it is the only line there is, and a card-for-card swap would read "1 card for 1
 * card", which is nothing. So a foldable one names them, through the same `tradeItemName` and
 * the same one-a-side symmetry rule the confirm sheet uses: past one a side no sentence carries
 * the names anyway, and naming one side while counting the other reads as though the two were
 * different kinds of thing.
 *
 * "This for that" is a swap, and only one that happened. The rest says what was offered and what
 * was asked for, and that it came to nothing. A side nobody has a record of is said to be one, and
 * then how the offer ended is the part that is left to say.
 */
function summaryOf(
  { iAmProposer, iGive, iGet }: { iAmProposer: boolean; iGive: Side; iGet: Side },
  tone: ReturnType<typeof offerStatusTone>,
  named: boolean,
  rosterName: (eventParticipantId: string) => string,
): string {
  const size = ({ items, since }: Side) => items.length + since.length;
  const byName = named && size(iGive) <= 1 && size(iGet) <= 1;
  const say = ({ items, since }: Side) => {
    if (!byName) return tradeItemsLabel(items, since);
    return items[0] ? tradeItemName(items[0], rosterName) : nth(since, 0).name;
  };
  const won = tone === "live" || tone === "won";
  const [first, second] = won || iAmProposer ? [iGive, iGet] : [iGet, iGive];
  const [before, after] = won ? ["You gave", "You got"] : ["Offered", "Requested"];
  const end = tone === "dead" ? " No cards changed hands." : "";
  if (size(first) + size(second) === 0) {
    return `${UNKNOWN_CARDS}.${tone === "won" ? " The trade went through." : end}`;
  }
  if (size(first) === 0 || size(second) === 0) {
    const known = (side: Side) => (size(side) === 0 ? UNKNOWN_CARDS.toLowerCase() : say(side));
    return `${before}: ${known(first)}. ${after}: ${known(second)}.${end}`;
  }
  return won
    ? `${say(first)} for ${say(second)}`
    : `Offered ${say(first)}, requested ${say(second)}.${end}`;
}

/**
 * The two sides of a settled offer, opened.
 *
 * What was given and got only where something was. On an offer that was declined, taken back or ran
 * out those words said that a swap had happened.
 */
function Receipt({
  iAmProposer,
  iGive,
  iGet,
  tone,
  lookup,
  backUrl,
}: {
  iAmProposer: boolean;
  iGive: Side;
  iGet: Side;
  tone: ReturnType<typeof offerStatusTone>;
  lookup: RosterCardLookup;
  backUrl: ImageUrlSet | string | null;
}) {
  const won = tone === "won";
  const mine = { side: iGive, conceal: false, label: won ? "You gave" : iAmProposer ? "Offered" : "Requested" }; // prettier-ignore
  // What DID reach you is not concealed: toOfferViews marks the receiving side of an accepted
  // offer as owned, so a receipt draws the card that arrived even after you have traded it on.
  const theirs = { side: iGet, conceal: true, label: won ? "You got" : iAmProposer ? "Requested" : "Offered" }; // prettier-ignore
  // Whoever offered comes first, as in the line above it.
  const sides = won || iAmProposer ? [mine, theirs] : [theirs, mine];
  return (
    <div className="grid gap-3 border-t border-line p-4 sm:grid-cols-2">
      {sides.map(({ side, conceal, label }) => (
        <section key={label} aria-label={label} className="min-w-0">
          <h4 className={cn("nf-mark mb-2", conceal && won ? "text-mint" : "text-paper")}>
            {label}
          </h4>
          <CardStrip
            items={side.items}
            since={side.since}
            lookup={lookup}
            conceal={conceal}
            backUrl={backUrl}
          />
        </section>
      ))}
    </div>
  );
}

export type Retry = { run: () => void; busy: boolean };

/** In the place of the cards, and of the way to say yes to them. */
export function OfferUnread({ retry, className }: { retry: Retry; className?: string }) {
  return (
    <div role="status" className={className}>
      <p className="mb-3 text-warn">{OFFER_UNREAD}</p>
      <OfferButton tone="retract" onClick={retry.run} disabled={retry.busy}>
        Try again
      </OfferButton>
    </div>
  );
}

type TradeOfferCardProps = {
  offer: TradeOfferView;
  /** The viewer's participant id, which decides which side reads as "you". */
  me: string;
  nameOf: (participantId: string) => string;
  lookup: RosterCardLookup;
  /** Accept/decline/cancel buttons. Omitted for a settled offer. */
  actions?: ReactNode;
  /** The event's universal back, used to conceal art on the "you get" side. */
  backUrl?: ImageUrlSet | string | null;
  /** For the before and after under each card of a live offer. */
  heldOf?: HeldOf;
  /** And for what the cards that would arrive are worth next to those. */
  gainOf?: GainOf;
  /** Reads the offers again, for one whose cards could not all be loaded. */
  retry: Retry;
  /**
   * Just sent from the builder, so it can be found in an outbox of four.
   *
   * A ring in the success colour rather than a bloom (§15), and deliberately a
   * different colour from the pending ring below it: "this is the one you just
   * made" and "this is live" are two different claims about the same card. The
   * words half is the toast the route raises; this is only the marker.
   */
  highlighted?: boolean;
  /**
   * Folded to its heading and its one-line summary until somebody opens it.
   *
   * Only the receipts strip passes this. Ten settled offers, each a header, a
   * summary and two labelled rows of tiles stacked at 390, is five screens of
   * history sitting underneath the two lists that actually need answering — and
   * the plan this screen was built from asked for "Recently settled" to stay a
   * compact text-first section. A live offer is never foldable: the cards ARE
   * the offer, and folding one would hide the thing being asked about.
   */
  collapsible?: boolean;
};

export function TradeOfferCard({
  offer,
  me,
  nameOf,
  lookup,
  actions,
  backUrl = null,
  heldOf,
  gainOf,
  retry,
  highlighted = false,
  collapsible: foldable = false,
}: TradeOfferCardProps) {
  // Nothing in it to open while its cards are missing.
  const collapsible = foldable && offer.complete;
  const { iAmProposer, theirId, iGive, iGet, gaveSince, gotSince } = offerPerspective(offer, me);
  const sides = {
    iAmProposer,
    iGive: { items: iGive, since: gaveSince },
    iGet: { items: iGet, since: gotSince },
  };
  const tone = offerStatusTone(offer.status);
  const pending = tone === "live";

  const [open, setOpen] = useState(false);
  const folded = collapsible && !open;

  const theirName = nameOf(theirId);
  const settled = offer.resolvedAt ?? offer.createdAt;

  return (
    <article data-highlighted={highlighted ? "true" : undefined} className="nf-offer">
      {collapsible ? (
        // THE HEADING WRAPS THE BUTTON, never the other way round. A button's
        // children are presentational in ARIA, so an <h3> placed INSIDE one is
        // struck out of the accessibility tree entirely — a strip of ten
        // receipts would vanish from the heading rotor, which is the one way
        // anybody navigates a strip of ten of anything. (It is also invalid
        // HTML: <button> takes phrasing content and a heading is not.)
        <h3>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            // No `aria-controls`: the block below is not in the document while
            // this is shut, and that is the whole point — ten receipts must not
            // mount twenty HoloCards and fetch their art to be scrolled past.
            // An aria-controls naming an id that is not there is an invalid
            // value rather than a weaker hint, so aria-expanded carries it
            // alone, which is what it is for.
            className="nf-host w-full cursor-pointer text-left"
          >
            <OfferHost
              name={theirName}
              line={`${iAmProposer ? "Your offer" : "Their offer"} · ${timeAgo(settled, Date.now())}`}
            />
            <span className="ml-auto flex items-center gap-[11px]">
              <StatusChip offer={offer} />
              <ChevronDown
                aria-hidden
                className={cn(
                  "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
                  open && "rotate-180",
                )}
              />
            </span>
          </button>
        </h3>
      ) : (
        <div className="nf-host">
          <h3 className="contents">
            <OfferHost
              name={theirName}
              line={`${iAmProposer ? "You sent this" : "Wants to trade"} · ${timeAgo(offer.createdAt, Date.now())}`}
            />
          </h3>
          <StatusChip offer={offer} />
        </div>
      )}

      {/* The one-line version, which is also what the public feed shows. On a folded
          receipt it is the only part there IS, which is what makes the fold safe.
          Outside the button on purpose: inside, it would swallow text selection and
          stretch the control's accessible name past the facts it needs to carry. */}
      <p
        className={cn(
          "px-4 text-muted-foreground",
          pending ? "sr-only" : "pb-3 text-meta leading-relaxed",
        )}
      >
        {offer.complete && summaryOf(sides, tone, collapsible, (id: string) => lookup(id).name)}
      </p>

      {!offer.complete ? (
        <OfferUnread retry={retry} className="px-4 pb-4" />
      ) : pending ? (
        <TradeTable
          give={iGive}
          get={iGet}
          lookup={lookup}
          backUrl={backUrl}
          heldOf={heldOf}
          gainOf={gainOf}
        />
      ) : (
        !folded && <Receipt {...sides} tone={tone} lookup={lookup} backUrl={backUrl} />
      )}

      {actions && <div className="nf-deal">{actions}</div>}
    </article>
  );
}

function OfferHost({ name, line }: { name: string; line: string }) {
  return (
    <>
      <ParticipantAvatar name={name} size={40} className="rounded-full" />
      <span className="min-w-0 flex-[1_1_5.5rem]">
        <span className="block font-bold leading-tight [overflow-wrap:anywhere]">{name}</span>
        <span className="mt-0.5 block text-meta font-medium text-muted-foreground">{line}</span>
      </span>
    </>
  );
}
