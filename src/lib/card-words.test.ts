import { describe, expect, it } from "vitest";
import { cardWords } from "./card-words";

const CARD = `The Pocket Money Kings. Intermediate. 4 stars. LC-02.
Nap Readiness 97
Snack Radius 8
Chair Patrol (Dana) 100%
“Keep the change!” “We throw shade.”
Sign: Never on time.
Scouting report: Loose Change arrive late, sit down first and win anyway. Dana throws, Sam talks.
Ask them about 2019.`;

/** Everything in it, in the order it is read out. */
const read = (text: string) => {
  const { lead, quote, words } = cardWords(text);
  return [
    lead?.title,
    lead?.rest,
    quote,
    ...words.flatMap((w) =>
      w.kind === "stats"
        ? w.stats.flatMap((s) => [s.label, s.value])
        : w.kind === "quotes"
          ? w.quotes
          : w.kind === "said"
            ? [`${w.label}:`, w.text]
            : [w.text],
    ),
  ]
    .filter(Boolean)
    .join(" ");
};

describe("cardWords", () => {
  it("tells the title, the quote, the figures and the prose apart", () => {
    expect(cardWords(CARD)).toEqual({
      lead: { title: "The Pocket Money Kings.", rest: "Intermediate. 4 stars. LC-02." },
      quote: "“Keep the change!”",
      words: [
        {
          kind: "stats",
          stats: [
            { label: "Nap Readiness", value: "97" },
            { label: "Snack Radius", value: "8" },
            { label: "Chair Patrol (Dana)", value: "100%" },
          ],
        },
        { kind: "quotes", quotes: ["“We throw shade.”"] },
        { kind: "said", label: "Sign", text: "Never on time." },
        {
          kind: "said",
          label: "Scouting report",
          text: "Loose Change arrive late, sit down first and win anyway. Dana throws, Sam talks.",
        },
        { kind: "text", text: "Ask them about 2019." },
      ],
    });
  });

  it.each([
    ["a whole card", CARD],
    ["one line", "Lit at 11am. Still going at 11pm."],
    ["two lines", "We throw shade.\nIntermediate"],
    ["a figure on its own", "Kit Moss\nSince 07\nStill here."],
    ["straight quotes", 'The Lot\n"Mine!"\n"No, mine!"'],
    ["a quote in a sentence", "Kit says “no” to everything.\nTwice."],
    ["a time and a colon", "Doors: 11am. Bring 2: one each."],
    ["blank lines and spaces", "  One \n\n\n Two  "],
  ])("loses, adds and changes no word of %s", (_, text) => {
    const wordsOf = (s: string) => s.split(/\s+/).filter(Boolean).sort();
    expect(wordsOf(read(text))).toEqual(wordsOf(text));
  });

  it("leaves a lone sentence as a sentence, and one figure where it stands", () => {
    expect(cardWords("Lit at 11am. Still going.")).toEqual({
      lead: null,
      quote: null,
      words: [{ kind: "text", text: "Lit at 11am. Still going." }],
    });
    expect(cardWords("Kit Moss\nSince 07\nStill here.").words[0]).toEqual({
      kind: "text",
      text: "Since 07",
    });
  });
});
