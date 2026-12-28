import { useMemo } from "react";
import type { StageCard } from "@/components/showcase-stage";
import type { useStage } from "@/hooks/use-stage";
import { cue } from "@/lib/card-sfx";

export type DisplayPin = {
  /** Whose Showcase it is, and of which event. */
  owner: string;
  /** False while nobody knows yet what is up there, and nothing may be changed. */
  ready: boolean;
  /** What stands there now, in its order. No card for one that could not be looked up. */
  spots: readonly { id: string; card: StageCard | null }[];
  /** One of the cards they hold, to call it by its name and its set. */
  cardOf: (id: string) => StageCard | undefined;
  /** What its owner calls them together. */
  line: string;
  /** These and no others, in this order. The line over them stays. False when it was not saved. */
  set: (ids: readonly string[], sound: "cardPick" | "cardPut") => boolean;
};

/**
 * The Showcase as a card's own screen sees it: what stands there, and a way to change it.
 *
 * From `pins`, what stands on the stage now, chosen or suggested, so taking a suggested card
 * down keeps the other two up. Never the stored ids by themselves: those may name a card since
 * traded away, and they are empty for somebody who has not chosen yet and is looking at three
 * cards all the same. Null while that is still being worked out.
 */
export function useDisplayPin({
  pins,
  held,
  editor: { owner, line },
  save,
}: Pick<ReturnType<typeof useStage>, "pins" | "held" | "editor" | "save">): DisplayPin {
  return useMemo(() => {
    const byId = new Map(held.map((card) => [card.id, card]));
    return {
      owner,
      ready: pins !== null,
      spots: (pins ?? []).map((id) => ({ id, card: byId.get(id) ?? null })),
      cardOf: (id) => byId.get(id),
      line,
      set: (ids, sound) => {
        if (!pins) return false;
        cue(sound);
        return save(ids);
      },
    };
  }, [owner, pins, held, line, save]);
}
