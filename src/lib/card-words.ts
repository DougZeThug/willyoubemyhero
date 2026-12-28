/**
 * The words on a card, as somebody typed them off it, told apart by what they are.
 *
 * They are typed one thing to a line and kept as plain text, so nothing has to be marked up and an
 * old entry reads as well as a new one. A line that is none of these is a paragraph, which is also
 * what becomes of anything read wrongly. No word is added, dropped or changed.
 */
export type CardWord =
  | { kind: "stats"; stats: { label: string; value: string }[] }
  | { kind: "quotes"; quotes: string[] }
  /** "Scouting report: …". The label is printed over the text, as it is on the card. */
  | { kind: "said"; label: string; text: string }
  | { kind: "text"; text: string };

const QUOTE = /[“"][^“”"]+[”"]/g;
/** A line with nothing but quotes in it. */
const ONLY_QUOTES = /^(?:[“"][^“”"]+[”"]\s*)+$/;
const STAT = /^(\D.{0,39}?)\s+(\d{1,3}%?)$/;
const LABELLED = /^(\p{Lu}[^:.!?“”"]{1,40}):\s+(\S.*)$/u;
/** Longer than this and it is a sentence somebody opened with, not a title. */
const LEAD = 140;

const statOf = (line: string | undefined) => (line === undefined ? null : STAT.exec(line));

type Read = {
  /** What it calls itself, and the small print after that. */
  lead: { title: string; rest: string } | null;
  /** The first one, which stands on its own over everything the card only says in passing. */
  quote: string | null;
  words: CardWord[];
};

export function cardWords(text: string): Read {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const words: CardWord[] = [];
  let lead: Read["lead"] = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const stat = statOf(line);
    const last = words[words.length - 1];
    // One figure at the end of a line can be anything. Two in a row are a table.
    if (stat && (last?.kind === "stats" || statOf(lines[i + 1]))) {
      const entry = { label: stat[1]!, value: stat[2]! };
      if (last?.kind === "stats") last.stats.push(entry);
      else words.push({ kind: "stats", stats: [entry] });
      continue;
    }
    if (ONLY_QUOTES.test(line)) {
      words.push({ kind: "quotes", quotes: line.match(QUOTE) ?? [] });
      continue;
    }
    const labelled = LABELLED.exec(line);
    if (labelled) words.push({ kind: "said", label: labelled[1]!, text: labelled[2]! });
    else if (i === 0 && lines.length > 1 && line.length <= LEAD) lead = leadOf(line);
    else words.push({ kind: "text", text: line });
  }
  const first = words.find((word) => word.kind === "quotes");
  const quote = first?.quotes.shift() ?? null;
  return {
    lead,
    quote,
    words: words.filter((word) => word.kind !== "quotes" || word.quotes.length > 0),
  };
}

function leadOf(line: string): Read["lead"] {
  const end = line.search(/[.!?]\s/);
  if (end < 0) return { title: line, rest: "" };
  return { title: line.slice(0, end + 1), rest: line.slice(end + 1).trim() };
}
