// The shared realtime channel. What it has to get right: one socket per event
// however many components ask for it, a signal when that socket dies, and a
// refetch when it comes back — because everything that changed while it was
// down was never delivered.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Binding = { cfg: { table?: string }; cb: () => void };

const bindings: Binding[] = [];
const statusCallbacks: ((status: string) => void)[] = [];
const channelNames: string[] = [];
const removeChannel = vi.fn();

vi.mock("@/integrations/supabase/client", () => {
  const makeChannel = () => {
    const channel: Record<string, unknown> = {
      on: (_type: string, cfg: { table?: string }, cb: () => void) => {
        bindings.push({ cfg, cb });
        return channel;
      },
      subscribe: (cb: (status: string) => void) => {
        statusCallbacks.push(cb);
        return channel;
      },
    };
    return channel;
  };
  return {
    supabase: {
      channel: (name: string) => {
        channelNames.push(name);
        return makeChannel();
      },
      removeChannel: (ch: unknown) => removeChannel(ch),
    },
  };
});

const EVENT_ID = "event-1";

/** The module keeps its registry at module scope, so each test needs its own. */
async function freshModule() {
  vi.resetModules();
  bindings.length = 0;
  statusCallbacks.length = 0;
  channelNames.length = 0;
  removeChannel.mockReset();
  return import("./event-channel");
}

