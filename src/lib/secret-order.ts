// The order the cards inside an owned set stand in, under the vault's own sort.
//
// "Sort by" used to move the roster and nothing else, and with fifty prints arriving at once
// the sets are where somebody goes looking. Only ever handed cards this person holds, so
// there is nothing here to say about the ones they do not.
import { seededRng, shuffle } from "./format";
import type { OwnedSecret } from "./secret-cards";
import { secretTierRank } from "./secret-rarity";
import type { VaultSort } from "./vault-layout";

const byName = (a: OwnedSecret, b: OwnedSecret) =>
  a.name.localeCompare(b.name) ||
  // Two editions of one person: the newer one first, and always the same way round.
  b.firstPulledOn.localeCompare(a.firstPulledOn) ||
  a.id.localeCompare(b.id);

/**
 * Hand this everything somebody holds and filter afterwards. A shuffle deals by where a card
 * is in the list, so dealing what is left after a search would move the whole shelf on every
 * letter typed.
 */
export function orderSecrets(
  cards: readonly OwnedSecret[],
  sort: VaultSort,
  seed: string,
): OwnedSecret[] {
  const list = [...cards].sort(byName);
  switch (sort) {
    case "shuffle":
      return shuffle(
        list.sort((a, b) => a.id.localeCompare(b.id)),
        seededRng(seed),
      );
    case "newest":
      return list.sort((a, b) => b.firstPulledOn.localeCompare(a.firstPulledOn));
    case "rarity":
      return list.sort((a, b) => secretTierRank(a.tier) - secretTierRank(b.tier));
    // The running order and the draft are about the roster. Nobody in a set has either.
    case "order":
    case "pick":
    case "name":
      return list;
  }
}
