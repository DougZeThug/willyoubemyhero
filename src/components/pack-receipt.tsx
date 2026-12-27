import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { motion } from "motion/react";
import { SellSpareDialog } from "@/components/sell-spare-dialog";
import { offlineReason } from "@/hooks/use-online";
import { packedByLabel } from "@/lib/card-pulls";
import { EASE_OUT } from "@/lib/motion";
import { copiesAfterSale } from "@/lib/pack";
import { slotDetail, slotName, slotNews } from "@/lib/pull-news";
import type { StandSlot } from "@/lib/stand-view";

const STAMP = { new: "New", upgrade: "Upgrade", duplicate: "Spare" } as const;

/**
 * What came out of the pack, a line to a card.
 *
 * What each card was at the moment it was pulled, which a sale or a trade later the same day
 * does not undo.
 */
export function PackReceipt({
  slots,
  revealed,
  pullCounts,
  collected,
  total,
  onSell,
  sold,
  offline,
}: {
  slots: StandSlot[];
  revealed: number[];
  pullCounts: Record<string, number> | undefined;
  collected: number;
  total: number;
  onSell?: (index: number) => Promise<string | null>;
  sold?: Record<number, number>;
  offline: boolean;
}) {
  // The slot whose "Sell for" was tapped, while its question is open.
  const [selling, setSelling] = useState<number | null>(null);
  const target = selling == null ? null : slots[selling];
  return (
    <>
      <section className="nf-receipt" aria-label="Pack record">
        <div className="nf-receipt-head">
          <span>Pack record</span>
          <span>{slots.length} cards</span>
        </div>
        <ul>
          {slots.map((stand, i) => {
            const { slot, sellValue } = stand;
            const turned = revealed.includes(i);
            const news = turned ? slotNews(stand) : null;
            const soldFor = sold?.[i];
            const detail = [
              slotDetail(stand).text,
              slot.kind === "secret"
                ? slot.completedCollection && `Finished ${slot.completedCollection.label}`
                : packedByLabel(pullCounts?.[slot.id]),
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
                    {/* A secret has no address of its own, so its name is not a link. */}
                    {slot.kind === "secret" ? (
                      <span className="nf-receipt-what">
                        <span className="nf-receipt-name">{slotName(stand)}</span>
                        <span className="nf-receipt-detail">{detail.join(" · ")}</span>
                      </span>
                    ) : (
                      <Link
                        to="/players/$id"
                        params={{ id: slot.id }}
                        className="nf-receipt-what flex min-h-11 flex-col justify-center"
                      >
                        <span className="nf-receipt-name">{slotName(stand)}</span>
                        <span className="nf-receipt-detail">{detail.join(" · ")}</span>
                      </Link>
                    )}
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
        <div className="nf-receipt-head mb-2 border-t border-b-0 pt-2.5 pb-0">
          <span>Collected</span>
          <span data-testid="collected-count">
            {collected} / {total}
          </span>
        </div>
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
