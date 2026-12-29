import type { CSSProperties } from "react";
import { PrintImage } from "@/components/print-image";
import { setAccent, type OwnedSecret, type SecretCollection } from "@/lib/secret-cards";
import { cn } from "@/lib/utils";

/**
 * The badge of a finished set: the face off one of its cards, in the set's own colour.
 *
 * Always the same card, whatever order they are held in, so the badge can be learned. Off a card
 * its owner holds, because no other art may be shown. With all of them traded away it is initials.
 */
export function SetEmblem({
  collection,
  name,
  size,
  cards,
  sets,
  className,
}: {
  collection: string;
  name: string;
  /** How many cards the set had when it was finished. */
  size: number;
  /** Everything they hold, from this set or not. */
  cards: readonly OwnedSecret[];
  sets?: readonly SecretCollection[];
  className?: string;
}) {
  const held = cards.filter((card) => card.collection === collection && card.artUrl);
  const face = held.reduce<OwnedSecret | null>((a, b) => (a && a.id < b.id ? a : b), null);
  // A set's own crop is cut for the card its badge starts out with. With one traded away that may
  // be the one that is gone, and the crop for every card is the safer one again.
  const whole = new Set(held.map((card) => card.id)).size >= size;
  const accent = setAccent(collection, sets);
  return (
    <span
      aria-hidden
      data-face-of={whole ? collection : undefined}
      className={cn("nf-emblem", className)}
      style={accent ? ({ "--set-accent": accent } as CSSProperties) : undefined}
    >
      <PrintImage url={face?.artUrl ?? null} name={name} sizes="128px" className="nf-emblem-face" />
    </span>
  );
}
