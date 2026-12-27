import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { labelsOf } from "@/lib/card-labels";
import { getSecretCollections } from "@/lib/secret-cards.functions";
import { secretCollectionLabel, type SecretCollection } from "@/lib/secret-cards";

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
 * different answers. Every consumer here forwards it to `secretCollectionLabel`
 * or `setAccent`, whose default parameter is that shipped list — so an unanswered
 * query falls back to the four sets that shipped, while a genuinely empty one
 * stays empty and a card keeps its raw id rather than borrowing a stale label.
 */
export function useSecretCollections(): readonly SecretCollection[] | undefined {
  const fn = useServerFn(getSecretCollections);
  const q = useQuery({
    queryKey: ["secret-collections"],
    queryFn: () => fn(),
    staleTime: 30 * 60_000,
  });
  return q.data?.collections;
}

/**
 * What to call the set a card is filed in, or null for a card filed in none.
 *
 * The live list first, then the sets that shipped, then the id itself. An admin can hide a
 * set while its cards are still in somebody's vault, and the live list leaves hidden sets
 * out: asked for one of those it would answer `legacyPets`, which reads as a bug.
 */
export function useSetName(): (collection: string | null | undefined) => string | null {
  const sets = useSecretCollections();
  return (collection) =>
    collection
      ? secretCollectionLabel(collection, sets?.some((c) => c.id === collection) ? sets : undefined)
      : null;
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
