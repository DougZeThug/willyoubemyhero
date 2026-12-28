import type { ReactNode } from "react";
import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { trophySizeLabel, type CollectionTrophy } from "@/lib/collection-trophies";
import { formatDay } from "@/lib/format";

type Emblem = (set: CollectionTrophy) => ReactNode;

/**
 * Every set somebody has finished, on one ticket.
 *
 * It was a panel for each, and six of them stood between a collector and the first card. Shut each
 * time the page opens, because by then it is an index and not news.
 */
export function SetIndex({
  sets,
  emblem,
  shelfOf,
  onOpen,
}: {
  /** Newest first. */
  sets: readonly CollectionTrophy[];
  emblem: Emblem;
  shelfOf: (collection: string) => string | null;
  onOpen: (shelf: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const latest = sets.find(hasDate) ?? (sets.length === 1 ? sets[0] : undefined);
  const Sign = open ? Minus : Plus;
  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section>
        <h2>
          <CollapsibleTrigger className="nf-sets">
            {emblem(latest ?? sets[0]!)}
            <span className="min-w-0 flex-1">
              <span className="nf-sets-count">
                {sets.length} complete set{sets.length === 1 ? "" : "s"}
              </span>{" "}
              {latest && (
                <span className="nf-sets-latest">
                  {sets.length > 1 && "Latest: "}
                  {latest.label}
                </span>
              )}
            </span>
            <Sign aria-hidden className="h-6 w-6 shrink-0" />
          </CollapsibleTrigger>
        </h2>
        <CollapsibleContent>
          <SetList sets={sets} emblem={emblem} shelfOf={shelfOf} onOpen={onOpen} />
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

/**
 * A line for each of them, which goes to the shelf its cards are on.
 *
 * Somebody finished a set, saw only a medal under "Complete" and reported the cards had gone.
 */
export function SetList({ sets, emblem, shelfOf, onOpen }: Parameters<typeof SetIndex>[0]) {
  return (
    <ul className="nf-sets-list">
      {sets.map((set) => {
        const shelf = shelfOf(set.collection);
        const line = (
          <>
            {emblem(set)}
            <span className="min-w-[min(8rem,100%)] flex-1">
              <span className="block font-bold break-words">{set.label}</span>{" "}
              {/* The one place on this page that may say how many cards a set has, because it
                  only ever speaks of one already finished. */}
              <span className="block text-label text-muted-foreground">
                {trophySizeLabel(set.size)}
                {hasDate(set) && ` · ${formatDay(set.completedOn)}`}
              </span>
            </span>{" "}
            {shelf && <span className="text-label font-semibold text-mint">View set</span>}
          </>
        );
        return (
          <li key={set.collection}>
            {/* No shelf when every card of the set is on display or traded away. */}
            {shelf ? (
              <button type="button" onClick={() => onOpen(shelf)} className="nf-sets-line">
                {line}
              </button>
            ) : (
              <span className="nf-sets-line">{line}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Whether the day a set was finished is known.
 *
 * The ones from before anybody wrote it down carry the day the list was made, and a traded card
 * keeps the day it was pulled by the other person, so there is nothing to work it out from.
 */
const hasDate = (set: CollectionTrophy) => set.via !== "backfill";
