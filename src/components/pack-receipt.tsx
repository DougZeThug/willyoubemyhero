import { useRef, useState } from "react";
import { motion } from "motion/react";
import { SellSpareDialog } from "@/components/sell-spare-dialog";
import { pulledIdOf } from "@/components/viewer-cards";
import { offlineReason } from "@/hooks/use-online";
import { useSetName } from "@/hooks/use-secret-collections";
import { heldByLabel } from "@/lib/card-pulls";
import { EASE_OUT } from "@/lib/motion";
import { formatFullDay, plural } from "@/lib/format";
import type { PackIssue } from "@/lib/pack";
import { dealtFinish, NOW_SAYS } from "@/lib/pack-now";
import { slotDetail, slotName, slotNews } from "@/lib/pull-news";
import type { StandSlot } from "@/lib/stand-view";

const STAMP = { new: "New", upgrade: "Upgrade", duplicate: "Spare" } as const;

/**
 * What came out of the pack, a line to a card.
 *
 * What each card was at the moment it was pulled, which a sale or a trade later the same day
 * does not undo. What can be done with it is about today, and stands at the end of the line: a
 * price only for a copy that is still here and free to go, and a word about any other. The set
 * is on every line because the same face can be printed in more than one of them, and a print
 * from one set never counts towards another.
 */
export function PackReceipt({
  slots,
  issue,
  revealed,
  pullCounts,
  progress,
  onLook,
  onSell,
  sold,
  onRecheck,
  offline,
}: {
  slots: StandSlot[];
  issue: PackIssue;
  revealed: number[];
  pullCounts: Record<string, number> | undefined;
  /** Roster cards held out of how many there are, or null while either is unknown. */
  progress: { collected: number; total: number } | null;
  /** Hold one of them up, by its sleeve's name. */
  onLook: (id: string) => void;
  onSell?: (index: number) => Promise<string | null>;
  sold?: Record<number, number>;
  /** Ask again what they still hold: after a read that failed, and before anything is sold. */
  onRecheck?: () => void;
  offline: boolean;
}) {
  // The slot whose "Sell for" was tapped, while its question is open, at the price it said.
  const [selling, setSelling] = useState<{ slot: number; value: number } | null>(null);
  const target = selling && slots[selling.slot];
  // And its line, which outlives the price on it: a sale takes that away, and so does an answer
  // that the card has gone. The focus goes back to the button that was pressed or else to the card.
  const line = useRef<Element | null>(null);
  const backToLine = () => {
    const on = (button: string) =>
      line.current?.querySelector<HTMLElement>(`button.${button}:enabled`);
    (on("nf-receipt-act") ?? on("nf-receipt-what"))?.focus({ preventScroll: true });
  };
  const setName = useSetName();
  const setOf = ({ slot }: StandSlot) =>
    slot.kind === "secret" ? setName(slot.card.collection) : "Roster";
  // The one count this pack could have moved. Under a pack of secrets it read as a verdict
  // on them: three new prints, and "0 / 18" at the foot of the receipt.
  const moved = slots.some(({ slot }, i) => slot.kind === "roster" && revealed.includes(i));
  /** Whether a line had a price on it. Of any other, only that it has left is news. */
  const priced = ({ sellValue }: StandSlot) => sellValue !== null && onSell !== undefined;
  /** "Bean Ashby, Pets, Common": which of the lines it is, for a button that says only a price. */
  const called = (stand: StandSlot) =>
    [slotName(stand), setOf(stand), slotDetail(stand).text].filter(Boolean).join(", ");
  const names = slots.map((stand, i) => (revealed.includes(i) ? called(stand) : null));
  /** With its place in the pack where another card that is up goes by all of that too. */
  const saleOf = (i: number) =>
    names.indexOf(names[i]!) === names.lastIndexOf(names[i]!)
      ? names[i]
      : `${names[i]}, card ${i + 1} of ${slots.length}`;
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
        <ul>
          {slots.map((stand, i) => {
            const { slot, sellValue, now } = stand;
            const turned = revealed.includes(i);
            const news = turned ? slotNews(stand) : null;
            const soldFor = sold?.[i];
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
                key={slot.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: 0.12 + i * 0.07, ease: EASE_OUT }}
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
                    {soldFor != null ? (
                      <span className="nf-receipt-detail">Sold · +{soldFor}</span>
                    ) : now === "held" || now === "confirming" ? (
                      priced(stand) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            line.current = e.currentTarget.closest("li");
                            setSelling({ slot: i, value: sellValue ?? 0 });
                            // Any secret copy can go, the last one too, so what would stay is
                            // asked now and not quoted from whenever this screen last heard.
                            onRecheck?.();
                          }}
                          disabled={offline}
                          {...offlineReason(offline)}
                          // Three of them in a row read "Sell for 15" to whoever goes by ear.
                          aria-label={`Sell for ${sellValue} dust, ${saleOf(i)}`}
                          className="nf-receipt-act"
                        >
                          Sell for {sellValue}
                        </button>
                      )
                    ) : now === "gone" || (now && priced(stand)) ? (
                      <span className="nf-receipt-detail nf-receipt-now">{NOW_SAYS[now]}</span>
                    ) : null}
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
      {onSell && selling && target && (
        <SellSpareDialog
          key={selling.slot}
          open
          onOpenChange={(next) => {
            if (!next) setSelling(null);
          }}
          name={slotName(target)}
          set={setOf(target)}
          finish={dealtFinish(target.slot)}
          value={selling.value}
          // The other phone can take it away under the question. Gone by this very sale is not that.
          now={sold?.[selling.slot] != null ? "held" : target.now}
          others={target.others ?? null}
          offline={offline}
          onConfirm={() => onSell(selling.slot)}
          onRecheck={onRecheck}
          onClosed={backToLine}
        />
      )}
    </>
  );
}
