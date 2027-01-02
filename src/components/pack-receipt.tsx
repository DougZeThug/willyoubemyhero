import { WishInterest } from "./wish-interest";
import { useRef, useState } from "react";
import { motion } from "motion/react";
import { SellSpareDialog } from "@/components/sell-spare-dialog";
import { CompareCopies, SpareAct } from "@/components/spare-act";
import { pulledIdOf } from "@/components/viewer-cards";
import { leaveLine, useLineReturn } from "@/hooks/use-line-return";
import { offlineReason } from "@/hooks/use-online";
import { useSlotNames } from "@/hooks/use-slot-names";
import { heldByLabel } from "@/lib/card-pulls";
import { EASE_OUT } from "@/lib/motion";
import { formatFullDay, plural } from "@/lib/format";
import type { PackIssue } from "@/lib/pack";
import { agreedSale, type AgreedSale } from "@/lib/agreed-sale";
import { dealtAs, NOW_SAYS, type HeldCopy } from "@/lib/pack-now";
import { slotDetail, slotName, slotNews } from "@/lib/pull-news";
import type { StandSlot } from "@/lib/stand-view";

/** What is being asked about: the copy a slot dealt, or another of the card that was chosen by name. */
type Selling = { slot: number; value: number; other?: HeldCopy };

/** Where that is today, and the copies that would stay. */
function saleOf({ other }: Selling, stand: StandSlot) {
  if (!other) return { now: stand.now, others: stand.others ?? null };
  // An answer that cannot count them is none, and is not one that is still to come either.
  if (!stand.all) {
    return { now: stand.now === "checking" ? stand.now : ("unread" as const), others: null };
  }
  const copy = stand.all.find(({ id }) => id === other.id);
  const same = copy?.finish === other.finish && copy.value === other.value;
  return {
    now: !copy ? ("gone" as const) : same || copy.committed ? copy.now : ("changed" as const),
    others: stand.all.filter((one) => one !== copy),
  };
}

/** A line by its place in the pack and by the card, as one entry of the history remembers it. */
const lineName = ({ place, slot }: StandSlot) => `${place} ${slot.id}`;

const STAMP = { new: "New", upgrade: "Upgrade", duplicate: "Spare" } as const;

/**
 * What came out of the pack, a line to a card.
 *
 * What each card was at the moment it was pulled, which a sale or a trade later the same day
 * does not undo. What can be done with it is about today, and stands at the end of the line: a
 * trade or a sale for a copy that is still here and free to go, and a word about any other. The set
 * is on every line because the same face can be printed in more than one of them, and a print
 * from one set never counts towards another.
 */
