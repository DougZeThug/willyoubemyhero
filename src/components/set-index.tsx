import { WishShortcut } from "./wishlist";
import type { ReactNode } from "react";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { completedWith, type CollectionTrophy } from "@/lib/collection-trophies";
import { cn } from "@/lib/utils";

type Emblem = (set: CollectionTrophy) => ReactNode;

/**
 * Every set somebody has finished, behind one line.
 *
 * It was a panel for each, then one ticket as loud as the pack's, and both stood between a collector
 * and the first card. Shut each time the page opens, because by then it is an index and not news:
 * the news was the celebration, and the newest one is first in the list.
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
  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section>
        <h2>
          <CollapsibleTrigger className="nf-sets">
            {sets.length} complete set{sets.length === 1 ? "" : "s"}
            {/* The shelves' own sign, on the same side and turned the same way. */}
            <ChevronDown
              aria-hidden
              className={cn(
                "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200",
                !open && "-rotate-90",
              )}
            />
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
              <span className="block text-label text-muted-foreground">{completedWith(set)}</span>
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
            <WishShortcut collection={set.collection} />
          </li>
        );
      })}
    </ul>
  );
}
