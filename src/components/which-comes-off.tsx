import { PrintImage } from "@/components/print-image";
import type { StageCard } from "@/components/showcase-stage";
import { DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { useCardLabels, useSetName } from "@/hooks/use-secret-collections";
import { featuredSpot } from "@/lib/showcase";
import { cn } from "@/lib/utils";

/**
 * The one question a full Showcase asks, from the editor and from a card's own screen alike: the
 * new card is chosen by now, and what is left is which of the three it stands in for.
 */
export function WhichComesOff({
  incoming,
  spots,
  loading = false,
  line,
  lineNote,
  onPick,
  onCancel,
}: {
  /** The card that goes up. */
  incoming: Pick<StageCard, "id" | "name" | "collection">;
  /** The three, in their order. No card for one that could not be looked up. */
  spots: readonly { id: string; card: StageCard | null }[];
  /** That one is still on its way, and nobody knows yet what they would be taking off. */
  loading?: boolean;
  line: string;
  /** What becomes of that title. */
  lineNote: string;
  /** The one that comes off, and both of them as somebody would say them. */
  onPick: (id: string, off: string, on: string) => void;
  onCancel: () => void;
}) {
  // With the new one among them: it may be another print of somebody who is up there already.
  const labelOf = useCardLabels([incoming, ...spots.flatMap(({ card }) => card ?? [])]);
  const featured = featuredSpot(spots.length);
  const setName = useSetName();
  const from = incoming.collection === undefined ? "the roster" : setName(incoming.collection);
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-5">
        <DrawerHeader className="px-0">
          <DrawerTitle>Which card comes off?</DrawerTitle>
          {/* Always with its set, the three below have theirs as well: one name is on several
              prints, and by now the list it was picked from has gone. */}
          <DrawerDescription>
            {incoming.name}
            {from && ` from ${from}`} takes its place.
          </DrawerDescription>
        </DrawerHeader>
        {line && <p className="nf-trio mb-3 mt-0">{line}</p>}
        <ul className="grid grid-cols-3 gap-3" aria-label="In your Showcase now">
          {spots.map(({ id, card }, i) => {
            const label = card ? labelOf(card) : `card ${i + 1}`;
            return (
              <li key={id}>
                <SpotMark featured={i === featured} />
                {!card && loading ? (
                  <div className="nf-pin-empty text-label">Loading…</div>
                ) : (
                  <button
                    type="button"
                    aria-label={
                      card
                        ? `Take ${label} off`
                        : `Take ${label} off. It could not be read just now.`
                    }
                    onClick={() => onPick(id, card ? label : "A card", labelOf(incoming))}
                    className={card ? "nf-pin" : "nf-pin-empty cursor-pointer text-label"}
                  >
                    {card ? (
                      <PrintImage url={card.url} name={card.name} />
                    ) : (
                      "Couldn't read this one"
                    )}
                  </button>
                )}
                {card && <PinName card={card} />}
              </li>
            );
          })}
        </ul>
        {line && <p className="mt-3 text-label text-muted-foreground">{lineNote}</p>}
      </div>
      <DrawerFooter>
        <button type="button" onClick={onCancel} className="nf-btn nf-btn-alt w-full">
          Cancel
        </button>
      </DrawerFooter>
    </>
  );
}

/** Over the spot the Showcase opens on. The others keep the room, so the prints stay level. */
export function SpotMark({ featured = false }: { featured?: boolean }) {
  return <p className="nf-mark mb-1 h-5 text-center text-gold">{featured && "Featured"}</p>;
}

/**
 * Who it is and where it is filed, under its picture: two prints of one person are told apart by
 * the second line, and a picture that will not come is still a card with a name.
 */
export function PinName({ card, className }: { card: StageCard; className?: string }) {
  const setName = useSetName();
  const set = card.collection === undefined ? "Roster" : setName(card.collection);
  return (
    <span
      className={cn(
        // Three to a row, so it grows with the phone's text up to where a name would break in two.
        "mt-1.5 block text-center text-[min(0.8125rem,4.6vw)] leading-tight [overflow-wrap:anywhere]",
        className,
      )}
    >
      <span className="block font-bold">{card.name}</span>
      {/* On as many lines as it takes: half a set's name is not its name. */}
      {set && <span className="mt-0.5 block text-muted-foreground">{set}</span>}
    </span>
  );
}
