// A pile of copies as the cards they are copies of, for every list somebody picks one from.
//
// Nothing is dropped and nothing is chosen here: each copy keeps its own id, two copies of one
// finish are still two, and which of them goes is for whoever holds them to say.
import { editionRank, editionStyle, toEdition } from "./card-edition";
import { listed } from "./format";
import { NOW_SAYS, type CopyAs } from "./pack-now";
import { secretTierRank, secretTierStyle } from "./secret-rarity";
import type { CommittedTo, RosterSpare, TradeItemView } from "./trades";

/**
 * A copy in one of those lists, why it cannot go from there right now if it cannot, and what it is
 * promised to: a secret in an offer may still go up for sale, so the two are not the same.
 */
export type Listed = {
  item: TradeItemView;
  taken?: string;
  committed?: CommittedTo;
  /** How many of this card can still go from there, where a rule lets fewer go than are free. */
  room?: number;
};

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

type Promised = Pick<RosterSpare, "committed" | "commitments">;

/** The offers and listings that are open for one player card, counted as the server counts them. */
const openFor = (ofPlayer: readonly Promised[]) =>
  ofPlayer.reduce((n, c) => n + (c.commitments ?? (c.committed ? 1 : 0)), 0);

/**
 * How many more of a player card `list_card_for_dust` will take, whichever copies they are.
 *
 * Fewer than are free as soon as one is promised twice, or is in an offer and could itself go up
 * for sale: of four with one both listed and offered three are free, and one of them may go.
 */
export const shelfRoom = (ofPlayer: readonly Promised[]) =>
  Math.max(0, ofPlayer.length - 1 - openFor(ofPlayer));

/**
 * Why a copy cannot go up for sale, by the two rules `list_card_for_dust` keeps.
 *
 * One listing a copy; and of a player card one copy always stays, with every offer and listing
 * that is open for the card counted as a copy gone already. That is counted by offer and listing
 * and not by copy: one that is up for sale and in an offer too takes two off. A secret has no such
 * rule, and a promised copy of either may still be listed: whichever settles first wins.
 */
export function shelfRefuses(
  copy: Promised,
  /** Every copy of that player card, this one too. Left out for a secret. */
  ofPlayer?: readonly Promised[],
): string | undefined {
  if (copy.committed === "market") return NOW_SAYS.market;
  if (!ofPlayer) return undefined;
  // With none promised every one of them may go: what is held once is never on this list.
  if (openFor(ofPlayer) === 0 || shelfRoom(ofPlayer) > 0) return undefined;
  if (copy.committed) return NOW_SAYS[copy.committed];
  // Two that are free and neither may go: the one that is promised twice is in their way.
  const free = ofPlayer.filter((c) => !c.committed).length;
  return free === 1 ? "You keep this one" : "Can go once an offer or a sale ends";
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
    const room = Math.min(...title.copies.map((copy) => copy.room ?? Infinity));
    return { ...title, toSpare: Math.min(toSpare, room) };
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
export const copyIdOf = (item: TradeItemView) =>
  item.kind === "roster" ? item.copyId : item.pullId;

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

const finishRank = (item: TradeItemView) =>
  item.kind === "roster" ? editionRank(toEdition(item.edition)) : secretTierRank(item.tier);

/**
 * What is still in the Vault once this copy of it has gone, or these, or null for nothing.
 *
 * The plainest first, and of one finish the ones that are free. Two reads of the same copies are
 * held against each other by this text, and the server promises no order.
 */
export function keptFinishes(
  copies: readonly Listed[],
  ...going: Pick<Listed, "item">[]
): string | null {
  const gone = new Set(going.map(({ item }) => copyIdOf(item)));
  const left = copies.filter(({ item }) => !gone.has(copyIdOf(item)));
  if (left.length === 0) return null;
  left.sort(
    (a, b) =>
      finishRank(b.item) - finishRank(a.item) ||
      (a.committed ?? "").localeCompare(b.committed ?? ""),
  );
  return finishesOf(left.map(({ item, committed }) => ({ finish: finishName(item), committed })));
}

/** What putting one copy up would mean, all of it out of one read of the spares. */
export type CopyTerms<Copy> = {
  /** The copy itself, as that read has it. */
  copy: Copy;
  /** Copies of its card, this one too. */
  held: number;
  /** The finishes that stay behind, or null where nothing does. */
  keeps: string | null;
  /** Whether the card leaves its owner with it. Only a secret can. */
  last: boolean;
};

/**
 * The terms of one copy, found by its own id: null when the read has no such copy. Another copy of
 * the same card and finish is never an answer, however alike the two are.
 */
export function copyTerms<Copy extends Listed>(
  copies: readonly Copy[],
  picked: Listed,
): CopyTerms<Copy> | null {
  const copy = copies.find((c) => copyIdOf(c.item) === copyIdOf(picked.item));
  if (!copy) return null;
  const same = copies.filter((c) => cardKeyOf(c.item) === cardKeyOf(copy.item));
  return {
    copy,
    held: same.length,
    keeps: keptFinishes(same, copy),
    last: copy.item.kind === "secret" && copy.item.lastCopy,
  };
}

/** Whether two reads say the same about a copy: what it is, and what stays once it has gone. */
export const sameTerms = (a: CopyTerms<Listed>, b: CopyTerms<Listed>) =>
  finishName(a.copy.item) === finishName(b.copy.item) && a.keeps === b.keeps && a.last === b.last;
