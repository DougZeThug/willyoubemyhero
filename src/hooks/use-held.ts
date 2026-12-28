import { useCallback, useMemo } from "react";
import { useMyCollection } from "@/hooks/use-my-collection";
import { useMySecrets, useSecretActor } from "@/hooks/use-daily-secret";
import type { TradeItemView } from "@/lib/trades";

/** How many of this card the person looking holds right now, or null while nobody can say. */
export type HeldOf = (item: TradeItemView) => number | null;

/**
 * What the viewer holds of anything that is on the table.
 *
 * A secret on an offer that was sent carries no card id, on purpose: an offer may hold one the
 * viewer has never seen. So it is found by its name and its set, and two different cards that share
 * both are answered with null rather than with a guess. A stall names no set at all, so a
 * card from there is looked up by its name alone, under the same rule.
 */
export function useHeld(eventId: string | null, rosterIds: string[]): HeldOf {
  const mine = useMyCollection(eventId, rosterIds);
  const secrets = useMySecrets(useSecretActor());
  const owned = secrets.data?.cards;
  const byId = useMemo(() => new Map((owned ?? []).map((card) => [card.id, card.count])), [owned]);
  const bySecret = useMemo(() => {
    const counts = new Map<string, number | null>();
    for (const card of owned ?? []) {
      const keys = new Set([`${card.collection ?? ""}|${card.name}`, `|${card.name}`]);
      for (const key of keys) counts.set(key, counts.has(key) ? null : card.count);
    }
    return counts;
  }, [owned]);
  // The server's own count or none at all. With that read failed the collection falls back on
  // what this phone remembers, which is good enough to draw a shelf and not to trade on: on a
  // handset that goes round, it is the last person's.
  const { statsKnown: known, collection } = mine;
  return useCallback(
    (item) => {
      if (item.kind === "roster") {
        return known ? (collection[item.eventParticipantId]?.count ?? 0) : null;
      }
      if (item.viewerOwns === false) return 0;
      // Out of the spares it comes with its id, and then two cards of one name are two cards.
      const exact = item.cardId ? byId.get(item.cardId) : undefined;
      const held = exact ?? bySecret.get(`${item.collection ?? ""}|${item.name}`);
      return held ?? null;
    },
    [known, collection, byId, bySecret],
  );
}
