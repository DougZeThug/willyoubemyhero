// How many people hold each card.
//
// Client-safe. The counts are a league-wide aggregate and deliberately carry no
// denominator: "Held by 7 collectors", never "7 of 13". A denominator over the roster
// would be a promise the numerator cannot keep — only claimed members can be
// counted, so every card would look rarer than it is — and a denominator over
// claimed members quietly announces how many of the group have signed in. It also
// means no response anywhere in this app carries a total, which is what keeps the
// secret set's size protected by construction rather than by care.
import { formatDay } from "./format";

/** `event_participants.id` → how many people hold it. */
export type CardPullCounts = Record<string, number>;

/**
 * The line under a card. Null when nobody holds it yet, and when nobody could say: a card
 * nobody has is not a card with a score of nought.
 *
 * "Held" and not "packed", because the row that is counted goes with the last copy: traded,
 * sold or milled away, and the person is no longer in it. One is "1 current holder" and never
 * "only you", which is a claim about everybody else. A guest's roster cards are on their phone
 * and nowhere else, and a guest with two phones is two collections.
 */
export function heldByLabel(count: number | null | undefined): string | null {
  if (!count || count <= 0) return null;
  return count === 1 ? "1 current holder" : `Held by ${count} collectors`;
}

/** One of your own card_pulls rows. `tier` is not stored server-side. */
export type MyCard = {
  eventParticipantId: string;
  /** How many times you have pulled it. 2+ means duplicates. */
  pullCount: number;
  /**
   * Best finish you have ever pulled of this card. Unlike `tier` above, this one
   * IS stored server-side — a tier is derived from the combine and can be
   * recomputed from the bundle any time, while a finish is a fact about one pull
   * that exists nowhere else once the device forgets it.
   */
  edition: string;
  /** ISO timestamp of your first pull. */
  firstPulledAt: string;
};

/**
 * Your own pack history — the only per-member view of `card_pulls` there is.
 *
 * No total, for the reason in the header above: the "of 18" a screen shows comes
 * from the roster it already has, never from here. That keeps this response
 * incapable of leaking a set size even if it is ever widened to secrets.
 */
export type MyCardStats = {
  packsOpened: number;
  /** League day of the first and most recent pack, `YYYY-MM-DD`, or null. */
  firstPackOn: string | null;
  lastPackOn: string | null;
  cards: MyCard[];
};

/** How many packs you have opened. Null below one so a new member sees nothing. */
export function packsOpenedLabel(count: number | undefined): string | null {
  if (!count || count <= 0) return null;
  return count === 1 ? "1 pack opened" : `${count} packs opened`;
}

/** The same with the day it began, the one moment of a collector's own the app has on record. */
export function packsSoFar(count: number, firstOn: string | null): string | null {
  const opened = packsOpenedLabel(count);
  return opened && firstOn ? `${opened} · your first on ${formatDay(firstOn)}` : opened;
}

/**
 * Duplicates across everything you have ever pulled.
 *
 * `pullCount` is per card, so the dupes are the pulls beyond the first of each —
 * which is also why a pack of three cards you already own adds three here and
 * nothing to the collection.
 */
export function dupeCount(cards: readonly MyCard[]): number {
  return cards.reduce((n, c) => n + Math.max(0, c.pullCount - 1), 0);
}
