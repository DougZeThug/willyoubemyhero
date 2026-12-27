import { useState, type ReactNode } from "react";
import { Check, ChevronDown, TriangleAlert } from "lucide-react";
import { ParticipantAvatar } from "@/components/participant-avatar";
import { TradeTable } from "@/components/trade-table";
import type { HeldOf } from "@/hooks/use-held";
import { timeAgo } from "@/lib/format";
import { HoloCard } from "@/components/holo-card";
import { SealedBack } from "@/components/pack-card-back";
import { rarityStyle, type Rarity } from "@/lib/card-rarity";
import { editionLabel, editionStyle, toEdition } from "@/lib/card-edition";
import type { ImageUrlSet } from "@/lib/media";
import { secretFoil } from "@/lib/secret-cards";
import { secretTierStyle } from "@/lib/secret-rarity";
import { LevelPips } from "@/components/level-pips";
import { SetChip } from "@/components/set-chip";
import { OfferButton } from "@/components/offer-button";
import {
  OFFER_UNREAD,
  offerPerspective,
  offerStatusLabel,
  offerStatusTone,
  tradeItemBareName,
  tradeItemName,
  tradeItemsLabel,
  type TradeItemView,
  type TradeOfferView,
} from "@/lib/trades";
import { cn, nth } from "@/lib/utils";

/** Everything the card needs to turn an event_participant_id into a face. */
export type RosterCardLookup = (eventParticipantId: string) => {
  name: string;
  /** Whatever HoloCard takes — a srcset from useEventCardUrls, or a bare url. */
  frontUrl: ImageUrlSet | string | null;
  rarity: Rarity;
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
            big ? "line-clamp-2 text-[0.875rem]" : "truncate text-meta",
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
        {!concealed && item.kind === "secret" && <SetChip collection={item.collection} />}
        {/* Any secret copy is tradeable now, single or not, so this is the only
            thing standing between somebody and giving away their only mythic.
            A marker rather than a dialog: visible, not in the way. */}
        {item.kind === "secret" && item.lastCopy && (
          <div className="flex items-center gap-1 text-meta font-bold text-warn">
            <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
            Last copy
          </div>
        )}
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

function CardStrip({
  items,
  lookup,
  conceal = false,
  backUrl = null,
}: {
  items: TradeItemView[];
  lookup: RosterCardLookup;
  /** Hide the art on anything in this strip the viewer does not already hold. */
  conceal?: boolean;
  backUrl?: ImageUrlSet | string | null;
}) {
  if (items.length === 0) {
    // An item whose card has since been deleted is dropped on the way out, so a
    // side can arrive empty and must still render as something.
    return <p className="text-meta text-muted-foreground">Nothing left on this side.</p>;
  }
  return (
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

/**
 * An offer in one line.
 *
 * `tradeItemsLabel` COUNTS roster cards — under a row of tiles that is fine. On a folded
 * receipt it is the only line there is, and a card-for-card swap would read "1 card for 1
 * card", which is nothing. So a foldable one names them, through the same `tradeItemName` and
 * the same one-a-side symmetry rule the confirm sheet uses: past one a side no sentence carries
 * the names anyway, and naming one side while counting the other reads as though the two were
 * different kinds of thing.
 */
function summaryOf(
  { iGive, iGet }: Pick<ReturnType<typeof offerPerspective>, "iGive" | "iGet">,
  named: boolean,
  rosterName: (eventParticipantId: string) => string,
): string {
  const say =
    named && iGive.length === 1 && iGet.length === 1
      ? (items: TradeItemView[]) => tradeItemName(nth(items, 0), rosterName)
      : tradeItemsLabel;
  return `${say(iGive)} for ${say(iGet)}`;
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
  retry,
  highlighted = false,
  collapsible: foldable = false,
}: TradeOfferCardProps) {
  // Nothing in it to open while its cards are missing.
  const collapsible = foldable && offer.complete;
  const { iAmProposer, theirId, iGive, iGet } = offerPerspective(offer, me);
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
            <StatusChip offer={offer} />
            <ChevronDown
              aria-hidden
              className={cn(
                "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
                open && "rotate-180",
              )}
            />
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
        {offer.complete && summaryOf({ iGive, iGet }, collapsible, (id: string) => lookup(id).name)}
      </p>

      {!offer.complete ? (
        <OfferUnread retry={retry} className="px-4 pb-4" />
      ) : pending ? (
        <TradeTable give={iGive} get={iGet} lookup={lookup} backUrl={backUrl} heldOf={heldOf} />
      ) : (
        !folded && (
          <div className="grid gap-3 border-t border-line p-4 sm:grid-cols-2">
            <section aria-label="You give" className="min-w-0">
              <h4 className="nf-mark mb-2 text-paper">You gave</h4>
              <CardStrip items={iGive} lookup={lookup} />
            </section>
            <section aria-label="You get" className="min-w-0">
              <h4 className="nf-mark mb-2 text-mint">You got</h4>
              {/* What DID reach you is not concealed: toOfferViews marks the receiving
                  side of an accepted offer as owned, so a receipt draws the card that
                  arrived even after you have traded it on. */}
              <CardStrip items={iGet} lookup={lookup} conceal backUrl={backUrl} />
            </section>
          </div>
        )
      )}

      {actions && <div className="nf-deal">{actions}</div>}
    </article>
  );
}

function OfferHost({ name, line }: { name: string; line: string }) {
  return (
    <>
      <ParticipantAvatar name={name} size={40} className="rounded-full" />
      <span className="min-w-0 flex-1">
        <span className="block font-bold leading-tight [overflow-wrap:anywhere]">{name}</span>
        <span className="mt-0.5 block text-meta font-medium text-muted-foreground">{line}</span>
      </span>
    </>
  );
}
