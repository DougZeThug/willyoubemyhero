import type { CSSProperties } from "react";
import { PrintImage } from "@/components/print-image";
import { setAccent, type OwnedSecret, type SecretCollection } from "@/lib/secret-cards";
import { cn } from "@/lib/utils";

/**
 * The two badges that start out with an animal lying low on its card, by the start of that card's
 * id. They have a crop of their own (vault.css), which is cut for that card and for no other: with
 * it traded away the next one is up, and its face is where faces are.
 */
const LIES_LOW: Partial<Record<string, string>> = { pets: "023e", legacyPets: "0457" };

/**
 * The badge of a finished set: the face off one of its cards, in the set's own colour.
 *
 * Always the same card, whatever order they are held in, so the badge can be learned. Off a card
 * its owner holds, because no other art may be shown. With all of them traded away it is initials.
 */
export function SetEmblem({
  collection,
  name,
  cards,
  sets,
  className,
}: {
  collection: string;
  name: string;
  /** Everything they hold, from this set or not. */
  cards: readonly OwnedSecret[];
  sets?: readonly SecretCollection[];
  className?: string;
}) {
  const face = cards
    .filter((card) => card.collection === collection && card.artUrl)
    .reduce<OwnedSecret | null>((a, b) => (a && a.id < b.id ? a : b), null);
  const lying = LIES_LOW[collection];
  const low = !!lying && !!face?.id.startsWith(lying);
  const accent = setAccent(collection, sets);
  return (
    <span
      aria-hidden
      data-low={low ? collection : undefined}
      className={cn("nf-emblem", className)}
      style={accent ? ({ "--set-accent": accent } as CSSProperties) : undefined}
    >
      <PrintImage url={face?.artUrl ?? null} name={name} sizes="128px" className="nf-emblem-face" />
    </span>
  );
}
