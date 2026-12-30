import { Play } from "lucide-react";
import { PackCardBack } from "@/components/pack-card-back";
import { PrintImage } from "@/components/print-image";
import { pulledIdOf } from "@/components/viewer-cards";
import { useSlotNames } from "@/hooks/use-slot-names";
import type { CardUrls, ImageUrlSet } from "@/lib/media";
import { slotName } from "@/lib/pull-news";
import { secretFront } from "@/lib/secret-cards";
import { secretTierCelebrates } from "@/lib/secret-rarity";
import type { StandSlot } from "@/lib/stand-view";
import { cn } from "@/lib/utils";

/**
 * The one card of the fan that keeps a gold edge: a Legendary print they did not have, when it is
 * the only find of its kind in the pack. The card in the middle lies over its neighbours, and the
 * best of the pack can be one of those. Two would be a pattern and not a find.
 */
function goldEdge(slots: readonly StandSlot[], revealed: readonly number[]): number {
  const finds = slots.flatMap(({ slot, outcome }, i) =>
    slot.kind === "secret" && outcome === "new" && secretTierCelebrates(slot.card.tier) ? [i] : [],
  );
  const [only = -1] = finds;
  const { slot } = slots[only] ?? {};
  const legendary = slot?.kind === "secret" && slot.card.tier === "legendary";
  return finds.length === 1 && legendary && revealed.length >= slots.length ? only : -1;
}

/**
 * The pack fanned out to be looked at, and any one of them held up on a tap.
 *
 * A card with an introduction has it in its corner, and not on its line of the receipt: what that
 * line ends in is about the copy, and two things to press there were two too many.
 */
export function PackRoll({
  slots,
  cards,
  revealed,
  universalBack,
  onLook,
  playable,
  onPlay,
}: {
  slots: StandSlot[];
  cards: Record<string, CardUrls> | undefined;
  revealed: number[];
  universalBack: ImageUrlSet | null;
  onLook: (id: string) => void;
  /** By slot, whether there is an introduction to play. */
  playable?: readonly boolean[];
  onPlay?: (index: number, button: HTMLButtonElement) => void;
}) {
  const { nameOf } = useSlotNames(slots, revealed);
  const gold = goldEdge(slots, revealed);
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
          // By its place: one card can be in a pack twice.
          <div key={stand.place} className="nf-roll-card">
            <button
              type="button"
              data-testid="summary-card"
              className="nf-roll-look"
              disabled={id === null}
              onClick={() => {
                if (id !== null) onLook(id);
              }}
              aria-label={turned ? `Look at ${nameOf(i).short}` : "A card still face down"}
            >
              {/* What the card on the stand flies into (flyToRecap in card-flight.ts). */}
              <div
                data-flight={id ?? undefined}
                data-edge={i === gold ? "gold" : undefined}
                className={cn(
                  "h-full w-full overflow-hidden rounded-[5%/3.6%] shadow-[0_8px_18px_oklch(0.12_0.04_283/80%)]",
                  i === gold && "ring-[2.5px] ring-gold",
                )}
              >
                {turned ? (
                  <PrintImage url={front} name={slotName(stand)} />
                ) : (
                  <PackCardBack art={universalBack} className="rounded-none" />
                )}
              </div>
            </button>
            {id !== null && playable?.[i] && (
              <button
                type="button"
                onClick={(e) => onPlay?.(i, e.currentTarget)}
                aria-label={`Play intro, ${nameOf(i).short}`}
                // Once the card that flew in here has landed under it.
                className="nf-roll-play animate-in fade-in fill-mode-backwards delay-500 duration-200"
              >
                <span aria-hidden>
                  <Play />
                </span>
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
