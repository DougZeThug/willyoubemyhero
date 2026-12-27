import { useEffect, useMemo, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { toast } from "sonner";
import { useMyCollection } from "@/hooks/use-my-collection";
import { useAuthUser } from "@/hooks/use-account";
import { useDocumentVisible } from "@/hooks/use-document-visible";
import type { useEventBundle } from "@/hooks/use-event-bundle";
import { useMemberSession } from "@/lib/member-token";
import { askLeft, tradeAsk } from "@/lib/trade-ask";
import type { TradeIntent } from "@/lib/trade-intent";

/**
 * The ask that is waiting, for the screens that say whose card it is.
 *
 * Its hour is looked at whenever it is read off the device, and a page that stands open reads
 * it once. So it is taken down here when its time is up, or on the first look at a phone that
 * slept through it.
 */
export function useWaitingAsk() {
  const ask = tradeAsk.useValue();
  const inFront = useDocumentVisible();
  useEffect(() => {
    if (!ask || !inFront) return;
    const timer = setTimeout(() => tradeAsk.set(null), Math.max(0, askLeft(ask)));
    return () => clearTimeout(timer);
  }, [ask, inFront]);
  return ask;
}

/**
 * The ask somebody left on the device while they went for a name (trade-ask.ts), on the
 * screen they come back to.
 *
 * Answers with whose card it is while they still have no name. Once they have one it hands
 * the card to `onArrive`, once: the ask is taken off the device first, so a second visit, or
 * the arrow back to this page, is a blank Trade.
 *
 * `builderOpen` is somebody who pressed Offer before their cards were counted. The card goes in
 * at once then, uncounted, rather than into a builder that has been standing there without it.
 */
export function useTradeAsk(
  eventId: string | null,
  bundle: ReturnType<typeof useEventBundle>["bundle"],
  onArrive: (intent: TradeIntent) => void,
  builderOpen: boolean,
): string | undefined {
  const me = useMemberSession();
  const { user, loading } = useAuthUser();
  const ask = useWaitingAsk();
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

  // Nobody signed in, and this visit to Trade was not opened by asking for that card. Somebody
  // who is signed in and still has to pick a name got here from the sign-in screen, which keeps
  // no note of the ask.
  const [opened] = useState(() => Date.now());
  const elsewhere =
    !!ask && !me && !user && askedHere !== null && askedHere !== ask.eventParticipantId;
  // Then they turned round, and came back later for something else. Unless they asked after
  // this page was opened, which is another tab on its way to a name.
  const abandoned = elsewhere && !loading && ask.at < opened;
  useEffect(() => {
    if (abandoned) tradeAsk.set(null);
  }, [abandoned]);

  // An email link opens a tab of its own, and signs in the one it was sent from as well. The
  // one in front is where they are.
  const inFront = useDocumentVisible();
  useEffect(() => {
    if (!arriving || !bundle || !inFront || !(mine.ready || builderOpen)) return;
    tradeAsk.set(null);
    // A phone that slept can get its name before the timer above gets its turn.
    if (askLeft(arriving) < 0) return;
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
  }, [
    arriving,
    bundle,
    eventId,
    inFront,
    builderOpen,
    mine.ready,
    mine.statsKnown,
    mine.collection,
    onArrive,
  ]);

  return me || elsewhere ? undefined : ask?.name;
}