export function PackReceipt({
  wishDay,
  slots,
  issue,
  revealed,
  pullCounts,
  progress,
  onLook,
  onSell,
  onTrade,
  sold,
  onRecheck,
  offline,
}: {
  wishDay?: string | null;
  slots: StandSlot[];
  issue: PackIssue;
  revealed: number[];
  pullCounts: Record<string, number> | undefined;
  /** Roster cards held out of how many there are, or null while either is unknown. */
  progress: { collected: number; total: number } | null;
  /** Hold one of them up, by its sleeve's name. */
  onLook: (id: string) => void;
  /** The copy in this slot, or another one of the card, which is named then. */
  onSell?: (index: number, agreed: AgreedSale, other?: HeldCopy) => Promise<string | null>;
  /** Off to the Trading Post with the copy in this slot in mind, or with another by its own id. */
  onTrade?: (index: number, copyId?: string) => void;
  sold?: Record<number, number>;
  /** Ask again what they still hold: after a read that failed, and before anything is sold. */
  onRecheck?: () => void;
  offline: boolean;
}) {
  // The slot whose sale was tapped, while its question is open, at the price it said.
  const [selling, setSelling] = useState<Selling | null>(null);
  // Another copy than the pack's, sold from here: by its line, which goes on being about a card
  // they have.
  const [parted, setParted] = useState<Record<string, HeldCopy>>({});
  const target = selling && slots[selling.slot];
  const sale = target && saleOf(selling, target);
  const going = target && (selling.other ?? dealtAs(target.slot));
  // The line last pressed, which outlives the button at its end: a sale takes that away, and so
  // does an answer that the card has gone. The focus goes back to that button or else to the card.
  const line = useRef<Element | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const backToLine = () => {
    const on = (button: string) =>
      line.current?.querySelector<HTMLElement>(`button.${button}:enabled`);
    (on("nf-receipt-act") ?? on("nf-receipt-what"))?.focus({ preventScroll: true });
  };
  // From the Trading Post, with the offer made or let go.
  const cameBack = useLineReturn({
    list,
    lines: slots.map(lineName),
    unknown: (i) => slots[i]?.now === "checking",
    focus: (el) => {
      line.current = el;
      backToLine();
    },
  });
  const askToSell = (sale: Selling) => {
    setSelling(sale);
    // Any secret copy can go, the last one too, so what would stay is asked now and not quoted
    // from whenever this screen last heard.
    onRecheck?.();
  };
  const { setOf, nameOf } = useSlotNames(slots, revealed);
  // The one count this pack could have moved. Under a pack of secrets it read as a verdict
  // on them: three new prints, and "0 / 18" at the foot of the receipt.
  const moved = slots.some(({ slot }, i) => slot.kind === "roster" && revealed.includes(i));
  /** Whether a line had a price on it. */
  const priced = ({ sellValue }: StandSlot) => sellValue !== null && onSell !== undefined;
  // Of any card and not only one with a price: a print that is worth nothing can have left too.
  const unread = slots.some((s, i) => revealed.includes(i) && s.now === "unread");
  return (
    <>
      <section className="nf-receipt" aria-label="Pack record">
        <div className="nf-receipt-head">
          <span>Pack record</span>
          <span>
            {formatFullDay(issue.day)} · {plural(slots.length, "card")}
          </span>
        </div>
        <ul ref={list}>
          {slots.map((stand, i) => {
            const { slot } = stand;
            const turned = revealed.includes(i);
            const news = turned ? slotNews(stand) : null;
            const id = turned ? pulledIdOf(stand) : null;
            const detail = [
              setOf(stand),
              slotDetail(stand).text,
              slot.kind === "secret"
                ? slot.completedCollection && `Finished ${slot.completedCollection.label}`
                : heldByLabel(pullCounts?.[slot.id]),
            ].filter(Boolean);
            return (
              <motion.li
                // By its place: one card can be in a pack twice.
                key={stand.place}
                // Dealt in once, and not again under somebody coming back to one of them.
                initial={!cameBack && { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: 0.12 + i * 0.07, ease: EASE_OUT }}
                onClickCapture={(e) => {
                  line.current = e.currentTarget;
                }}
              >
                {!turned ? (
                  <span className="nf-receipt-what nf-receipt-detail">Still face down</span>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={id === null}
                      onClick={() => {
                        if (id !== null) onLook(id);
                      }}
                      className="nf-receipt-what flex min-h-11 flex-col justify-center text-left"
                    >
                      <span className="nf-receipt-name">{slotName(stand)}</span>
                      <span className="nf-receipt-detail">{detail.join(" · ")}</span>
                    </button>
                    {news && (
                      <span className="nf-receipt-stamp" data-kind={news.kind} title={news.text}>
                        {STAMP[news.kind]}
                      </span>
                    )}
                    <LineEnd
                      stand={stand}
                      upgrade={news?.kind === "upgrade"}
                      priced={priced(stand)}
                      soldFor={sold?.[i]}
                      parted={parted[stand.place]}
                      name={nameOf(i)}
                      offline={offline}
                      onSell={(value, other) => askToSell({ slot: i, value, other })}
                      onTrade={
                        onTrade &&
                        ((copyId) => {
                          if (line.current) leaveLine(lineName(stand), line.current);
                          onTrade(i, copyId);
                        })
                      }
                      onGone={backToLine}
                    />
                    {wishDay && (
                      <WishInterest
                        day={wishDay}
                        slot={
                          stand.now === "held" || stand.now === "offer" || stand.now === "market"
                            ? i
                            : -1
                        }
                        leave={() => {
                          if (line.current) leaveLine(lineName(stand), line.current);
                        }}
                      />
                    )}
                  </>
                )}
              </motion.li>
            );
          })}
        </ul>
        {unread && onRecheck && (
          <div className="nf-receipt-retry">
            <p role="status">Couldn’t check which of these you still have.</p>
            <button
              type="button"
              onClick={onRecheck}
              disabled={offline}
              {...offlineReason(offline)}
              className="nf-receipt-act"
            >
              Try again
            </button>
          </div>
        )}
        {moved && progress && (
          <div className="nf-receipt-head mb-2 border-t border-b-0 pt-2.5 pb-0">
            <span>Roster progress</span>
            <span data-testid="collected-count">
              {progress.collected} / {progress.total}
            </span>
          </div>
        )}
      </section>

      {/* One dialog for the receipt, pointed at whichever line was tapped, and keyed on it so a
          refusal said about one card is not shown on the next. */}
      {onSell && target && sale && going && (
        <SellSpareDialog
          key={`${selling.slot} ${selling.other?.id ?? ""}`}
          open
          onOpenChange={(next) => {
            if (!next) setSelling(null);
          }}
          name={slotName(target)}
          set={setOf(target)}
          finish={going.finish}
          value={selling.value}
          {...sale}
          // The other phone can take it away under the question. Gone by this very sale is not that.
          {...((sold?.[selling.slot] != null || parted[target.place]) && { now: "held" })}
          offline={offline}
          onConfirm={async () => {
            const { slot, value, other } = selling;
            // By what stands in the question: while nobody can say what stays there is no selling.
            const agreed = agreedSale({ grade: going.grade, value }, sale.others ?? []);
            const refused = await onSell(slot, agreed, other);
            if (!refused && other) setParted((was) => ({ ...was, [target.place]: other }));
            return refused;
          }}
          onRecheck={onRecheck}
          onClosed={backToLine}
        />
      )}
    </>
  );
}

