// View-model rules the vault (/players) and /you share, so the two screens can
// never answer "is the collection known yet?" or "does this phone hold dust?"
// differently.
import { urlFromSet, type ImageUrlSet } from "@/lib/media";
import { rosterKnown, type RosterRead } from "@/lib/vault-summary";

export function idOf(event: { id?: string | null } | null | undefined) {
  return event?.id ?? null;
}

/** Members only: a guest has no dust balance, so the hook is handed nothing to ask about. */
export function dustHolder(dustOn: boolean, member: { participantId: string } | null | undefined) {
  return dustOn ? member?.participantId : null;
}

/** The collection's own flag, held back while an account is still being linked. */
export function collectionSettled(mineReady: boolean, sync: { status: string }) {
  return mineReady && sync.status !== "syncing";
}

/**
 * Whether it is settled who has this phone in their hand.
 *
 * The server, the first render and a sign-in still being read all have no member and no user, and
 * so has a guest. Anything said to a guest waits for this, or everybody else reads it first: that
 * their hundred cards are "saved on this device only", for as long as the page takes to wake up.
 */
export function identityKnown(
  member: object | null,
  account: { user: object | null; loading: boolean; unread?: boolean },
  sync: { status: string },
) {
  if (member) return true;
  // A sign-in that could not be read will not be read: this phone goes on as a guest's, and the
  // guest is told what that means for the cards.
  if (account.loading) return !!account.unread;
  // Signed in, and still being told which cards that is.
  return !account.user || sync.status === "ready" || sync.status === "error";
}

/** What the two screens that count a collection know about it. */
type Holdings = {
  /** `collectionSettled`. */
  ready: boolean;
  /**
   * Signed out on a phone that has been somebody's. The cards still lying in its local store
   * are theirs, and whoever has it now must not be told a number made of them.
   */
  signedOut: boolean;
  /** See `useMyCollection`: a member's failed read is not a count of nought. */
  mine: { collectedCount: number; countKnown: boolean };
  roster: RosterRead;
};

/** Players on the roster this person holds, or null while nobody can say. */
export function rosterHeld({ ready, signedOut, mine, roster }: Holdings): number | null {
  if (!ready || signedOut || !mine.countKnown || !rosterKnown(roster)) return null;
  return mine.collectedCount;
}

/**
 * Different cards held, players and secrets together, or null while either half of the answer
 * is missing.
 *
 * Null and never a partial sum. Somebody whose whole collection is secrets was told "0 owned"
 * for as long as that one request took, and for good when it failed. The last good answer
 * survives a refresh that fails, because the queries keep it under this person's own key.
 */
export function printsHeld(
  holdings: Holdings,
  secrets: {
    /** Null on a phone that has never pulled anything, which holds none and has nobody to ask. */
    actor: string | null;
    data: { pulled: number } | undefined;
  },
): number | null {
  const players = rosterHeld(holdings);
  if (players === null || (secrets.actor && !secrets.data)) return null;
  return players + (secrets.data?.pulled ?? 0);
}

/**
 * How many cards you hold more than one of, across the roster and every set.
 *
 * Cards and not copies, because that is what "Spares only" lays out in the vault: somebody
 * who reads 3 here and goes to look finds three cards.
 */
export function spareCards(
  rosterIds: readonly string[],
  collected: Partial<Record<string, { count: number }>>,
  secrets: readonly { count: number }[],
): number {
  return (
    rosterIds.filter((id) => (collected[id]?.count ?? 0) > 1).length +
    secrets.filter((card) => card.count > 1).length
  );
}

/** The deck back to show on a secret, or null when the event has none. */
export function universalBack(urls: ImageUrlSet | null | undefined) {
  return urlFromSet(urls) ? (urls ?? null) : null;
}

/**
 * Where a card you have not packed sits in the rarity sort.
 *
 * Its real rank, not a sentinel, would float the locked champion to position one
 * and name it — the sort itself becoming the leak the face-down slot exists to
 * close. One shared rank for every locked card, so they fall back to the name
 * tie-break and say nothing about each other either. Well clear of the real ones,
 * which run 0..9.
 */
export const LOCKED_RARITY_RANK = 99;
