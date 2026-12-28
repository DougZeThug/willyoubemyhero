import { motion } from "motion/react";
import { PackCardBack } from "@/components/pack-card-back";
import { PrintImage } from "@/components/print-image";
import { pulledIdOf } from "@/components/viewer-cards";
import type { CardUrls, ImageUrlSet } from "@/lib/media";
import { slotName } from "@/lib/pull-news";
import { secretFront } from "@/lib/secret-cards";
import type { StandSlot } from "@/lib/stand-view";

/** The pack fanned out to be looked at, and any one of them held up on a tap. */
export function PackRoll({
  slots,
  cards,
  revealed,
  universalBack,
  onLook,
}: {
  slots: StandSlot[];
  cards: Record<string, CardUrls> | undefined;
  revealed: number[];
  universalBack: ImageUrlSet | null;
  onLook: (id: string) => void;
}) {
  return (
    <div
      className="nf-roll"
      data-count={slots.length}
      role="group"
      aria-label="Your pack, in order"
    >
      {slots.map((stand, i) => {
        const { slot } = stand;
        const turned = revealed.includes(i);
        const id = turned ? pulledIdOf(stand) : null;
        const front =
          slot.kind === "secret" ? secretFront(slot.card) : (cards?.[slot.id]?.front ?? null);
        return (
          <button
            key={slot.id}
            type="button"
            data-testid="summary-card"
            className="nf-roll-card"
            disabled={id === null}
            onClick={() => {
              if (id !== null) onLook(id);
            }}
            aria-label={turned ? `Look at ${slotName(stand)}` : "A card still face down"}
          >
            {/* The layout id is shared with the stand, so the card flies here from where it
                was looked at instead of appearing. */}
            <motion.div
              layoutId={`pack-card-${slot.id}`}
              transition={{ type: "spring", stiffness: 260, damping: 28, delay: i * 0.06 }}
              data-flight={id ?? undefined}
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
  );
}
