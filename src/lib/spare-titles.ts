// A pile of copies as the cards they are copies of, for every list somebody picks one from.
//
// Nothing is dropped and nothing is chosen here: each copy keeps its own id, two copies of one
// finish are still two, and which of them goes is for whoever holds them to say.
import { editionStyle, toEdition } from "./card-edition";
import { listed } from "./format";
import { NOW_SAYS, type CopyAs } from "./pack-now";
import { secretTierStyle } from "./secret-rarity";
import type { CommittedTo, TradeItemView } from "./trades";

/**
 * A copy in one of those lists, why it cannot go from there right now if it cannot, and what it is
 * promised to: a secret in an offer may still go up for sale, so the two are not the same.
 */
export type Listed = { item: TradeItemView; taken?: string; committed?: CommittedTo };

export type SpareTitle<Copy> = {
  key: string;
  copies: [Copy, ...Copy[]];
  /** Whether one of these can go and leave the card with its owner. */
  spare: boolean;
  /**
   * How many could go today with one staying behind. A copy that is up for sale or promised in an
   * offer is still held and still in the list, and is neither of the two.
   */
  toSpare: number;
};

/** Why the house won't have a copy: what the burn, the sale and the re-roll refuse as `staked`. */
export const houseRefuses = ({ committed }: { committed?: CommittedTo }): string | undefined =>
  committed && NOW_SAYS[committed];

/**
 * Why a copy cannot go up for sale, by the two rules `list_card_for_dust` keeps.
 *
 * One listing a copy; and of a player card one copy always stays, with every one that is up or
 * promised counted as gone already. A secret has no such rule, and a promised copy of either may
 * still be listed: whichever settles first wins.
 */
export function shelfRefuses(
  copy: { committed?: CommittedTo },
  /** Every copy of that player card, this one too. Left out for a secret. */
  ofPlayer?: readonly { committed?: CommittedTo }[],
): string | undefined {
  if (copy.committed === "market") return NOW_SAYS.market;
  if (!ofPlayer) return undefined;
  const promised = ofPlayer.filter((c) => c.committed).length;
  // With none promised every one of them may go: what is held once is never on this list.
  if (promised === 0 || promised + 1 < ofPlayer.length) return undefined;
  return copy.committed ? NOW_SAYS[copy.committed] : "You keep this one";
}

/**
 * Which card a copy is of. By its id and never by its name, which two cards can share; a copy
 * that came without one stands for itself.
 */
export function cardKeyOf(item: TradeItemView): string {
  if (item.kind === "roster") return `r:${item.eventParticipantId}`;
  return item.cardId ? `s:${item.cardId}` : `p:${item.pullId}`;
}

/** One row of copies per card, in the order the first copy of each comes in. */
export function titlesOf<Copy extends Listed>(copies: readonly Copy[]): SpareTitle<Copy>[] {
  const titles = new Map<string, Omit<SpareTitle<Copy>, "toSpare">>();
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
  return [...titles.values()].map((title) => {
    const free = title.copies.filter((copy) => !copy.taken).length;
    // One for each that can go, less the one that stays: a pair with one half up for sale still
    // has the other half to spare.
    const toSpare = title.spare && free > 0 ? Math.max(1, free - 1) : 0;
    return { ...title, toSpare };
  });
}

/** How many copies could go without any card leaving: four pairs are four, not eight. */
export const sparesIn = (titles: readonly SpareTitle<unknown>[]) =>
  titles.reduce((sum, t) => sum + t.toSpare, 0);

/** "Gold", "Mythic": what sets one copy of a card apart from the next. */
export function finishName(item: TradeItemView): string {
  return item.kind === "roster"
    ? editionStyle(toEdition(item.edition)).label
    : secretTierStyle(item.tier).label;
}

/** One copy and no other, whichever read of the spares it came out of. */
const copyIdOf = (item: TradeItemView) => (item.kind === "roster" ? item.copyId : item.pullId);

const PROMISED: Record<CommittedTo, string> = {
  market: " (up for sale)",
  offer: " (in a pending offer)",
};

/**
 * "Rare and Mythic", "2 × Rare": copies by their finish.
 *
 * One that is up for sale or in an offer is still held, and says so: whoever lets another copy go
 * because of it may soon hold neither.
 */
export function finishesOf(copies: readonly CopyAs[]): string {
  const each = new Map<string, number>();
  for (const { finish, committed } of copies) {
    const name = finish + (committed ? PROMISED[committed] : "");
    each.set(name, (each.get(name) ?? 0) + 1);
  }
  return listed([...each].map(([name, n]) => (n > 1 ? `${n} × ${name}` : name)));
}

/** What is still in the Vault once this copy of it has gone, or null for nothing. */
export function keptFinishes(copies: readonly Listed[], going: Listed): string | null {
  const left = copies.filter((copy) => copyIdOf(copy.item) !== copyIdOf(going.item));
  if (left.length === 0) return null;
  return finishesOf(left.map(({ item, committed }) => ({ finish: finishName(item), committed })));
}
