import { useMemo } from "react";
import type { StageCard } from "@/components/showcase-stage";
import type { MyCollection } from "@/hooks/use-my-collection";
import type { ImageUrlSet } from "@/lib/media";
import type { OwnedSecret } from "@/lib/secret-cards";
import { stagedIds, useShowcase } from "@/lib/showcase";
import { rosterFavouriteId, secretFavouriteId } from "@/lib/vault-favourites";

/**
 * The cards on somebody's display, and everything they could put there.
 *
 * Built from the two collections and nothing else, so a card nobody here has packed has no
 * way onto the stage: not through a stored id, and not through a suggestion. The vault and
 * your own page both show it, and this is the one place that decides what it holds.
 */
export function useStage({
  actor,
  eventId,
  waiting,
  roster,
  faces,
  collected,
  secrets,
  suggested,
  onSecret,
}: {
  actor: string | null;
  eventId: string | null;
  /** While the collection is unknown nothing is staged, rather than the last person's cards. */
  waiting: boolean;
  /** The roster cards that are face up here, and no others. */
  roster: readonly { id: string; participant: { name: string } }[];
  faces: Record<string, { front?: ImageUrlSet | null } | undefined> | undefined;
  collected: MyCollection["collection"];
  secrets: readonly OwnedSecret[];
  /** Ids to stand there while nobody has chosen, before the newest cards do. */
  suggested?: readonly string[];
  onSecret: (card: OwnedSecret) => void;
}) {
  const { chosen, save } = useShowcase(actor, eventId);
  /** Everything held, newest first. */
  const held = useMemo<StageCard[]>(() => {
    if (waiting) return [];
    const players = roster.map((p) => ({
      at: collected[p.id]?.pulledAt ?? 0,
      card: {
        id: rosterFavouriteId(p.id),
        rosterId: p.id,
        name: p.participant.name,
        url: faces?.[p.id]?.front ?? null,
      },
    }));
    const secret = secrets.map((s) => ({
      at: Date.parse(s.firstPulledOn),
      card: {
        id: secretFavouriteId(s.id),
        name: s.name,
        url: s.artUrl,
        onOpen: () => onSecret(s),
      },
    }));
    return [...secret, ...players].sort((a, b) => b.at - a.at).map((entry) => entry.card);
  }, [waiting, roster, faces, collected, secrets, onSecret]);

  const staged = useMemo(() => {
    const byId = new Map(held.map((card) => [card.id, card]));
    return stagedIds(chosen, new Set(byId.keys()), [
      ...(suggested ?? []),
      ...held.map((card) => card.id),
    ]).flatMap((id) => byId.get(id) ?? []);
  }, [held, chosen, suggested]);
  const ids = useMemo(() => staged.map((card) => card.id), [staged]);

  return { held, staged, ids, save };
}