function fire(table: string) {
  for (const b of bindings.filter((x) => x.cfg.table === table)) b.cb();
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("subscribeToEventChannel", () => {
  it("opens one channel however many subscribers join", async () => {
    const { subscribeToEventChannel } = await freshModule();
    const a = { change: vi.fn(), health: vi.fn() };
    const b = { change: vi.fn(), health: vi.fn() };
    const c = { change: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, a);
    subscribeToEventChannel(EVENT_ID, b);
    subscribeToEventChannel(EVENT_ID, c);
    expect(channelNames).toHaveLength(1);
    expect(channelNames[0]).toMatch(/^event:event-1:/);
  });

  // `change` is the noisy signal: every table fans out to it, and so does the
  // poll, on a timer. `eventRow` is the narrow one, for work too expensive to
  // do four times a minute — see the card back's signed URLs in useEventBundle.
  it("tells a write to the events row apart from the rest of the noise", async () => {
    const { subscribeToEventChannel } = await freshModule();
    const sub = { change: vi.fn(), eventRow: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, sub);

    fire("runs");
    fire("card_comments");
    expect(sub.change).toHaveBeenCalledTimes(2);
    expect(sub.eventRow).not.toHaveBeenCalled();

    fire("events");
    expect(sub.eventRow).toHaveBeenCalledTimes(1);
    // And still a change like any other, so the bundle refetches too.
    expect(sub.change).toHaveBeenCalledTimes(3);
  });

  it("does not call eventRow on the backstop poll", async () => {
    const { subscribeToEventChannel, HEALTHY_POLL_MS } = await freshModule();
    const sub = { change: vi.fn(), eventRow: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, sub);

    vi.advanceTimersByTime(HEALTHY_POLL_MS * 3);

    expect(sub.change).toHaveBeenCalled();
    expect(sub.eventRow).not.toHaveBeenCalled();
  });

  it("shrugs at a subscriber that does not want eventRow", async () => {
    // Optional on the type, and most subscribers have no use for it.
    const { subscribeToEventChannel } = await freshModule();
    const sub = { change: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, sub);

    expect(() => fire("events")).not.toThrow();
    expect(sub.change).toHaveBeenCalledTimes(1);
  });

  // `participantRow` is the roster's narrow signal: photo and card uploads
  // hard-delete the objects other phones' signed URLs still point at.
  it("tells a roster write apart, and gathers a burst of them into one", async () => {
    const { subscribeToEventChannel, PARTICIPANT_ROW_COALESCE_MS } = await freshModule();
    const sub = { change: vi.fn(), participantRow: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, sub);

    fire("runs");
    fire("events");
    vi.advanceTimersByTime(PARTICIPANT_ROW_COALESCE_MS);
    expect(sub.participantRow).not.toHaveBeenCalled();

    // A finish rewrites several rows at once, a row at a time over the socket.
    for (let i = 0; i < 5; i++) fire("event_participants");
    // Every one of them is still a change, so the bundle keeps up as before.
    expect(sub.change).toHaveBeenCalledTimes(7);
    expect(sub.participantRow).not.toHaveBeenCalled();
    vi.advanceTimersByTime(PARTICIPANT_ROW_COALESCE_MS);
    expect(sub.participantRow).toHaveBeenCalledTimes(1);

    // And the next write after the burst gets its own.
    fire("event_participants");
    vi.advanceTimersByTime(PARTICIPANT_ROW_COALESCE_MS);
    expect(sub.participantRow).toHaveBeenCalledTimes(2);
  });

  it("does not call participantRow on the backstop poll", async () => {
    // The poll would re-sign every image on every phone four times a minute.
    const { subscribeToEventChannel, HEALTHY_POLL_MS } = await freshModule();
    const sub = { change: vi.fn(), participantRow: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, sub);

    vi.advanceTimersByTime(HEALTHY_POLL_MS * 3);

    expect(sub.change).toHaveBeenCalled();
    expect(sub.participantRow).not.toHaveBeenCalled();
  });

  it("shrugs at a subscriber that does not want participantRow", async () => {
    const { subscribeToEventChannel, PARTICIPANT_ROW_COALESCE_MS } = await freshModule();
    const sub = { change: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, sub);

    fire("event_participants");
    expect(() => vi.advanceTimersByTime(PARTICIPANT_ROW_COALESCE_MS)).not.toThrow();
    expect(sub.change).toHaveBeenCalledTimes(1);
  });

  it("drops a gathered roster signal once the channel is gone", async () => {
    const { subscribeToEventChannel, PARTICIPANT_ROW_COALESCE_MS, TEARDOWN_GRACE_MS } =
      await freshModule();
    const sub = { change: vi.fn(), participantRow: vi.fn(), health: vi.fn() };
    const leave = subscribeToEventChannel(EVENT_ID, sub);

    fire("event_participants");
    leave();
    vi.advanceTimersByTime(TEARDOWN_GRACE_MS + PARTICIPANT_ROW_COALESCE_MS);

    expect(sub.participantRow).not.toHaveBeenCalled();
  });

  it("opens a separate channel per event", async () => {
    const { subscribeToEventChannel } = await freshModule();
    subscribeToEventChannel(EVENT_ID, { change: vi.fn(), health: vi.fn() });
    subscribeToEventChannel("event-2", { change: vi.fn(), health: vi.fn() });
    expect(channelNames).toHaveLength(2);
  });

  it("watches the tables a run touches, scoped to the event", async () => {
    const { subscribeToEventChannel } = await freshModule();
    subscribeToEventChannel(EVENT_ID, { change: vi.fn(), health: vi.fn() });
    const tables = bindings.map((b) => b.cfg.table);
    expect(tables).toEqual([
      "runs",
      "event_participants",
      "draft_selections",
      "stations",
      "splits",
      "penalties",
      "card_reactions",
      "card_comments",
      "events",
      "awards",
    ]);
    const runs = bindings[0]!.cfg as { filter?: string };
    expect(runs.filter).toBe(`event_id=eq.${EVENT_ID}`);
  });

  it("fans a station edit out, and leaves the binding unfiltered so a delete is heard", async () => {
    // The run console on the timer's phone filters on active and split_enabled, so a
    // station switched off or removed elsewhere has to reach it without the poll. A
    // DELETE carries only the primary key, so an event_id filter would drop it.
    const { subscribeToEventChannel } = await freshModule();
    const heard = { change: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, heard);
    const binding = bindings.find((b) => b.cfg.table === "stations");
    expect(binding?.cfg).not.toHaveProperty("filter");
    fire("stations");
    expect(heard.change).toHaveBeenCalledTimes(1);
  });

  it("watches the event row on its primary key, so other events stay quiet", async () => {
    const { subscribeToEventChannel } = await freshModule();
    subscribeToEventChannel(EVENT_ID, { change: vi.fn(), health: vi.fn() });
    const events = bindings.find((b) => b.cfg.table === "events")!.cfg as { filter?: string };
    expect(events.filter).toBe(`id=eq.${EVENT_ID}`);
  });

  it("fans an event-row change out, which is how a dust flip reaches other phones", async () => {
    const { subscribeToEventChannel } = await freshModule();
    const a = { change: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, a);
    fire("events");
    expect(a.change).toHaveBeenCalledTimes(1);
  });

  it("fans a change out to every subscriber", async () => {
    const { subscribeToEventChannel } = await freshModule();
    const a = { change: vi.fn(), health: vi.fn() };
    const b = { change: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, a);
    subscribeToEventChannel(EVENT_ID, b);
    fire("runs");
    expect(a.change).toHaveBeenCalledTimes(1);
    expect(b.change).toHaveBeenCalledTimes(1);
  });

  it("stops calling a subscriber that has unsubscribed", async () => {
    const { subscribeToEventChannel } = await freshModule();
    const a = { change: vi.fn(), health: vi.fn() };
    const b = { change: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, a);
    const off = subscribeToEventChannel(EVENT_ID, b);
    off();
    fire("splits");
    expect(a.change).toHaveBeenCalledTimes(1);
    expect(b.change).not.toHaveBeenCalled();
  });

  it("reports connecting until the socket answers", async () => {
    const { subscribeToEventChannel } = await freshModule();
    const sub = { change: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, sub);
    expect(sub.health).toHaveBeenCalledWith("connecting");
  });

  it("reports live once subscribed and degraded on every failure status", async () => {
    for (const bad of ["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"]) {
      const { subscribeToEventChannel } = await freshModule();
      const sub = { change: vi.fn(), health: vi.fn() };
      subscribeToEventChannel(EVENT_ID, sub);
      statusCallbacks[0]!("SUBSCRIBED");
      expect(sub.health).toHaveBeenLastCalledWith("live");
      statusCallbacks[0]!(bad);
      expect(sub.health).toHaveBeenLastCalledWith("degraded");
    }
  });

  it("refetches on recovery, because it missed everything while it was down", async () => {
    const { subscribeToEventChannel } = await freshModule();
    // With eventRow mocked, because this test could not see the half it was
    // missing without it: recovery replayed `change` and not the events-row
    // signal, so a card-back upload that landed during the outage stayed
    // un-refetched. "Everything" in the name of this test has to mean both.
    const sub = { change: vi.fn(), eventRow: vi.fn(), participantRow: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, sub);
    statusCallbacks[0]!("SUBSCRIBED");
    expect(sub.change).not.toHaveBeenCalled();
    expect(sub.eventRow).not.toHaveBeenCalled();
    expect(sub.participantRow).not.toHaveBeenCalled();
    statusCallbacks[0]!("CHANNEL_ERROR");
    statusCallbacks[0]!("SUBSCRIBED");
    expect(sub.change).toHaveBeenCalledTimes(1);
    expect(sub.eventRow).toHaveBeenCalledTimes(1);
    // A photo replaced during the outage deleted files too.
    expect(sub.participantRow).toHaveBeenCalledTimes(1);
  });

  it("recovers a subscriber that never asked for the events-row signal", async () => {
    // eventRow is optional, and recovery now fires it. A subscriber without one
    // must not take the channel down with it — useEventSocial has two of these.
    const { subscribeToEventChannel } = await freshModule();
    const sub = { change: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, sub);
    statusCallbacks[0]!("SUBSCRIBED");
    statusCallbacks[0]!("CHANNEL_ERROR");
    expect(() => statusCallbacks[0]!("SUBSCRIBED")).not.toThrow();
    expect(sub.change).toHaveBeenCalledTimes(1);
  });

  it("does not re-announce a status it is already in", async () => {
    const { subscribeToEventChannel } = await freshModule();
    const sub = { change: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, sub);
    statusCallbacks[0]!("SUBSCRIBED");
    statusCallbacks[0]!("SUBSCRIBED");
    expect(sub.health.mock.calls.map((c) => c[0])).toEqual(["connecting", "live"]);
  });

  it("hands a late joiner the health it already knows", async () => {
    const { subscribeToEventChannel } = await freshModule();
    subscribeToEventChannel(EVENT_ID, { change: vi.fn(), health: vi.fn() });
    statusCallbacks[0]!("CHANNEL_ERROR");
    const late = { change: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, late);
    expect(late.health).toHaveBeenCalledWith("degraded");
  });

  it("polls slowly while the socket is healthy, and hard once it is not", async () => {
    // One timer for the event, not one per mounted hook: refetchInterval lives
    // on the observer, so /admin's eight subscribers would each have polled.
    const { subscribeToEventChannel, HEALTHY_POLL_MS, DEGRADED_POLL_MS } = await freshModule();
    const a = { change: vi.fn(), health: vi.fn() };
    const b = { change: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, a);
    subscribeToEventChannel(EVENT_ID, b);
    statusCallbacks[0]!("SUBSCRIBED");

    vi.advanceTimersByTime(DEGRADED_POLL_MS);
    expect(a.change).not.toHaveBeenCalled();
    vi.advanceTimersByTime(HEALTHY_POLL_MS);
    expect(a.change).toHaveBeenCalledTimes(1);
    expect(b.change).toHaveBeenCalledTimes(1);

    statusCallbacks[0]!("CHANNEL_ERROR");
    // Losing the socket fires its own catch-up refetch; the poll is what comes
    // after it.
    a.change.mockClear();
    vi.advanceTimersByTime(DEGRADED_POLL_MS);
    expect(a.change).toHaveBeenCalledTimes(1);
  });

  it("does not poll a tab nobody is looking at", async () => {
    // refetchOnWindowFocus catches the tab up when it comes back, so polling a
    // phone in a pocket only costs battery.
    const { subscribeToEventChannel, HEALTHY_POLL_MS } = await freshModule();
    const sub = { change: vi.fn(), health: vi.fn() };
    subscribeToEventChannel(EVENT_ID, sub);
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden" as DocumentVisibilityState);
    vi.advanceTimersByTime(HEALTHY_POLL_MS * 2);
    expect(sub.change).not.toHaveBeenCalled();
    visibility.mockReturnValue("visible" as DocumentVisibilityState);
    vi.advanceTimersByTime(HEALTHY_POLL_MS);
    expect(sub.change).toHaveBeenCalledTimes(1);
    visibility.mockRestore();
  });

  it("stops polling once the channel is gone", async () => {
    const { subscribeToEventChannel, TEARDOWN_GRACE_MS, HEALTHY_POLL_MS } = await freshModule();
    const sub = { change: vi.fn(), health: vi.fn() };
    const off = subscribeToEventChannel(EVENT_ID, sub);
    off();
    vi.advanceTimersByTime(TEARDOWN_GRACE_MS);
    sub.change.mockClear();
    vi.advanceTimersByTime(HEALTHY_POLL_MS * 3);
    expect(sub.change).not.toHaveBeenCalled();
  });

  it("holds the channel open across a route change", async () => {
    // The old page unmounts before the new one mounts, so the count dips to
    // zero for a tick. Closing there costs a reconnect and a blind window.
    const { subscribeToEventChannel, TEARDOWN_GRACE_MS } = await freshModule();
    const off = subscribeToEventChannel(EVENT_ID, { change: vi.fn(), health: vi.fn() });
    off();
    expect(removeChannel).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TEARDOWN_GRACE_MS - 1);
    subscribeToEventChannel(EVENT_ID, { change: vi.fn(), health: vi.fn() });
    vi.advanceTimersByTime(TEARDOWN_GRACE_MS);
    expect(removeChannel).not.toHaveBeenCalled();
    expect(channelNames).toHaveLength(1);
  });

  it("closes the channel once nobody comes back for it", async () => {
    const { subscribeToEventChannel, TEARDOWN_GRACE_MS } = await freshModule();
    const off = subscribeToEventChannel(EVENT_ID, { change: vi.fn(), health: vi.fn() });
    off();
    vi.advanceTimersByTime(TEARDOWN_GRACE_MS);
    expect(removeChannel).toHaveBeenCalledTimes(1);
  });

  it("opens a fresh channel after the old one has been closed", async () => {
    const { subscribeToEventChannel, TEARDOWN_GRACE_MS } = await freshModule();
    const off = subscribeToEventChannel(EVENT_ID, { change: vi.fn(), health: vi.fn() });
    off();
    vi.advanceTimersByTime(TEARDOWN_GRACE_MS);
    subscribeToEventChannel(EVENT_ID, { change: vi.fn(), health: vi.fn() });
    expect(channelNames).toHaveLength(2);
    // Distinct topics, so a channel opened while its predecessor is still
    // closing cannot collide with it.
    expect(channelNames[0]).not.toBe(channelNames[1]);
  });

  it("survives a subscriber that unsubscribes from its own callback", async () => {
    const { subscribeToEventChannel } = await freshModule();
    const other = { change: vi.fn(), health: vi.fn() };
    const selfCancelling = {
      change: vi.fn(() => off()),
      health: vi.fn(),
    };
    const off = subscribeToEventChannel(EVENT_ID, selfCancelling);
    subscribeToEventChannel(EVENT_ID, other);
    expect(() => fire("runs")).not.toThrow();
    expect(other.change).toHaveBeenCalledTimes(1);
  });
});
