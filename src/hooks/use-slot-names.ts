import { useSetName } from "@/hooks/use-secret-collections";
import { slotDetail, slotName } from "@/lib/pull-news";
import type { StandSlot } from "@/lib/stand-view";

/**
 * What each card of a pack is called where all somebody has is the name of its button.
 *
 * `short` is its name, as long as no other card that is up goes by it. `full` is always the name,
 * the set it is in, if any, and what the caption says: "Bean Ashby, Pets, Common". Two that agree
 * in all of that have their place in the pack after it. One that is still face down is not hinted
 * at by the number on its twin, and has no name of its own.
 */
export function useSlotNames(slots: readonly StandSlot[], revealed: readonly number[]) {
  const setName = useSetName();
  const setOf = ({ slot }: StandSlot) =>
    slot.kind === "secret" ? setName(slot.card.collection) : "Roster";
  const up = slots.map((stand, i) => (revealed.includes(i) ? stand : null));
  const names = up.map((stand) => stand && slotName(stand));
  const called = up.map(
    (stand) =>
      stand && [slotName(stand), setOf(stand), slotDetail(stand).text].filter(Boolean).join(", "),
  );
  const alone = (all: readonly (string | null)[], i: number) =>
    all.indexOf(all[i]!) === all.lastIndexOf(all[i]!);
  const nameOf = (i: number) => {
    const full = alone(called, i) ? called[i]! : `${called[i]}, card ${i + 1} of ${slots.length}`;
    return { short: alone(names, i) ? names[i]! : full, full };
  };
  return { setOf, nameOf };
}
