import { useState } from "react";
import { motion } from "motion/react";
import { SellSpareDialog } from "@/components/sell-spare-dialog";
import { pulledIdOf } from "@/components/viewer-cards";
import { offlineReason } from "@/hooks/use-online";
import { useSetName } from "@/hooks/use-secret-collections";
import { heldByLabel } from "@/lib/card-pulls";
import { EASE_OUT } from "@/lib/motion";
import { formatFullDay, plural } from "@/lib/format";
import { copiesAfterSale, type PackIssue } from "@/lib/pack";
import { slotDetail, slotName, slotNews } from "@/lib/pull-news";
import type { StandSlot } from "@/lib/stand-view";

const STAMP = { new: "New", upgrade: "Upgrade", duplicate: "Spare" } as const;

/**
 * What came out of the pack, a line to a card.
 *
 * What each card was at the moment it was pulled, which a sale or a trade later the same day
 * does not undo. The set is on every line because the same face can be printed in more than
 * one of them, and a print from one set never counts towards another.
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
  offline: boolean;
}) {
  // The slot whose "Sell for" was tapped, while its question is open.
  const [selling, setSelling] = useState<number | null>(null);
  const target = selling == null ? null : slots[selling];
  const setName = useSetName();
  // The one count this pack could have moved. Under a pack of secrets it read as a verdict
  // on them: three new prints, and "0 / 18" at the foot of the receipt.
  const moved = slots.some(({ slot }, i) => slot.kind === "roster" && revealed.includes(i));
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
            const { slot, sellValue } = stand;
            const turned = revealed.includes(i);
            const news = turned ? slotNews(stand) : null;
            const soldFor = sold?.[i];
            const id = turned ? pulledIdOf(stand) : null;
            const detail = [
              slot.kind === "secret" ? setName(slot.card.collection) : "Roster",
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
                    ) : sellValue && onSell && (slot.kind !== "secret" || slot.pullId) ? (
                      <button
                        type="button"
                        onClick={() => setSelling(i)}
                        disabled={offline}
                        {...offlineReason(offline)}
                        className="nf-receipt-act"
                      >
                        Sell for {sellValue}
                      </button>
                    ) : null}
                  </>
                )}
              </motion.li>
            );
          })}
        </ul>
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
      {onSell && selling != null && target?.sellValue && (
        <SellSpareDialog
          key={selling}
          open
          onOpenChange={(next) => {
            if (!next) setSelling(null);
          }}
          name={slotName(target)}
          value={target.sellValue}
          copiesLeft={copiesAfterSale(target)}
          onConfirm={() => onSell(selling)}
        />
      )}
    </>
  );
}
