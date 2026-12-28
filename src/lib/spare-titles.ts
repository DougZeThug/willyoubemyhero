// A pile of copies as the cards they are copies of, for every list somebody picks one from.
//
// Nothing is dropped and nothing is chosen here: each copy keeps its own id, two copies of one
// finish are still two, and which of them goes is for whoever holds them to say.
import { editionStyle, toEdition } from "./card-edition";
import { listed } from "./format";
import { secretTierStyle } from "./secret-rarity";
import type { TradeItemView } from "./trades";

export type SpareTitle<Copy> = {
  key: string;
  copies: [Copy, ...Copy[]];
  /** Whether one of these can go and leave the card with its owner. */
  spare: boolean;
};

/**
 * Which card a copy is of. By its id and never by its name, which two cards can share; a copy
 * that came without one stands for itself.
 */
export function cardKeyOf(item: TradeItemView): string {
  if (item.kind === "roster") return `r:${item.eventParticipantId}`;
  return item.cardId ? `s:${item.cardId}` : `p:${item.pullId}`;
}

/** One row of copies per card, in the order the first copy of each comes in. */
export function titlesOf<Copy extends { item: TradeItemView }>(
  copies: readonly Copy[],
): SpareTitle<Copy>[] {
  const titles = new Map<string, SpareTitle<Copy>>();
  for (const copy of copies) {
    const key = cardKeyOf(copy.item);
    const title = titles.get(key);
    if (title) {
      title.copies.push(copy);
      title.spare = true;
      continue;
    }
    // Of a player's card the server only lists what is held twice or more.
    const spare = copy.item.kind === "roster" || !copy.item.lastCopy;
    titles.set(key, { key, copies: [copy], spare });
  }
  return [...titles.values()];
}

/** How many copies could go without any card leaving: four pairs are four, not eight. */
export const sparesIn = (titles: readonly SpareTitle<unknown>[]) =>
  titles.reduce((sum, t) => sum + (t.spare ? Math.max(1, t.copies.length - 1) : 0), 0);

/** "Gold", "Mythic": what sets one copy of a card apart from the next. */
export function finishName(item: TradeItemView): string {
  return item.kind === "roster"
    ? editionStyle(toEdition(item.edition)).label
    : secretTierStyle(item.tier).label;
}

/** One copy and no other, whichever read of the spares it came out of. */
const copyIdOf = (item: TradeItemView) => (item.kind === "roster" ? item.copyId : item.pullId);

/** "Rare and Mythic", "2 × Rare": what is still in the Vault once this copy of it has gone. */
export function keptFinishes(
  copies: readonly { item: TradeItemView }[],
  going: { item: TradeItemView },
): string | null {
  const left = new Map<string, number>();
  for (const copy of copies) {
    if (copyIdOf(copy.item) === copyIdOf(going.item)) continue;
    const name = finishName(copy.item);
    left.set(name, (left.get(name) ?? 0) + 1);
  }
  if (left.size === 0) return null;
  return listed([...left].map(([name, n]) => (n > 1 ? `${n} × ${name}` : name)));
}
