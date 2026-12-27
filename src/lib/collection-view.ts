// View-model rules the vault (/players) and /you share, so the two screens can
// never answer "is the collection known yet?" or "does this phone hold dust?"
// differently.
import { urlFromSet, type ImageUrlSet } from "@/lib/media";
import { ownedLine, summaryReady } from "@/lib/vault-summary";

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

/** The count beside the vault's title, or null until the roster has answered. */
export function summaryLine(
  ready: boolean,
  roster: Parameters<typeof summaryReady>[1],
  held: Parameters<typeof ownedLine>[0],
) {
  return summaryReady(ready, roster) ? ownedLine(held) : null;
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
