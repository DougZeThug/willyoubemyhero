import { stagedRoster, stagedSecret, type Staged } from "./trade-staging";
import type { TradeSpares } from "./trades";
import type { WishOutput } from "./wishlist";

export type MatchSeed = {
  recipientId: string;
  scope: string;
  key: string;
  give: Staged[];
  want: Staged[];
};
export function matchedSide(
  spares: TradeSpares,
  stake: WishOutput["prepare"]["give"],
  incoming = false,
): Staged[] {
  if (!stake) return [];
  const row =
    stake.kind === "secret"
      ? spares.secrets.find((s) => s.pullId === stake.copy && s.tier === stake.grade)
      : spares.roster.find((r) => r.copyId === stake.copy && r.edition === stake.grade);
  if (!row || row.committed) throw new Error("Trade changed");
  const pick = "pullId" in row ? stagedSecret(row) : stagedRoster(row);
  if (incoming) {
    pick.item.viewerOwns = false;
    if (pick.item.kind === "secret") {
      pick.item.artUrl = null;
      pick.item.collection = null;
    }
  }
  return [pick];
}
export function retained(seed: MatchSeed | undefined, give: Staged[], want: Staged[]) {
  return seed &&
    [...seed.give, ...seed.want].some((s) => [...give, ...want].some((item) => item.key === s.key))
    ? seed
    : undefined;
}
