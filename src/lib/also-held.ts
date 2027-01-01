import type { OwnedSecret } from "@/lib/secret-cards";
import { nameWords } from "@/lib/vault-search";

/** A card to start from. One of the sets is looked up in `mine`; the roster has a name and no more. */
export type From = { kind: "roster" | "secret"; id: string; name: string };
type Named = { title: string[]; says: ReadonlySet<string> };

const named = (title: string, others: readonly string[] = []): Named => ({
  title: nameWords(title),
  says: new Set(others.map((one) => nameWords(one).join(" "))),
});

/**
 * Whether two cards belong together: a player and their team, a pet and who it lives with.
 *
 * Only by whole names that an editor wrote down for one of the two and that are the title of the
 * other, never by a guess. Each naming the other is enough. Where only one of them does, a first
 * name is not: two Danas are two people, and the one on a team card may be either.
 */
function belong(one: Named, other: Named): boolean {
  const [a, b] = [one.title.join(" "), other.title.join(" ")];
  if (a === b) return false;
  const [there, back] = [one.says.has(b), other.says.has(a)];
  if (there && back) return true;
  const whole = (there && other.title.length > 1) || (back && one.title.length > 1);
  // "Kit Moss" down as another name of "Kitty Moss" is the same person spelled two ways.
  const respelled = one.title[0] === other.title[0] || one.title.at(-1) === other.title.at(-1);
  return whole && !respelled;
}

/**
 * The cards of this collector's own that belong with one of theirs, one name after the other.
 *
 * Out of `mine` and nothing else, so there is never a word in it about a card they have not got.
 * A card that is not theirs any more leads nowhere either.
 */
export function alsoHeld(from: From, mine: readonly OwnedSecret[]): OwnedSecret[] {
  const own = mine.find((card) => card.id === from.id);
  if (from.kind === "secret" && !own) return [];
  const names = (card: OwnedSecret) => named(card.name, [...(card.people ?? []), ...(card.aliases ?? [])]); // prettier-ignore
  const here = own ? names(own) : named(from.name);
  const found = mine.filter((card) => belong(here, names(card)));
  const order = [...new Set(found.map((card) => card.name))];
  return order.flatMap((name) => found.filter((card) => card.name === name));
}

/** "Loose Change", "Bean Ashby and Kit Moss", "Bean Ashby, Kit Moss and 2 more". */
export function whoElse(cards: readonly OwnedSecret[]): string {
  const names = [...new Set(cards.map((card) => card.name))];
  if (names.length > 3) return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
  const last = names.pop() ?? "";
  return names.length ? `${names.join(", ")} and ${last}` : last;
}