/** What a line ends in: something to do about its copy, or a word on where that has gone. */
function LineEnd({
  stand: { now, sellValue, others, all },
  upgrade,
  priced,
  soldFor,
  parted,
  name,
  offline,
  onSell,
  onTrade,
  onGone,
}: {
  stand: StandSlot;
  upgrade: boolean;
  priced: boolean;
  /** Dust its own copy went for on this screen, and the other copy that did. */
  soldFor: number | undefined;
  parted: HeldCopy | undefined;
  name: { short: string; full: string };
  offline: boolean;
  onSell: (value: number, other?: HeldCopy) => void;
  onTrade?: (copyId?: string) => void;
  onGone: () => void;
}) {
  if (soldFor != null) return <span className="nf-receipt-detail">Sold · +{soldFor}</span>;
  if (parted) {
    return (
      <span className="nf-receipt-detail">
        {parted.finish} sold · +{parted.value}
      </span>
    );
  }
  if (now !== "held" && now !== "confirming") {
    // Of one without a price on it only that it has left is news.
    if (!now || (now !== "gone" && !priced)) return null;
    return <span className="nf-receipt-detail nf-receipt-now">{NOW_SAYS[now]}</span>;
  }
  if (!priced) return null;
  const doing = { name: name.full, offline, onGone };
  // Only where another copy stays: the last one is no spare to hand on.
  const more = onTrade && others?.length ? onTrade : undefined;
  if (more && upgrade && all) {
    return (
      <CompareCopies
        {...doing}
        short={name.short}
        copies={all}
        onTrade={(copy) => more(copy.id)}
        onSell={(copy) => onSell(copy.value, copy.dealt ? undefined : copy)}
      />
    );
  }
  return (
    <SpareAct
      {...doing}
      value={sellValue ?? 0}
      onTrade={more && (() => more())}
      onSell={() => onSell(sellValue ?? 0)}
    />
  );
}
