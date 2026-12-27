import { useEffect, useMemo } from "react";
import { useRouterState } from "@tanstack/react-router";
import { toast } from "sonner";
import { useMyCollection } from "@/hooks/use-my-collection";
import { useAuthUser } from "@/hooks/use-account";
import type { useEventBundle } from "@/hooks/use-event-bundle";
import { useMemberSession } from "@/lib/member-token";
import { tradeAsk } from "@/lib/trade-ask";
import type { TradeIntent } from "@/lib/trade-intent";

/**
 * The ask somebody left on the device while they went for a name (trade-ask.ts), on the
 * screen they come back to.
 *
 * Answers with whose card it is while they still have no name. Once they have one it hands
 * the card to `onArrive`, once: the ask is taken off the device first, so a second visit, or
 * the arrow back to this page, is a blank Trade.
 */
export function useTradeAsk(
  eventId: string | null,
  bundle: ReturnType<typeof useEventBundle>["bundle"],
  onArrive: (intent: TradeIntent) => void,
): string | undefined {
  const me = useMemberSession();
  const { user, loading } = useAuthUser();
  const ask = tradeAsk.useValue();
  // Null while this page is on its way out: the address has already changed to the door, and
  // the door's own history entry says nothing about a card.
  const askedHere = useRouterState({
    select: ({ location }) =>
      location.pathname === "/players/trade" ? (location.state.ask ?? "") : null,
  });

  const roster = useMemo(() => bundle?.participants.map((p) => p.id) ?? [], [bundle]);
  // An empty roster is a read that failed (see useEventBundle), so it says nothing about the card.
  const arriving = me && roster.length > 0 ? ask : null;
  const mine = useMyCollection(arriving ? eventId : null, roster);

  // Nobody signed in, and this visit to Trade was not opened by asking for that card: they
  // turned round, and came back later for something else. Somebody who is signed in and still
  // has to pick a name got here from the sign-in screen, which keeps no note of the ask.
  const abandoned =
    !!ask && !me && !loading && !user && askedHere !== null && askedHere !== ask.eventParticipantId;
  useEffect(() => {
    if (abandoned) tradeAsk.set(null);
  }, [abandoned]);

  useEffect(() => {
    if (!arriving || !bundle || !mine.ready) return;
    tradeAsk.set(null);
    const card = bundle.participants.find((p) => p.id === arriving.eventParticipantId);
    // A new event since, or somebody taken off the roster. There is no card to ask for.
    if (!card || eventId !== arriving.eventId) return;
    // The name they went for can come with a collection. A count nobody could read is not a
    // reason to stop them: the offer is still theirs to look at before it goes anywhere.
    if (mine.statsKnown && (mine.collection[card.id]?.count ?? 0) > 0) {
      toast(`${card.participant.name} is already in your Vault`);
      return;
    }
    onArrive({ side: "want", kind: "roster", eventParticipantId: card.id });
  }, [arriving, bundle, eventId, mine.ready, mine.statsKnown, mine.collection, onArrive]);

  return me || abandoned ? undefined : ask?.name;
}
