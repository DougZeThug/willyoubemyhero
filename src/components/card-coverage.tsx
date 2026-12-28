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
  waitingFilms,
}: {
  cards: Record<string, CardUrls> | undefined;
  targets: BulkTarget[];
  /** Whose introduction is up and waits for the launch: no player's answer has it in it yet. */
  waitingFilms: string[];
}) {
  const fronts = targets.flatMap(({ id, name }) => {
    const front = cards?.[id]?.front;
    return front ? [{ id, name, front }] : [];
  });
  if (fronts.length === 0) return null;

  const covered = (what: string, has: (front: ImageUrlSet, id: string) => unknown) => {
    const missing = fronts.filter(({ front, id }) => !has(front, id)).map(({ name }) => name);
    const count = `${what} on ${fronts.length - missing.length} of ${fronts.length}`;
    return { count, missing: missing.length ? `: missing ${missing.join(", ")}` : "" };
  };
  const layered = covered("Layered look", (front) => front.layers);
  const waits = (id: string) => waitingFilms.includes(id);
  const introduced = covered("Introductions", (front, id) => front.intro || waits(id));
  const waiting = fronts.filter(({ id }) => waits(id)).length;
  return (
    <p className="mt-3 text-meta text-muted-foreground">
      {layered.count} cards{layered.missing}. {introduced.count}
      {introduced.missing}.{waiting > 0 && ` ${waiting} waiting for the launch.`}
    </p>
  );
}
