// What somebody agreed to when they sold a copy to the house, as `sell_copy_as_agreed` compares it
// with what is true at the moment of the sale. In ids and not in the words on the screen: what a
// finish is called can change, and the database never hears about it.
import { cardKeyOf, copyIdOf, type Listed } from "./spare-titles";
import type { CommittedTo } from "./trades";

export type AgreedSale = {
  /** The edition or the level of the copy that goes. */
  finish: string;
  /** What the button said it brings. */
  pays: number;
  /** Every copy of the card that was said to stay, in any order. Empty: they were told it is the last. */
  keeps: string[];
};

/** A copy that stays: its finish, and what it was said to be promised to. */
type Stays = { grade: string; committed?: CommittedTo };

export const agreedSale = (
  going: { grade: string; value: number },
  stays: readonly Stays[],
): AgreedSale => ({
  finish: going.grade,
  pays: going.value,
  keeps: stays.map(({ grade, committed }) => (committed ? `${grade}:${committed}` : grade)),
});

/** The same, for a copy out of a list of them that somebody picked it from. */
export function agreedFrom(copies: readonly Listed[], going: Listed, value: number): AgreedSale {
  const gradeOf = ({ item }: Listed) => (item.kind === "roster" ? item.edition : item.tier);
  const stays = copies.filter(
    ({ item }) =>
      cardKeyOf(item) === cardKeyOf(going.item) && copyIdOf(item) !== copyIdOf(going.item),
  );
  return agreedSale(
    { grade: gradeOf(going), value },
    stays.map((copy) => ({ grade: gradeOf(copy), committed: copy.committed })),
  );
}
