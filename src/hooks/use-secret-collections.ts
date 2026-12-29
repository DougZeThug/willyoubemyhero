import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { labelsOf } from "@/lib/card-labels";
import { getSecretCollections } from "@/lib/secret-cards.functions";
import {
  SECRET_COLLECTIONS,
  secretCollectionLabel,
  type SecretCollection,
} from "@/lib/secret-cards";
import type { TradeItemView } from "@/lib/trades";

/**
 * The sets, purely for their names, their colours and their order.
 *
 * Says nothing about what is inside one — the response carries no sizes, by
 * design — so the vault's silence about unpulled cards holds even though this
 * travels to a phone that owns nothing from any of them.
 *
 * Lifted out of the vault, which asked for this inline, once the set chip needed
 * the same list in the viewer, the trade screen and the shop. One query key
 * across all four, so the three new callers cost nothing over the wire.
 *
 * `undefined` while it is still in the air, and NOT the shipped list: the two are
 * different answers. Every consumer here forwards it to `setAccent` or the
 * shelves, whose default parameter is that shipped list — so an unanswered
 * query falls back to the four sets that shipped, while a genuinely empty one
 * stays empty. For a name on its own, ask `useSetName`.
 */
export function useSecretCollections(): readonly SecretCollection[] | undefined {
  return useCollectionsQuery().data?.collections;
}

function useCollectionsQuery() {
  const fn = useServerFn(getSecretCollections);
  return useQuery({
    queryKey: ["secret-collections"],
    queryFn: () => fn(),
    staleTime: 30 * 60_000,
  });
}

/**
 * What to call the set a card is filed in, or null for a card filed in none.
 *
 * The live list first, then the sets that shipped, then the id in words. An admin can hide a
 * set while its cards are still in somebody's vault, and the live list leaves hidden sets
 * out: asked for one of those it would answer `legacyPets`, which reads as a bug.
 *
 * Null too while the list is on its way and might still have the name in it: the line beside a
 * card is read out as soon as it is there, and a guess would be read out in the name's place.
 * Without a signal nothing is on its way, and the guess is what there is.
 */
export function useSetName(): (collection: string | null | undefined) => string | null {
  const { data, isPending, fetchStatus, failureCount, errorUpdateCount } = useCollectionsQuery();
  const sets = data?.collections;
  // One try has failed is as good as an answer: asking again says pending again, and every card
  // that is opened asks again.
  const asking = isPending && fetchStatus === "fetching" && !failureCount && !errorUpdateCount;
  // The same function until an answer changes: the binder is sorted and searched by it.
  return useCallback(
    (collection) => {
      if (!collection) return null;
      const live = sets?.some((set) => set.id === collection);
      const shipped = SECRET_COLLECTIONS.some((set) => set.id === collection);
      if (asking && !live && !shipped) return null;
      return secretCollectionLabel(collection, live ? sets : undefined);
    },
    [sets, asking],
  );
}

/**
 * Whose card a copy of your own is, for the line under its name: its set, or that it is a
 * player's. Two cards can share a name and a finish and differ in nothing but this.
 */
export function useSetOf(): (item: TradeItemView) => string | null {
  const setName = useSetName();
  return (item) => (item.kind === "secret" ? setName(item.collection) : "Player card");
}

/** `labelsOf`, for cards that know their set by its id. One without the field is on the roster. */
export function useCardLabels(
  cards: readonly { id: string; name: string; collection?: string | null }[],
): (card: { id: string; name: string }) => string {
  const setName = useSetName();
  const labels = labelsOf(
    cards.map(({ id, name, collection }) => ({
      id,
      name,
      set: collection === undefined ? "Roster" : setName(collection),
    })),
  );
  return (card) => labels.get(card.id) ?? card.name;
}
