import { useCallback, useMemo } from "react";
import { useMyCollection } from "@/hooks/use-my-collection";
import { useMySecrets, useSecretActor } from "@/hooks/use-daily-secret";
import type { TradeItemView, TradeSummaryItem } from "@/lib/trades";

/** What the person looking has of a card: how many, and the finish or level of the best of them. */
export type Mine = { count: number; best: string | null };
export type MineOf = (item: TradeItemView) => Mine | null;

/** How many of this card the person looking holds right now, or null while nobody can say. */
export type HeldOf = (item: TradeItemView) => number | null;

const NONE: Mine = { count: 0, best: null };
const mineIn = ({ count, tier }: { count: number; tier: string }): Mine => ({ count, best: tier });

/**
 * What the viewer holds of anything that is on the table.
 *
 * A secret on an offer that was sent carries no card id, on purpose: an offer may hold one the
 * viewer has never seen. So it is found by its name and its set, and two different cards that share
 * both are answered with null rather than with a guess. A stall names no set at all, so a
 * card from there is looked up by its name alone, under the same rule.
 */
export function useMine(eventId: string | null, rosterIds: string[]): MineOf {
  const mine = useMyCollection(eventId, rosterIds);
  const secrets = useMySecrets(useSecretActor());
  const owned = secrets.data?.cards;
  const byId = useMemo(
    () => new Map((owned ?? []).map((card) => [card.id, mineIn(card)])),
    [owned],
  );
  const bySecret = useMemo(() => {
    const found = new Map<string, Mine | null>();
    for (const card of owned ?? []) {
      const keys = new Set([`${card.collection ?? ""}|${card.name}`, `|${card.name}`]);
      for (const key of keys) found.set(key, found.has(key) ? null : mineIn(card));
    }
    return found;
  }, [owned]);
  // The server's own count or none at all. With that read failed the collection falls back on
  // what this phone remembers, which is good enough to draw a shelf and not to trade on: on a
  // handset that goes round, it is the last person's.
  const { statsKnown: known, collection } = mine;
  return useCallback(
    (item) => {
      if (item.kind === "roster") {
        if (!known) return null;
        const card = collection[item.eventParticipantId];
        return card ? { count: card.count, best: card.edition ?? null } : NONE;
      }
      if (item.viewerOwns === false) return NONE;
      // Out of the spares it comes with its id, and then two cards of one name are two cards.
      const exact = item.cardId ? byId.get(item.cardId) : undefined;
      return exact ?? bySecret.get(`${item.collection ?? ""}|${item.name}`) ?? null;
    },
    [known, collection, byId, bySecret],
  );
}

/** The number alone, for a screen that asks for nothing else. */
export function useHeld(eventId: string | null, rosterIds: string[]): HeldOf {
  const mineOf = useMine(eventId, rosterIds);
  return useCallback((item) => mineOf(item)?.count ?? null, [mineOf]);
}

/** The front of a card that changed hands, or null where the person looking may not see it. */
export type FaceOf = (item: TradeSummaryItem) => string | null;

/**
 * The picture of a card in the league's record, out of the viewer's own Vault and nowhere else:
 * the record goes to everybody, and most of them have never seen the card it names. An older line
 * has the name alone, and two cards of one name are no answer.
 */
export function useFaceOf(): FaceOf {
  const owned = useMySecrets(useSecretActor()).data?.cards;
  return useCallback(
    (item) => {
      if (item.kind !== "secret") return null;
      const { secretCardId: id, name } = item;
      const mine = (owned ?? []).filter((card) => (id ? card.id === id : card.name === name));
      return mine.length === 1 ? (mine[0]?.artUrl ?? null) : null;
    },
    [owned],
  );
}
