// A set that belongs to a party: only the people who were there find its cards in packs. Postgres
// keeps the list and decides (20261229180000_party_sets.sql); this is what the screens say about it.

/** What scanning the printed code comes to. */
export type PartyCheckIn =
  | {
      ok: true;
      /** The card that makes up for a pack they had opened before they were on the list. */
      lateCardId: string | null;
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
