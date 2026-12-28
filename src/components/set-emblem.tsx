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
  const accent = setAccent(collection, sets);
  return (
    <span
      aria-hidden
      className={cn("nf-emblem", className)}
      style={accent ? ({ "--set-accent": accent } as CSSProperties) : undefined}
    >
      <PrintImage url={face?.artUrl ?? null} name={name} sizes="96px" className="nf-emblem-face" />
    </span>
  );
}
