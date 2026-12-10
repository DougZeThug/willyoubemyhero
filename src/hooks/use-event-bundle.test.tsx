// The hook every screen reads the combine through. Its job here is to stop
// lying: a failed fetch has to look different from an empty one, and a dead
// socket has to be visible rather than a page that quietly stops updating.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createQueryWrapper } from "@/test/query";
import { makeBundle } from "@/test/fixtures";
import type { ChannelHealth, EventChannelSubscriber } from "@/lib/event-channel";

const getActiveEvent = vi.fn();
const getEventBundle = vi.fn();

vi.mock("@/lib/event.functions", () => ({
  getActiveEvent: (...args: unknown[]) => getActiveEvent(...args),
  getEventBundle: (...args: unknown[]) => getEventBundle(...args),
}));

// useServerFn only exists to bind a server function to the router; in a test the
// function itself is already callable.
vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useServerFn: (fn: unknown) => fn };
});

const subscribers: { eventId: string; sub: EventChannelSubscriber }[] = [];
const unsubscribe = vi.fn();

vi.mock("@/lib/event-channel", () => ({
  subscribeToEventChannel: (eventId: string, sub: EventChannelSubscriber) => {
    subscribers.push({ eventId, sub });
    sub.health("connecting");
    return () => unsubscribe(eventId);
  },
}));

const EVENT = { id: "00000000-0000-4000-8000-0000000000ff", name: "Draft Combine" };
const BUNDLE = makeBundle();

function setHealth(health: ChannelHealth) {
  act(() => {
    for (const s of subscribers) s.sub.health(health);
  });
}

beforeEach(() => {
  subscribers.length = 0;
  unsubscribe.mockReset();
  getActiveEvent.mockReset().mockResolvedValue(EVENT);
  getEventBundle.mockReset().mockResolvedValue(BUNDLE);
});

