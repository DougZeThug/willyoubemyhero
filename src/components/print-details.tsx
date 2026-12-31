import type { ReactNode } from "react";
import { BookOpenText, ChevronDown, ScrollText } from "lucide-react";
import { LevelPips } from "@/components/level-pips";
import { heldByLabel } from "@/lib/card-pulls";
import { cardWords, type CardWord } from "@/lib/card-words";
import { editionBaseChance, editionStyle, type Edition } from "@/lib/card-edition";
import { formatDay } from "@/lib/format";
import { secretTierOddsLabel, secretTierStyle } from "@/lib/secret-rarity";

/** One thing about a print: what it is called, what it is, and a word on what that means. */
export type PrintFact = { term: string; value: ReactNode; note?: string };

/**
 * What a copy is, for whoever wants to know: closed until asked, under the name and the set.
 *
 * It is where a chance is printed, because it is the only place with room to say of what. On
 * the line under a card "Common · 70%" was read as the odds of that card.
 */
export function PrintDetails({ facts }: { facts: readonly (PrintFact | null)[] }) {
  return (
    <Fold icon={<ScrollText />} title="Print details">
      <dl>
        {facts.map(
          (fact) =>
            fact && (
              <div key={fact.term}>
                <dt>{fact.term}</dt>
                <dd>
                  {fact.value}
                  {fact.note && <p>{fact.note}</p>}
                </dd>
              </div>
            ),
        )}
      </dl>
    </Fold>
  );
}

/** Two lines on a phone. Anything longer is read under "What the card says". */
const SHORT = 90;

/**
 * The one line by the name: what the commissioner wrote about the card, and otherwise what
 * somebody on it is quoted with. The rest of its words stay folded up below.
 */
export function CardQuote({ flavour, text }: { flavour: string | null; text?: string }) {
  const quote = text ? cardWords(text).quote : null;
  const line = flavour?.trim() ? `“${flavour}”` : quote && quote.length <= SHORT ? quote : null;
  return line && <p className="nf-story">{line}</p>;
}

/**
 * The words on the picture, as words: they grow with the phone's text, wrap, and can be read
 * out. Half of what is funny about a card is set in type too small to hold up to anybody.
 *
 * Set like the card sets them and not run together: its line on its own, the figures in a column,
 * the rest as prose. It is all text in reading order, so a screen reader gets the same card.
 */
export function CardWords({ text }: { text: string }) {
  const { lead, quote, words } = cardWords(text);
  return (
    <Fold icon={<BookOpenText />} title="What the card says">
      <div className="nf-words">
        {lead && (
          <p>
            <b>{lead.title}</b> {lead.rest}
          </p>
        )}
        {quote && (
          <blockquote>
            <p>{quote}</p>
          </blockquote>
        )}
        {words.map((word, i) => (
          <CardWordView key={i} word={word} />
        ))}
      </div>
    </Fold>
  );
}

function CardWordView({ word }: { word: CardWord }) {
  switch (word.kind) {
    case "stats":
      return (
        <dl>
          {word.stats.map(({ label, value }, i) => (
            <div key={i}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      );
    case "quotes":
      return word.quotes.map((said) => (
        <p key={said} className="font-semibold">
          {said}
        </p>
      ));
    case "said":
      return (
        <div>
          <p className="nf-mark mb-1 text-gold">{word.label}</p>
          <p>{word.text}</p>
        </div>
      );
    case "text":
      return <p>{word.text}</p>;
  }
}

function Fold({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <details className="nf-print">
      <summary className="nf-line">
        <span aria-hidden className="nf-line-icon">
          {icon}
        </span>
        <span className="min-w-0 flex-1 font-bold leading-tight">{title}</span>
        <ChevronDown aria-hidden className="nf-print-mark h-4 w-4 text-muted-foreground" />
      </summary>
      {children}
    </details>
  );
}

type Copies = {
  copies: number;
  /** What each of those looks like, where that is known of all of them. */
  looks?: readonly string[];
  /** Off a pack's receipt: the day this copy came out of it, and whether it has left since. */
  pulledOn?: string | null;
  now?: string | null;
};

/** Not next to a copy that has left, where the count is of others. Nought is nobody can say. */
const copiesFact = ({ copies, looks, now }: Copies, look: string): PrintFact | null => {
  if (copies < 1 || now === "gone") return null;
  const alike = looks?.filter((one) => one === look).length ?? copies;
  if (alike < copies) return { term: "Yours", value: `${alike} of your ${copies} copies` };
  return { term: "Yours", value: copies === 1 ? "1 copy" : `${copies} copies` };
};

/** Nobody could say, and nobody holds it, are both a line left out and never a nought. */
const holdersFact = (count: number | null | undefined): PrintFact | null => {
  const held = heldByLabel(count);
  return held === null ? null : { term: "In the league", value: held };
};

/**
 * The day of the very copy where a pack is there to say so, and else of the oldest one held.
 * "Oldest copy" and not "you", because a copy that came in a trade keeps the day its first owner
 * pulled it. And where they are not all alike, nobody has said which of them that is.
 */
const dayFact = (oldest: string | null, { copies, looks, pulledOn }: Copies): PrintFact | null => {
  const day = formatDay(pulledOn ?? oldest);
  if (day === "—") return null;
  if (copies < 2 || pulledOn) return { term: "Pulled", value: day };
  const note = new Set(looks).size > 1 ? "Not always the one shown here." : undefined;
  return { term: "Oldest copy pulled", value: day, note };
};

/** A secret's, which is deliberately less than a roster card's: never a denominator or a set size. */
export function secretPrintFacts(
  card: { tier: string; firstPulledOn: string; ownerCount: number | null } & Copies,
  /** The copies have been counted already, right above this. */
  counted = false,
): (PrintFact | null)[] {
  const level = secretTierStyle(card.tier);
  return [
    {
      term: "Level",
      value: (
        <span className="inline-flex items-center gap-2" style={{ color: level.accent }}>
          {level.label}
          <LevelPips tier={card.tier} />
        </span>
      ),
      note:
        `Base chance of this level on a standard secret roll: ${secretTierOddsLabel(card.tier)}. ` +
        "A reward with a guaranteed level has better odds. This is not the chance of drawing this card.",
    },
    counted ? null : copiesFact(card, card.tier),
    dayFact(card.firstPulledOn, card),
    holdersFact(card.ownerCount),
  ];
}

export function rosterPrintFacts(
  card: { edition: Edition; ownerCount?: number } & Copies,
  counted = false,
): (PrintFact | null)[] {
  const finish = editionStyle(card.edition);
  return [
    {
      // Not "Finish" on its own: a roster card may well say "Top three finish" just above.
      term: "Print finish",
      value:
        card.edition === "standard" ? (
          finish.label
        ) : (
          <span style={{ color: finish.accent }}>{finish.label}</span>
        ),
      note:
        `Base chance of this finish on a standard roll: ${editionBaseChance(card.edition)}. ` +
        "This is not the chance of drawing this card.",
    },
    counted ? null : copiesFact(card, card.edition),
    dayFact(null, card),
    holdersFact(card.ownerCount),
  ];
}
