import {
  activeEventKey,
  cardUrlsKey,
  eventBundleKey,
  eventCardBackKey,
  photoUrlsKey,
} from "@/lib/query-keys";
import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { subscribeToEventChannel, type ChannelHealth } from "@/lib/event-channel";
import { getEventBundle } from "@/lib/event.functions";
import { useActiveEvent } from "./use-active-event";

export function useEventBundle() {
  const bundleFn = useServerFn(getEventBundle);
  const qc = useQueryClient();
  const [health, setHealth] = useState<ChannelHealth>("connecting");

  // The same query the shell reads for the dust switch — shared rather than
  // duplicated, so the two can never answer differently.
  const event = useActiveEvent();
  const eventId = event.data?.id ?? null;

  // "connecting" is the state before the socket has answered at all. Counting
  // it as degraded would flash an offline banner on every page load.
  const realtimeDegraded = health === "degraded";

  const bundle = useQuery({
    queryKey: eventBundleKey(eventId),
    queryFn: () => bundleFn({ data: { eventId: eventId! } }),
    enabled: !!eventId,
    staleTime: 3_000,
    // No refetchInterval: the poll that backs realtime up lives in the channel
    // registry, one timer per event rather than one per mounted hook.
  });

  useEffect(() => {
    if (!eventId) {
      setHealth("connecting");
      // Explicit, so both arms of this effect return the same shape: there is
      // no channel to leave, so there is no cleanup to give back.
      return undefined;
    }
    return subscribeToEventChannel(eventId, {
      change: () => {
        qc.invalidateQueries({ queryKey: eventBundleKey(eventId) });
        // The event row rides the same channel, so a commissioner's dust switch
        // or nav rows reach other phones here rather than on their next focus.
        // Deliberately not everywhere: /claim and /auth do not mount this hook,
        // so those two screens still wait for a focus refetch — neither shows
        // the bar or the shop, so there is nothing there to go stale.
        qc.invalidateQueries({ queryKey: activeEventKey() });
      },
      eventRow: () => {
        // The universal card back is three more columns on that same row, and
        // these two are the queries that render it. They need the nudge more
        // than the rest: uploadEventCardBack writes the new art to a fresh
        // Date.now() path and then HARD-DELETES the old objects, so a phone
        // holding the previous signed URL is pointed at storage that is gone.
        // Neither query refetches on focus, so without this the only way back
        // is their own timer — 45 minutes for the back, three hours for the
        // card urls.
        //
        // Here rather than in `change` above, which fires for every table on
        // the channel AND on the 15s backstop poll, on a timer. Invalidating
        // there re-signed every participant's image set every fifteen seconds
        // on every phone — getEventCardUrls walks the whole roster — which is
        // both a lot of signing and a nonsense of the three-hour refresh those
        // queries are tuned for.
        //
        // An events-row write is rare and always a commissioner doing
        // something, so an extra re-sign after a dust switch is the price of
        // the upload reaching other phones at all. With realtime down there is
        // no write to ride, so they do wait — but only until the socket is
        // back: event-channel replays this signal on recovery alongside
        // `change`, which is the whole point of having a recovery branch. It is
        // their own 45-minute and 3-hour timers that used to be the only way
        // back from an upload missed during an outage.
        qc.invalidateQueries({ queryKey: eventCardBackKey(eventId) });
        qc.invalidateQueries({ queryKey: cardUrlsKey(eventId) });
      },
      participantRow: () => {
        // The roster's half of the same problem. A photo or card upload, and the
        // variant backfill, write the new art to fresh paths and hard-delete the
        // old objects — so /tv and the board, sitting on three-hour signed URLs
        // that never refetch on focus, would show broken images until their own
        // timer came round. Coalesced by the channel, and never on the poll.
        qc.invalidateQueries({ queryKey: photoUrlsKey(eventId) });
        qc.invalidateQueries({ queryKey: cardUrlsKey(eventId) });
      },
      health: setHealth,
    });
  }, [eventId, qc]);

  const refetchEvent = event.refetch;
  const refetchBundle = bundle.refetch;
  const refetch = useCallback(async () => {
    // The same gate the query above carries, because `refetch()` does not honour
    // `enabled` — it runs the queryFn whatever the flag says. Out of season the
    // Try again button therefore sent `eventId: null` into the validator, and
    // the Zod rejection came back as the FeedError's message: a raw JSON issue
    // array on seven spectator screens, re-thrown by every subsequent tap.
    await Promise.all([refetchEvent(), eventId ? refetchBundle() : Promise.resolve()]);
  }, [refetchEvent, refetchBundle, eventId]);

  return {
    event: event.data,
    bundle: bundle.data,
    loading: event.isLoading || bundle.isLoading,
    error: event.error ?? bundle.error ?? null,
    /**
     * Tables getEventBundle could not read. The bundle coalesces a failed read
     * to an empty array, so without this a broken roster looks like an empty
     * one — which is how /live ended up congratulating nobody on being done.
     */
    failedTables: bundle.data?.failed ?? [],
    /**
     * The last read failed and the query is trying again on its own. `error` stays null
     * for all of its tries, some seven seconds, and what this hook hands out until then is
     * the last good answer. Fine for a board; not for a film that must not cover a clock.
     */
    retrying: bundle.failureCount > 0,
    realtimeDegraded,
    refetch,
  };
}
