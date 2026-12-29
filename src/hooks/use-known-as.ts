import { useCallback, useMemo } from "react";
import type { RosterCardLookup } from "@/components/trade-offer-card";
import { useMySecrets, useSecretActor } from "@/hooks/use-daily-secret";
import { useSetName } from "@/hooks/use-secret-collections";
import type { TradeItemView } from "@/lib/trades";

/** What a card in a list answers to besides its name. */
export type KnownAs = (item: TradeItemView) => readonly string[];

/** The people on a special card, the names an editor approved for it, and the set it is filed in. */
export const secretKnownAs = (
  card: { people?: readonly string[]; aliases?: readonly string[] } | undefined,
  set: string | null,
): string[] => [...(card?.people ?? []), ...(card?.aliases ?? []), ...(set ? [set] : [])];

/** A player's nickname and fantasy team: what the league calls them besides their name. */
export const playerKnownAs = (player: {
  nickname: string | null;
  fantasy_team_name: string | null;
}): string[] => [player.nickname, player.fantasy_team_name].filter((name) => !!name) as string[];

/**
 * The people, the team and the set a card can be found by, in every list one is picked from.
 *
 * Out of what this collector may already read: their own Vault, and the roster. A special card on
 * somebody else's side that is not in this Vault came without an id or a set, and so it answers to
 * nothing here either. Searching a friend's cards must not tell more than looking at them.
 */
export function useKnownAs(lookup: RosterCardLookup): KnownAs {
  const mine = useMySecrets(useSecretActor()).data?.cards;
  const setName = useSetName();
  const byId = useMemo(() => new Map((mine ?? []).map((card) => [card.id, card])), [mine]);
  return useCallback(
    (item) => {
      if (item.kind === "roster") return lookup(item.eventParticipantId).known ?? [];
      const card = item.cardId ? byId.get(item.cardId) : undefined;
      return secretKnownAs(card, setName(item.collection));
    },
    [lookup, byId, setName],
  );
}
