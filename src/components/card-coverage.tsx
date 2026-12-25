import type { CardUrls, ImageUrlSet } from "@/lib/media";
import type { BulkTarget } from "@/components/card-bulk-upload";

/**
 * How many cards have their layered look and their introduction, and whose are missing.
 *
 * Neither is needed for a card to work, so nothing else ever says that one is not there,
 * and five cards were once left flat for it. Only cards with a front are counted, because
 * there is nothing to add to the others yet.
 */
export function CardCoverage({
  cards,
  targets,
}: {
  cards: Record<string, CardUrls> | undefined;
  targets: BulkTarget[];
}) {
  const fronts = targets.flatMap(({ id, name }) => {
    const front = cards?.[id]?.front;
    return front ? [{ name, front }] : [];
  });
  if (fronts.length === 0) return null;

  const covered = (what: string, has: (front: ImageUrlSet) => unknown) => {
    const missing = fronts.filter(({ front }) => !has(front)).map(({ name }) => name);
    const count = `${what} on ${fronts.length - missing.length} of ${fronts.length}`;
    return { count, missing: missing.length ? `: missing ${missing.join(", ")}` : "" };
  };
  const layered = covered("Layered look", (front) => front.layers);
  const introduced = covered("Introductions", (front) => front.intro);
  return (
    <p className="mt-3 text-meta text-muted-foreground">
      {layered.count} cards{layered.missing}. {introduced.count}
      {introduced.missing}.
    </p>
  );
}
