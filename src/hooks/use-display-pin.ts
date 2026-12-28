import { useCallback } from "react";
import { toast } from "sonner";
import { togglePin } from "@/lib/showcase";
import { cue } from "@/lib/card-sfx";

export type DisplayPin = {
  /** False while nobody knows yet what is up there, and nothing may be changed. */
  ready: boolean;
  isOn: (id: string) => boolean;
  toggle: (id: string, name: string) => void;
};

/**
 * In or out of the Showcase, from wherever a card is open.
 *
 * `current` is what stands on the stage now, chosen or suggested, so taking a suggested
 * card down keeps the other two up. Never the stored ids by themselves: those may name a
 * card since traded away, and they are empty for somebody who has not chosen yet and is
 * looking at three cards all the same. Null while that is still being worked out.
 */
export function useDisplayPin(
  current: readonly string[] | null,
  save: (ids: readonly string[]) => void,
): DisplayPin {
  const isOn = useCallback((id: string) => current?.includes(id) ?? false, [current]);
  const toggle = useCallback(
    (id: string, name: string) => {
      if (!current) return;
      const { ids, on, dropped } = togglePin(current, id);
      save(ids);
      cue(on ? "cardPick" : "cardPut");
      toast(on ? `${name} is in your Showcase` : `${name} is out of your Showcase`, {
        id: "vault-display",
        description: dropped ? "It took the third spot." : undefined,
        action: { label: "Undo", onClick: () => save(current) },
      });
    },
    [current, save],
  );
  return { ready: current !== null, isOn, toggle };
}
