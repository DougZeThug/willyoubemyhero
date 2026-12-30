// A set that belongs to a party: only the people who were there find its cards in packs. Postgres
// keeps the list and decides (20261229180000_party_sets.sql); this is what the screens say about it.

import { formatDay } from "./format";
import { previousDay } from "./streaks";

/** A day still to come, or today, whose pack is sure to hold cards of the party for its guests. */
export type PartyPromise = {
  day: string;
  /** How many cards the pack has, and how many of them at least are the party's. */
  cards: number;
  promised: number;
};

/** What scanning the printed code comes to. */
export type PartyCheckIn =
  | {
      ok: true;
      /** The cards that make up for a pack they had opened before they were on the list. */
      lateCardIds: string[];
      /** Told to nobody who is not on the list: what is planned is not public before its day. */
      promise: PartyPromise | null;
    }
  /** A code nobody printed, or one that has stopped working. */
  | { ok: false; reason: "unknown" | "over" };

/** One party, as the commissioner sees it. */
export type Party = {
  /** The set it belongs to. */
  set: string;
  label: string;
  code: string;
  closesAt: string;
  /** Everybody on the list who has a name, first come first. */
  guests: { id: string; name: string; byHand: boolean }[];
  /** Phones on the list whose owner has no name here yet. */
  nameless: number;
  /** Who can still be put on it by hand. */
  others: { id: string; name: string }[];
};

/** Where a printed code leads. `pass` and not `code`: signing in reads a `code` in an address as its own. */
export const partyLink = (origin: string, code: string) => `${origin}/party?pass=${code}`;

const WORDS = ["no", "one", "two", "three", "four", "five", "six"];
const inWords = (n: number) => WORDS[n] ?? String(n);

/** "Tomorrow's pack holds five cards, and at least three of them are from the party." */
export function promiseLine({ day, cards, promised }: PartyPromise, today: string): string {
  const whose =
    day === today
      ? "Today's pack"
      : previousDay(day) === today
        ? "Tomorrow's pack"
        : `The pack on ${formatDay(day)}`;
  if (cards === 1) return `${whose} holds one card, and it is from the party.`;
  const sure =
    promised >= cards
      ? "all of them are"
      : `at least ${inWords(promised)} of them ${promised === 1 ? "is" : "are"}`;
  return `${whose} holds ${inWords(cards)} cards, and ${sure} from the party.`;
}
