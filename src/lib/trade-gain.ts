import { editionRank, editionStyle, isEdition } from "./card-edition";
import { isSecretTier, secretTierRank, secretTierStyle } from "./secret-rarity";
import type { TradeItemView } from "./trades";

/** What a copy on the table would be to somebody who has the card already. */
export type Gain = {
  /** It is a better one than any they have. */
  best: boolean;
  /** The best one they have, by its level or its finish. */
  owned: string;
};

/** The same for any card on the table, by whoever knows what is in the Vault. */
export type GainOf = (item: TradeItemView, leaving: readonly TradeItemView[]) => Gain | null;

/** Rather too often than not: a line left out is a line nobody misses. */
const sameCard = (a: TradeItemView, b: TradeItemView) =>
  a.kind === "secret"
    ? b.kind === "secret" && a.name === b.name
    : b.kind === "roster" && a.eventParticipantId === b.eventParticipantId;

/**
 * A copy next to the best one its new owner holds: a level against a level, a finish against a
 * finish, and never the one against the other.
 *
 * Null wherever that is not a plain comparison: a card they have none of, one nobody can say it
 * of, a level this version doesn't know, and a card they are giving a copy of in the same deal,
 * because the one it is compared with may be the one that leaves.
 */
export function gainOf(
  item: TradeItemView,
  best: string | null | undefined,
  leaving: readonly TradeItemView[],
): Gain | null {
  if (!best || item.viewerOwns === false) return null;
  if (leaving.some((other) => sameCard(other, item))) return null;
  if (item.kind === "secret") {
    if (!isSecretTier(best) || !isSecretTier(item.tier)) return null;
    return {
      best: secretTierRank(item.tier) < secretTierRank(best),
      owned: secretTierStyle(best).label,
    };
  }
  if (!isEdition(best) || !isEdition(item.edition)) return null;
  return {
    best: editionRank(item.edition) < editionRank(best),
    owned: editionStyle(best).label,
  };
}
