/**
 * What the vault's search field asks of a card.
 *
 * A card is found by its name, by the people an editor wrote down for it, by the other names they
 * approved, such as its team, and by the set it stands in, and by nothing else about it. A first
 * name on a print finds that print and never a surname. Of a special card all of these only ever
 * arrive with one this collector holds, so there is nothing in here to be asked about anybody
 * else's.
 */

/** Lower case, without the accents, and one kind of apostrophe. */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();

const PUNCTUATION = /[^\p{L}\p{N}\s]+/gu;

/**
 * An "and" between two words is left out, on the card and in the question alike: it is printed as
 * "&" and typed as a word. One that comes first stays, or "and" would stop finding Andy.
 */
const withoutAnd = (list: string[]) => list.filter((word, i) => i === 0 || word !== "and");

/** "D.J." as "dj": how somebody types a name who leaves the points out. */
const closed = (text: string) => plain(text).replace(PUNCTUATION, "").trim().replace(/\s+/g, " ");

/**
 * A whole name, for holding against another whole one: "Tom & Tom (by the grill)" as "tom", "tom".
 * What stands in brackets tells two prints of one name apart and is no part of it.
 */
export const nameWords = (text: string): string[] =>
  withoutAnd(closed(text.replace(/\([^)]*\)/g, " ")).split(" ")).filter(Boolean);

/** "D.J." as "d", "j": every place a word can be said to begin. */
const words = (text: string) =>
  withoutAnd(plain(text).replace(PUNCTUATION, " ").trim().split(/\s+/)).filter(Boolean);

/** "A.J." as "AJ", for a question: points between two letters say that they are one name. */
const POINTED = /(^|[^\p{L}\p{N}])(\p{L}(?:\.\s?\p{L}(?![\p{L}\p{N}]))+)/gu;
const askedWords = (query: string) =>
  words(
    plain(query).replace(POINTED, (_, before, pair: string) => before + pair.replace(/[.\s]/g, "")),
  );

/**
 * The same words with the letters that stand alone put together again: "a", "j" as "aj". A pair of
 * initials is one name, printed "A.J." on one card, "AJ" on the next, and typed either way.
 */
function withInitials(list: readonly string[]): string[] {
  const out: string[] = [];
  let run = "";
  for (const word of list) {
    if (word.length === 1) {
      run += word;
      continue;
    }
    if (run) out.push(run);
    run = "";
    out.push(word);
  }
  return run ? [...out, run] : out;
}

/** Everything a card's names can be said to begin with, its initials apart and together. */
const beginnings = (names: readonly string[]) =>
  names.map(words).flatMap((spoken) => [...spoken, ...withInitials(spoken)]);

/** Whether the words from some point on, run together, begin with `run`. */
const beginsWithin = (spoken: readonly string[], run: string) =>
  spoken.some((_, i) => spoken.slice(i).join("").startsWith(run));

type Answers = (name: string, known?: readonly string[]) => boolean;

/**
 * The question in the field, ready to be put to every card. Null when nothing is asked.
 *
 * In a card's own name any part will do, as it always has. A name it is known by only counts from the
 * start of a word: two letters are a whole name on some of these cards, and somewhere in the
 * middle of a great many others.
 */
export function vaultSearch(query: string): Answers | null {
  const raw = query.trim().toLowerCase();
  if (raw === "") return null;
  const asked = askedWords(query);
  // Nothing in it is a letter or a figure. It may still be on a card.
  if (asked.length === 0) return (name) => name.toLowerCase().includes(raw);

  const part = closed(query);
  const joined = (text: string) => withoutAnd(closed(text).split(" ")).join(" ");
  const run = asked.join("");
  return (name, known = []) => {
    if (closed(name).includes(part) || joined(name).includes(joined(query))) return true;
    if (beginsWithin(words(name), run)) return true;
    const spoken = known.map(words);
    if (spoken.some((one) => beginsWithin(one, run))) return true;
    // "aj ryan", "toss aj": each word begins one that is on the card, in whatever order. Only
    // where there is more to it than its name, or "the ox" would start to find "The Big Ox Band".
    const all = beginnings([name, ...known]);
    const each = (list: readonly string[]) =>
      list.every((word) => all.some((w) => w.startsWith(word)));
    return known.length > 0 && (each(asked) || each(withInitials(asked)));
  };
}

/**
 * Which of a card's other names brought it up, for whoever sees it there and wonders why.
 *
 * One that answers the whole question, and one that answers the part of it nothing else on the card
 * does: "kit loose" finds Kit Moss of Loose Change by both. Never for what its set answers: the
 * card stands under that name already.
 */
export function namesFoundBy(
  query: string,
  {
    name,
    people,
    aliases,
    set,
  }: {
    name: string;
    people: readonly string[];
    aliases: readonly string[];
    set?: string | null;
  },
): string[] {
  const matches = vaultSearch(query);
  if (!matches) return [];
  const begins = (spoken: string[], word: string) => spoken.some((one) => one.startsWith(word));
  const said = set ? [...people, set] : people;
  const printed = beginnings([name, ...said]);
  const left = matches(name, said)
    ? []
    : withInitials(askedWords(query)).filter((word) => !begins(printed, word));
  return aliases.filter(
    (one) => matches("", [one]) || left.some((word) => begins(beginnings([one]), word)),
  );
}
