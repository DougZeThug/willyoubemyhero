import { useCallback, useMemo } from "react";
import type { StageCard } from "@/components/showcase-stage";
import { playerKnownAs } from "@/hooks/use-known-as";
import type { MyCollection } from "@/hooks/use-my-collection";
import { useReceiptOrder } from "@/hooks/use-receipt-order";
import type { ImageUrlSet } from "@/lib/media";
import type { OwnedSecret } from "@/lib/secret-cards";
import { asPulled, pinnedIds, stagedIds, useShowcase } from "@/lib/showcase";
import { isSecretFavourite, rosterFavouriteId, secretFavouriteId } from "@/lib/vault-favourites";

/** What the sheet that changes the display is opened with. */
export type StageEditor = {
  /** Whose it is, and of which event. */
  owner: string;
  /** Everything they could put there, as far as it has been read. */
  held: readonly StageCard[];
  /**
   * What stands there when it opens, with every pinned card that could not be looked up still
   * in its place: Save writes down the whole display, so a card left out here is a card taken
   * down. Null while there is no telling what it is yet, and then there is nothing to edit.
   */
  start: readonly string[] | null;
  /** Whether this one cannot be looked up right now, which is not the same as not held. */
  unread: (id: string) => boolean;
  /** Why some of `held` is missing, if it is: on its way, or a read that broke. */
  late: "loading" | "failed" | null;
  /** What they call the three together. Empty until they do. */
  line: string;
};

/**
 * The cards on somebody's display, and everything they could put there.
 *
 * Built from the two collections and nothing else, so a card nobody here has packed has no
 * way onto the stage: not through a stored id, and not through a suggestion. The vault, your
 * own page and a card's own page all ask it, and this is the one place that decides what it
 * holds.
 */
export function useStage({
  actor,
  eventId,
  waiting,
  rosterUnread,
  roster,
  faces,
  collected,
  secrets,
  suggested,
}: {
  actor: string | null;
  eventId: string | null;
  /** While the collection is unknown nothing is staged, rather than the last person's cards. */
  waiting: boolean;
  /**
   * The roster or this person's count of it could not be read. What `roster` holds then is
   * whatever the phone remembers, and a player missing from it may well still be theirs.
   */
  rosterUnread: boolean;
  /** The roster cards that are face up here, and no others. */
  roster: readonly {
    id: string;
    participant: { name: string } & Parameters<typeof playerKnownAs>[0];
  }[];
  faces: Record<string, { front?: ImageUrlSet | null } | undefined> | undefined;
  collected: MyCollection["collection"];
  /** The secrets query, whole: "none", "not yet" and "could not say" are three answers here. */
  secrets: { data?: { cards: readonly OwnedSecret[] }; isLoading: boolean };
  /** Ids to stand there while nobody has chosen, before the newest cards do. */
  suggested?: readonly string[];
}) {
  const { owner, chosen, line, save } = useShowcase(actor, eventId);
  const receipt = useReceiptOrder();
  const mySecrets = secrets.data?.cards;
  /** Everything held, newest first. */
  const held = useMemo<StageCard[]>(() => {
    if (waiting) return [];
    const players = roster.map((p) => ({
      at: collected[p.id]?.pulledAt ?? 0,
      card: {
        id: rosterFavouriteId(p.id),
        name: p.participant.name,
        url: faces?.[p.id]?.front ?? null,
        known: playerKnownAs(p.participant),
      },
    }));
    const secret = (mySecrets ?? []).map((s) => ({
      at: Date.parse(s.acquiredAt ?? s.firstPulledOn),
      card: {
        id: secretFavouriteId(s.id),
        name: s.name,
        url: s.artUrl,
        collection: s.collection ?? null,
        known: [...(s.people ?? []), ...(s.aliases ?? [])],
      },
    }));
    // By id where two arrived together, so every page that asks suggests the same three.
    return [...secret, ...players]
      .sort((a, b) => b.at - a.at || a.card.id.localeCompare(b.card.id))
      .map((entry) => entry.card);
  }, [waiting, roster, faces, collected, mySecrets]);

  const staged = useMemo(() => {
    const byId = new Map(held.map((card) => [card.id, card]));
    const newest = held.map((card) => card.id);
    // Nothing here but one pack: as its receipt has it, from the top.
    const first = newest.every((id) => receipt?.includes(id)) ? (receipt ?? []) : [];
    return stagedIds(chosen, new Set(byId.keys()), [
      ...(suggested ?? []),
      ...first,
      ...asPulled(newest, receipt),
      ...newest,
    ]).flatMap((id) => byId.get(id) ?? []);
  }, [held, chosen, suggested, receipt]);
  const ids = useMemo(() => staged.map((card) => card.id), [staged]);

  const secretsUnread = !mySecrets;
  const unread = useCallback(
    // `waiting` for a secret too: nothing is in `held` then, whichever half is being read. A
    // retry goes through here with the sheet open, and Save would write down what it left.
    (id: string) => waiting || (isSecretFavourite(id) ? secretsUnread : rosterUnread),
    [secretsUnread, waiting, rosterUnread],
  );
  // A card nobody can look up keeps its spot: starring one player's card, or saving a display
  // that was only looked at, must not quietly take the others down.
  const standing = useMemo(() => pinnedIds(ids, chosen, unread), [ids, chosen, unread]);
  const loading = secrets.isLoading;
  /** What pinning one more card starts from, or null while that would lose somebody's pins. */
  const pins = waiting || loading ? null : standing;

  const late: StageEditor["late"] =
    waiting || loading ? "loading" : (actor && secretsUnread) || rosterUnread ? "failed" : null;
  /** The same for the display itself: some of what is pinned there is not in `staged`. */
  const missing = standing.length > ids.length ? late : null;

  const editor = useMemo<StageEditor>(
    () => ({
      owner,
      held,
      // Nobody has chosen yet, so what stands there is a suggestion, and half of what it is
      // made from is still on its way.
      start: waiting || (loading && !chosen) ? null : standing,
      unread,
      late,
      line,
    }),
    [owner, held, waiting, loading, chosen, standing, unread, late, line],
  );

  /**
   * What stands there is not settled yet: which three nobody chose, or one that somebody did. The
   * roster is read before the secrets are, and a fan made of the first half alone is one that
   * nobody put there, changing under the eyes of whoever knows theirs.
   */
  const coming = editor.start === null || missing === "loading";

  return { held, staged, ids, pins, save, editor, missing, coming };
}
