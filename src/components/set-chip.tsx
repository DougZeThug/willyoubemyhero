import { useSecretCollections, useSetName } from "@/hooks/use-secret-collections";
import { SECRET_RARITY, setAccent } from "@/lib/secret-cards";
import { cn } from "@/lib/utils";

/**
 * Which set a secret belongs to, printed on the card rather than on the shelf.
 *
 * A set used to be legible in exactly one place — the tinted panel the card was
 * sitting under — so the moment a card left the vault for the viewer, a trade or
 * the shop, it stopped saying what it was part of (§14). This is the set
 * travelling with the card.
 *
 * It says a name and nothing else. A set's name is not a secret — getSecretCollections
 * ships the whole list to any phone that opens the vault — and a name carries no
 * size, which is the fact the feature actually withholds.
 *
 * Nothing at all for an unfiled card. The unsorted pile is headed "Secrets" on the
 * vault, but that is a pile rather than a set, and a chip saying so would dress a
 * shelf label up as something the card belongs to.
 */
export function SetChip({
  collection,
  line = false,
  className,
}: {
  collection: string | null | undefined;
  /** As a line of its own, on as many rows as it takes: for a card too narrow for a pill. */
  line?: boolean;
  className?: string;
}) {
  // The live list, or undefined while it is still in the air. An admin can HIDE a set, which
  // takes it out of the answer while its cards are still in somebody's vault, and then the
  // sets that shipped are asked instead. `useSetName` says the same about the name.
  const sets = useSecretCollections();
  const name = useSetName()(collection);
  if (!collection || name === null) return null;
  const list = sets?.some((c) => c.id === collection) ? sets : undefined;
  // The shelf's own fallback, so a card from an untinted set wears the shared
  // secret green rather than going colourless on its own.
  const accent = setAccent(collection, list) ?? SECRET_RARITY.accent;
  if (line) {
    return (
      <span
        className={cn("block text-label font-semibold leading-tight", className)}
        style={{ color: accent }}
      >
        {name}
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center truncate rounded-full border px-1.5 py-px align-middle",
        "text-label font-semibold",
        className,
      )}
      style={{
        color: accent,
        borderColor: `color-mix(in oklab, ${accent} 35%, transparent)`,
        background: `color-mix(in oklab, ${accent} 18%, transparent)`,
      }}
    >
      {name}
    </span>
  );
}
