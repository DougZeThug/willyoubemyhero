import { useState } from "react";
import { motion } from "motion/react";
import { CardBackPanel } from "@/components/card-back-panel";
import { HoloCard } from "@/components/holo-card";
import { PackCardBack } from "@/components/pack-card-back";
import { PrintImage } from "@/components/print-image";
import { MarketSheet } from "@/components/quote-panel";
import { SecretBackPanel } from "@/components/secret-back-panel";
import type { StatsBundle } from "@/lib/card-stats";
import type { CardUrls, ImageUrlSet } from "@/lib/media";
import { slotDetail, slotName } from "@/lib/pull-news";
import { secretFront } from "@/lib/secret-cards";
import type { StandSlot } from "@/lib/stand-view";

/** The pack fanned out to be looked at, and any one of them held up on a tap. */
export function PackRoll({
  slots,
  bundle,
  cards,
  revealed,
  universalBack,
}: {
  slots: StandSlot[];
  bundle: StatsBundle | null | undefined;
  cards: Record<string, CardUrls> | undefined;
  revealed: number[];
  universalBack: ImageUrlSet | null;
}) {
  // The print that was tapped.
  const [held, setHeld] = useState<number | null>(null);
  const inHand = held == null ? null : (slots[held] ?? null);
  return (
    <>
      <div className="nf-roll" data-count={slots.length}>
        {slots.map((stand, i) => {
          const { slot } = stand;
          const turned = revealed.includes(i);
          const front =
            slot.kind === "secret" ? secretFront(slot.card) : (cards?.[slot.id]?.front ?? null);
          return (
            <button
              key={slot.id}
              type="button"
              data-testid="summary-card"
              className="nf-roll-card"
              disabled={!turned}
              onClick={() => setHeld(i)}
              aria-label={turned ? `Look at ${slotName(stand)}` : "A card still face down"}
            >
              {/* The layout id is shared with the stand, so the card flies here from where it
                  was looked at instead of appearing. */}
              <motion.div
                layoutId={`pack-card-${slot.id}`}
                transition={{ type: "spring", stiffness: 260, damping: 28, delay: i * 0.06 }}
                className="h-full w-full overflow-hidden rounded-[5%/3.6%] shadow-[0_8px_18px_oklch(0.12_0.04_283/80%)]"
              >
                {turned ? (
                  <PrintImage url={front} name={slotName(stand)} />
                ) : (
                  <PackCardBack art={universalBack} className="rounded-none" />
                )}
              </motion.div>
            </button>
          );
        })}
      </div>

      <MarketSheet
        open={inHand !== null}
        onClose={() => setHeld(null)}
        title={inHand ? slotName(inHand) : ""}
        description={inHand ? slotDetail(inHand).text : ""}
      >
        {inHand && (
          <div className="mx-auto w-full max-w-[250px] pb-2">
            <HoloCard
              frontUrl={
                inHand.slot.kind === "secret"
                  ? secretFront(inHand.slot.card)
                  : (cards?.[inHand.slot.id]?.front ?? null)
              }
              backUrl={
                inHand.slot.kind === "secret"
                  ? universalBack
                  : (cards?.[inHand.slot.id]?.back ?? null)
              }
              name={slotName(inHand)}
              rarity={inHand.rarity}
              edition={inHand.edition ?? "standard"}
              tilt="hero"
              backContent={
                inHand.slot.kind === "secret" ? (
                  <SecretBackPanel card={inHand.slot.card} rarity={inHand.rarity} />
                ) : inHand.ep ? (
                  <CardBackPanel
                    ep={inHand.ep}
                    bundle={bundle}
                    rarity={inHand.rarity}
                    edition={inHand.edition ?? "standard"}
                  />
                ) : null
              }
            />
          </div>
        )}
      </MarketSheet>
    </>
  );
}
