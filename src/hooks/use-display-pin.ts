import { useCallback } from "react";
import { toast } from "sonner";
import { togglePin } from "@/lib/showcase";
import { cue } from "@/lib/card-sfx";

/**
 * "Put this one on display", from wherever a card is open.
 *
 * `current` is what stands on the stage now, chosen or suggested, so taking a suggested
 * card down keeps the other two up.
 */
export function useDisplayPin(
  current: readonly string[],
  save: (ids: readonly string[]) => void,
): { isOn: (id: string) => boolean; toggle: (id: string, name: string) => void } {
  const isOn = useCallback((id: string) => current.includes(id), [current]);
  const toggle = useCallback(
    (id: string, name: string) => {
      const { ids, on, dropped } = togglePin(current, id);
      save(ids);
      cue(on ? "cardPick" : "cardPut");
      toast(on ? `${name} is on display` : `${name} is off display`, {
        id: "vault-display",
        description: dropped ? "It took the third spot." : undefined,
        action: { label: "Undo", onClick: () => save(current) },
      });
    },
    [current, save],
  );
  return { isOn, toggle };
}