describe("useEventBundle", () => {
  async function mount() {
    const { useEventBundle } = await import("./use-event-bundle");
    const { wrapper, client } = createQueryWrapper();
    const view = renderHook(() => useEventBundle(), { wrapper });
    return { ...view, client };
  }

  async function loaded() {
    const view = await mount();
    await waitFor(() => expect(view.result.current.bundle).toEqual(BUNDLE));
    return view;
  }

  /** Fire one channel signal, and let the invalidations it queues settle. */
  async function fireSignal(signal: "change" | "eventRow" | "participantRow") {
    await act(async () => {
      for (const s of subscribers) {
        if (signal === "change") s.sub.change();
        else if (signal === "eventRow") s.sub.eventRow?.();
        else s.sub.participantRow?.();
      }
      await Promise.resolve();
    });
  }

  it("loads the active event and its bundle, with no failed tables", async () => {
    const { result } = await loaded();
    expect(result.current.event).toEqual(EVENT);
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.failedTables).toEqual([]);
    expect(getEventBundle).toHaveBeenCalledWith({ data: { eventId: EVENT.id } });
  });

  it("surfaces a fetch failure instead of reporting an empty combine", async () => {
    // Every consumer used to see `bundle === undefined` for both, and rendered
    // its "nothing here yet" copy over a fetch that had actually failed.
    getEventBundle.mockRejectedValue(new Error("offline"));
    const { result } = await mount();
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    expect((result.current.error as Error).message).toBe("offline");
    expect(result.current.bundle).toBeUndefined();
  });

  it("reports the tables the bundle could not read", async () => {
    getEventBundle.mockResolvedValue(makeBundle({ failed: ["event_participants"] }));
    const { result } = await mount();
    await waitFor(() => expect(result.current.failedTables).toEqual(["event_participants"]));
  });

  it("subscribes once the event id is known, without treating connecting as degraded", async () => {
    // Otherwise every page load flashes an offline banner before the socket
    // has had a chance to answer.
    const { result } = await mount();
    await waitFor(() => expect(subscribers).toHaveLength(1));
    expect(subscribers[0].eventId).toBe(EVENT.id);
    expect(result.current.realtimeDegraded).toBe(false);
  });

  it("flags a dead socket and clears the flag when it recovers", async () => {
    const { result } = await mount();
    await waitFor(() => expect(subscribers).toHaveLength(1));
    setHealth("degraded");
    expect(result.current.realtimeDegraded).toBe(true);
    setHealth("live");
    expect(result.current.realtimeDegraded).toBe(false);
  });

  it("refetches the bundle when the channel reports a change, poll included", async () => {
    // The url guards below must not cost the backstop the one thing it is for.
    await loaded();
    const before = getEventBundle.mock.calls.length;
    await fireSignal("change");
    await waitFor(() => expect(getEventBundle.mock.calls.length).toBeGreaterThan(before));
  });

  // [card back, card urls, player photos] invalidated after the signal.
  // prettier-ignore
  it.each([
    // The universal back lives on the events row, so the upload that replaces it
    // rides this channel like the dust switch does. It was the one change the
    // handler dropped — and the costly one: the upload hard-deletes the objects
    // the old signed URLs point at, and neither query refetches on focus.
    ["eventRow", "refreshes the card back other phones are still showing", [true, true, false]],
    // A photo or card upload, and the variant backfill, hard-delete the objects
    // the old signed URLs point at, and those rows live on the roster — so the
    // board and /tv showed broken images for up to three hours. The universal
    // back is not on the roster.
    ["participantRow", "refreshes the player photos and cards other phones are still showing", [false, true, true]],
    // `change` is not a change. Every table on the channel fans out to it, and
    // so does the 15s poll, on a timer, whether or not anything happened — so
    // invalidating the card urls there walked the whole roster and re-signed
    // every participant's images four times a minute, on every phone, and made
    // a nonsense of the three-hour refresh the query is tuned for.
    ["change", "does not re-sign any card url or photo on the backstop poll", [false, false, false]],
  ] as const)("on %s, %s", async (signal, _, invalidated) => {
    const { client } = await loaded();
    const keys = [["event-card-back", EVENT.id], ["card-urls", EVENT.id], ["photo-urls", EVENT.id]];
    for (const key of keys) client.setQueryData(key, { old: "signed-url" });

    await fireSignal(signal);

    expect(keys.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual(invalidated);
  });

  it("leaves another event's card back alone", async () => {
    // The keys carry an event id for a reason: a league rolling over to next
    // year's combine must not have this year's channel wiping its urls.
    const { client } = await loaded();
    client.setQueryData(["event-card-back", "other-event"], { url: "old-back" });

    await fireSignal("eventRow");

    expect(client.getQueryState(["event-card-back", "other-event"])?.isInvalidated).toBe(false);
  });

  it("refetches both queries on demand", async () => {
    const { result } = await loaded();
    const events = getActiveEvent.mock.calls.length;
    const bundles = getEventBundle.mock.calls.length;
    await act(async () => {
      await result.current.refetch();
    });
    expect(getActiveEvent.mock.calls.length).toBeGreaterThan(events);
    expect(getEventBundle.mock.calls.length).toBeGreaterThan(bundles);
  });

  it("leaves the channel when the last consumer unmounts", async () => {
    const { unmount } = await mount();
    await waitFor(() => expect(subscribers).toHaveLength(1));
    unmount();
    expect(unsubscribe).toHaveBeenCalledWith(EVENT.id);
  });

  it("does not fetch a bundle before there is an event, nor on Try again out of season", async () => {
    // `refetch()` ignores `enabled`, so the retry ran the queryFn with a null
    // event id, the validator rejected it, and every screen swapped its honest
    // message for the raw Zod issue array — which the next tap reproduced.
    getActiveEvent.mockResolvedValue(null);
    const { result } = await mount();
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(getEventBundle).not.toHaveBeenCalled();
    expect(subscribers).toHaveLength(0);
    const events = getActiveEvent.mock.calls.length;

    await act(async () => {
      await result.current.refetch();
    });

    expect(getActiveEvent.mock.calls.length).toBeGreaterThan(events);
    expect(getEventBundle).not.toHaveBeenCalled();
    expect(result.current.error).toBeNull();
  });
});
