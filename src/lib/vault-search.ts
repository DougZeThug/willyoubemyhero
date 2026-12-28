/**
 * What the vault's search field asks of a card.
 *
 * A card is found by its name and by the people an editor wrote down for it, and by nothing
 * else about it. The names of people only ever arrive with a card this collector holds, so
 * there is nothing in here to be asked about anybody else's.
 */

/** Lower case, without the accents, and one kind of apostrophe. */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();

const PUNCTUATION = /[^\p{L}\p{N}\s]+/gu;

/** "D.J." as "dj": how somebody types a name who leaves the points out. */
const closed = (text: string) => plain(text).replace(PUNCTUATION, "").trim().replace(/\s+/g, " ");

/** "D.J." as "d", "j": every place a word can be said to begin. */
const words = (text: string) => plain(text).replace(PUNCTUATION, " ").split(/\s+/).filter(Boolean);

/** Whether the words from some point on, run together, begin with `run`. */
const beginsWithin = (spoken: readonly string[], run: string) =>
  spoken.some((_, i) => spoken.slice(i).join("").startsWith(run));

type Answers = (name: string, people?: readonly string[]) => boolean;

/**
 * The question in the field, ready to be put to every card. Null when nothing is asked.
 *
 * In a card's own name any part will do, as it always has. A person's name only counts from the
 * start of a word: two letters are a whole name on some of these cards, and somewhere in the
 * middle of a great many others.
 */
export function vaultSearch(query: string): Answers | null {
  const raw = query.trim().toLowerCase();
  if (raw === "") return null;
  const asked = words(query);
  // Nothing in it is a letter or a figure. It may still be on a card.
  if (asked.length === 0) return (name) => name.toLowerCase().includes(raw);

  const part = closed(query);
  const run = asked.join("");
  return (name, people = []) => {
    if (closed(name).includes(part) || beginsWithin(words(name), run)) return true;
    const spoken = people.map(words);
    if (spoken.some((person) => beginsWithin(person, run))) return true;
    // "aj ryan", "toss aj": each word begins one that is on the card, in whatever order. Only
    // where people are named, or "the box" would start to find "The Big Ox Band".
    const all = [...words(name), ...spoken.flat()];
    return people.length > 0 && asked.every((word) => all.some((w) => w.startsWith(word)));
  };
}
