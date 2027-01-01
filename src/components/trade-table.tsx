import type { ReactNode } from "react";
import { ArrowLeftRight, Eye, TriangleAlert } from "lucide-react";
import { TradeItemTile, type RosterCardLookup } from "@/components/trade-offer-card";
import type { HeldOf } from "@/hooks/use-held";
import type { ImageUrlSet } from "@/lib/media";
import type { GainOf } from "@/lib/trade-gain";
import { heldAfter, printsLost, tradeItemsLabel, type TradeItemView } from "@/lib/trades";

const keyOf = (item: TradeItemView) => (item.kind === "secret" ? item.pullId : item.copyId);

/** The finishes of a card that stay with whoever gives this copy of it, where those are others. */
export type KeepsOf = (item: TradeItemView) => string | null;

/** "3 → 2 held": what is in the vault now, and what will be. */
export function HeldDelta({
  held,
  keeps,
}: {
  held: ReturnType<typeof heldAfter>;
  keeps?: string | null;
}) {
  if (!held) return null;
  return (
    <span className="nf-delta" data-none={held.after === 0 || undefined}>
      {held.now} → {held.after} held
      {/* The count and the copies are two reads, and one of them can be the older. */}
      {keeps && held.after > 0 && <span className="block text-balance">You keep {keeps}</span>}
    </span>
  );
}

/**
 * The deal, laid out on the felt: what leaves on the left, what arrives on the right, and
 * under every card how many of it will be in the vault afterwards.
 *
 * One component for the offer, for the question before it is accepted and for the last look
 * before one is sent, so a trade is the same picture at every step of it.
 */
export function TradeTable({
  give,
  get,
  lookup,
  backUrl,
  heldOf,
  gainOf,
  keepsOf,
  compact = false,
}: {
  give: TradeItemView[];
  get: TradeItemView[];
  lookup: RosterCardLookup;
  /** The event's universal back, shown instead of art the viewer has not pulled. */
  backUrl: ImageUrlSet | string | null;
  heldOf?: HeldOf;
  gainOf?: GainOf;
  keepsOf?: KeepsOf;
  /** Inside a sheet, over buttons that have to stay on the screen. */
  compact?: boolean;
}) {
  const side = (label: string, items: TradeItemView[], conceal: boolean) => (
    <section aria-label={label} className="nf-tray">
      <h4 className="nf-mark">{label}</h4>
      {items.length === 0 ? (
        // An item whose card has since been deleted is dropped on the way out, so a
        // side can arrive empty and must still render as something.
        <p className="text-meta">Nothing left on this side.</p>
      ) : (
        <ul className="nf-pile" data-count={items.length}>
          {items.map((item) => {
            return (
              <li key={keyOf(item)}>
                <TradeItemTile
                  item={item}
                  lookup={lookup}
                  size="felt"
                  // Their side only: what you are being offered can include art you have
                  // never pulled, and an offer should not be a way to see it.
                  concealed={conceal && item.viewerOwns === false}
                  gain={conceal ? gainOf?.(item, give) : null}
                  backUrl={backUrl}
                />
                <HeldDelta
                  held={heldAfter(item, heldOf?.(item), give, get)}
                  keeps={conceal ? null : keepsOf?.(item)}
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
  return (
    <div
      className="nf-felt"
      data-compact={compact ? "" : undefined}
      // Half of a phone is no room for two cards and the names of both.
      data-rows={give.length > 1 || get.length > 1 ? "" : undefined}
    >
      {side("You give", give, false)}
      <span aria-hidden className="nf-cross">
        <ArrowLeftRight className="h-[22px] w-[22px]" strokeWidth={2.5} />
      </span>
      {side("You get", get, true)}
    </div>
  );
}

/** Which prints a side leaves its owner with none of, in the one set of words there is for it. */
export function LeavesNone({ who, items }: { who: string; items: readonly TradeItemView[] }) {
  const lost = printsLost(items);
  if (lost.length === 0) return null;
  return (
    <span className="block">
      {who} will have no copy of <b>{lost.join(" or ")}</b> left.
    </span>
  );
}

/**
 * Said once and in words, before anybody says yes: which prints a deal would leave somebody
 * with none of. The same words over an offer being built and over one being answered.
 */
export function LastCopyWarning({
  give,
  get,
  theirName,
}: {
  give: readonly TradeItemView[];
  get: readonly TradeItemView[];
  theirName: string;
}) {
  if (printsLost([...give, ...get]).length === 0) return null;
  return (
    <DealWarning>
      <LeavesNone who="You" items={give} />
      <LeavesNone who={theirName} items={get} />
    </DealWarning>
  );
}

/**
 * Who gets to know, over the button that commits to it.
 *
 * In the words the feed will use, so nobody is left to wonder what of it is told: its line
 * counts the roster cards, names every secret and says who the two of them were (`TradeFeedPanel`
 * is where it is read, and `getTradeFeed` answers anybody). "Its event's", because an offer left
 * over from an earlier combine is filed under that one, and not in the feed on the screen now.
 */
export function WhoSees({
  give,
  get,
  until,
}: {
  /** The one who made the offer, and then the one who took it. That is the feed's order. */
  give: readonly TradeItemView[];
  get: readonly TradeItemView[];
  /** What has to happen first, and who can see it up to then. */
  until: string;
}) {
  return (
    <p className="mt-3 flex items-start gap-2 text-sm text-muted-foreground">
      <Eye aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {until} the trade is public: the whole league can see both your names and “
        {tradeItemsLabel(give)} for {tradeItemsLabel(get)}” in its event’s trade feed.
      </span>
    </p>
  );
}

/** A consequence, in words, over the button that has it. */
export function DealWarning({ children }: { children: ReactNode }) {
  return (
    <p className="nf-warning">
      <TriangleAlert aria-hidden className="h-5 w-5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
