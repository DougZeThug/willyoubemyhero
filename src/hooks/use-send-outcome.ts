import { useSyncExternalStore } from "react";
import type { MemberSession } from "@/lib/member-token";
import type { MatchSeed } from "@/lib/match-draft";

// Survive route changes only. A replacement token creates a new session object.
// No card, partner, payload or route is stored here.
type Receipt = Pick<MatchSeed, "scope" | "key">;
const pending = new WeakMap<MemberSession, Receipt>();
const listeners = new Set<() => void>();
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
export function useSendOutcome(session: MemberSession | null) {
  const value = useSyncExternalStore(
    subscribe,
    () => (session ? pending.get(session) : null),
    () => null,
  );
  function remember(receipt: Receipt | null) {
    if (!session) return;
    if (receipt) pending.set(session, receipt);
    else pending.delete(session);
    for (const notify of listeners) notify();
  }
  // A second status response may arrive after a later Send has begun.
  function resolve(receipt: Receipt) {
    const current = session && pending.get(session);
    if (!current || current.key !== receipt.key || current.scope !== receipt.scope) return false;
    remember(null);
    return true;
  }
  return [value, remember, resolve] as const;
}
