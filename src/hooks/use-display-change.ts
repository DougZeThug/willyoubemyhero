import { useState } from "react";
import { useCardLabels } from "@/hooks/use-secret-collections";
import type { StageCard } from "@/components/showcase-stage";
import type { StageEditor } from "@/hooks/use-stage";
import { cleanLine, sameDisplay, type Display } from "@/lib/showcase";

/** What was just done to the display, and how it stood before. */
export type DisplayChange = {
  /** Whose Showcase it was done to. */
  owner: string;
  before: Display;
  after: Display;
  /** In words, with the cards by name. Null where "saved" is all there is to say. */
  says: string | null;
  /** The phone has it, and not only this page. */
  saved: boolean;
  /** It was itself an Undo, so there is no other one to offer. */
  back: boolean;
};

/**
 * The last thing done to the display from here, for as long as the display is still as that left
 * it. Changed since, from another tab or because a card was traded, there is nothing left to undo
 * that would not undo that too. Nor for anybody else: with another person signed in from another
 * tab, one's old display would go up as the other's.
 *
 * One of these for each place that changes it, and all of them say it on the screen itself: a
 * message in the corner stays away as long as a card has the screen, and with it went the news
 * that the phone had not saved anything.
 */
export function useDisplayChange(owner: string, now: Display, set: (to: Display) => boolean) {
  const [change, setChange] = useState<DisplayChange | null>(null);
  const last = change && change.owner === owner && sameDisplay(change.after, now) ? change : null;

  /** Do it, and whether the phone kept it. `says` goes by what the change is from. */
  const put = (after: Display, says: (before: Display) => string | null) => {
    // Tried again after the phone refused it, it is on the page by now, and Undo still goes back
    // to what stood there before the first try.
    const before = last && !last.saved ? last.before : now;
    const saved = set(after);
    setChange({ owner, before, after, says: says(before), saved, back: false });
    return saved;
  };
  const undo = (says: string | null) => {
    if (!last) return;
    const saved = set(last.before);
    // Undone on this page only, that is one more thing the phone did not save, and a reload would
    // bring back what they have just taken back.
    setChange({ owner, before: last.after, after: last.before, says, saved, back: true });
  };
  const retry = () => {
    if (last) setChange({ ...last, saved: set(last.after) });
  };
  return { last, put, undo, retry, forget: () => setChange(null) };
}

/** A change made on the editor's sheet, for the page or the stage the sheet was opened from. */
export function useDisplayEdit({
  held,
  editor: { owner, start, line },
  save,
}: {
  held: readonly StageCard[];
  editor: Pick<StageEditor, "owner" | "start" | "line">;
  save: (ids: readonly string[], line?: string) => boolean;
}) {
  const labelOf = useCardLabels(held);
  const { last, put, undo, retry, forget } = useDisplayChange(
    owner,
    { ids: start ?? [], line },
    (to) => save(to.ids, to.line),
  );
  const nameOf = (id: string) => {
    const card = held.find((one) => one.id === id);
    return card ? labelOf(card) : null;
  };
  return {
    last,
    retry,
    forget,
    undo: () => undo("Back as it was"),
    /** False when the phone would not save it. */
    onSave: (ids: string[], title: string) =>
      put({ ids, line: cleanLine(title) }, (before) => swapSays(before.ids, ids, nameOf)),
  };
}

export type DisplayEdit = ReturnType<typeof useDisplayEdit>;

/** One card for another is worth its names. Anything else is there to be seen. */
function swapSays(
  before: readonly string[],
  after: readonly string[],
  nameOf: (id: string) => string | null,
): string | null {
  const came = after.filter((id) => !before.includes(id));
  const went = before.filter((id) => !after.includes(id));
  const [on, off] = [came[0], went[0]].map((id) => (id === undefined ? null : nameOf(id)));
  return came.length === 1 && went.length === 1 && on && off ? swapped(on, off) : null;
}

/** What a swap is called, wherever it was made. */
export const swapped = (on: string, off: string) => `${on} in, ${off} out`;
