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
  for (const binding of bindings.filter((each) => each.cfg.table === table)) binding.cb();
}

let channel: Awaited<ReturnType<typeof freshModule>>;

/** Every signal mocked, for the tests about which of them a write reaches. */
const listener = () => ({
  change: vi.fn(),
  eventRow: vi.fn(),
  participantRow: vi.fn(),
  health: vi.fn(),
});
/** Only what the type requires: most subscribers want nothing narrower. */
const bare = () => ({ change: vi.fn(), health: vi.fn() });

/** Joins the channel and hands back the subscriber, plus the way to leave. */
function join<T extends ReturnType<typeof bare>>(sub: T, eventId = EVENT_ID) {
  return { ...sub, leave: channel.subscribeToEventChannel(eventId, sub) };
}
const socket = (status: string) => statusCallbacks[0](status);

beforeEach(async () => {
  vi.useFakeTimers();
  channel = await freshModule();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("subscribeToEventChannel", () => {
  it("opens one channel however many subscribers join, and fans a change out to each", () => {
    const subs = [join(bare()), join(bare()), join(bare())];
    expect(channelNames).toHaveLength(1);
    expect(channelNames[0]).toMatch(/^event:event-1:/);
    fire("runs");
    for (const sub of subs) expect(sub.change).toHaveBeenCalledTimes(1);
  });

  // `change` is the noisy signal: every table fans out to it, and so does the
  // poll, on a timer. `eventRow` is the narrow one, for work too expensive to
  // do four times a minute — see the card back's signed URLs in useEventBundle.
  it("tells a write to the events row apart from the rest of the noise", () => {
    const sub = join(listener());

    fire("runs");
    fire("card_comments");
    expect(sub.change).toHaveBeenCalledTimes(2);
    expect(sub.eventRow).not.toHaveBeenCalled();

    fire("events");
    expect(sub.eventRow).toHaveBeenCalledTimes(1);
    // And still a change like any other, so the bundle refetches too — which is
    // how a dust flip reaches other phones.
    expect(sub.change).toHaveBeenCalledTimes(3);
  });

  it("calls neither narrow signal on the backstop poll", () => {
    // The poll would re-sign every image on every phone four times a minute.
    const sub = join(listener());
    vi.advanceTimersByTime(channel.HEALTHY_POLL_MS * 3);
    expect(sub.change).toHaveBeenCalled();
    expect(sub.eventRow).not.toHaveBeenCalled();
    expect(sub.participantRow).not.toHaveBeenCalled();
  });

  it("shrugs at a subscriber that wants neither narrow signal", () => {
    // Optional on the type, and most subscribers have no use for them.
    const sub = join(bare());
    expect(() => fire("events")).not.toThrow();
    fire("event_participants");
    expect(() => vi.advanceTimersByTime(channel.PARTICIPANT_ROW_COALESCE_MS)).not.toThrow();
    expect(sub.change).toHaveBeenCalledTimes(2);
  });

  // `participantRow` is the roster's narrow signal: photo and card uploads
  // hard-delete the objects other phones' signed URLs still point at.
  it("tells a roster write apart, and gathers a burst of them into one", () => {
    const { PARTICIPANT_ROW_COALESCE_MS } = channel;
    const sub = join(listener());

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

  it("drops a gathered roster signal once the channel is gone", () => {
    const sub = join(listener());
    fire("event_participants");
    sub.leave();
    vi.advanceTimersByTime(channel.TEARDOWN_GRACE_MS + channel.PARTICIPANT_ROW_COALESCE_MS);
    expect(sub.participantRow).not.toHaveBeenCalled();
  });

  it("opens a separate channel per event", () => {
    join(bare());
    join(bare(), "event-2");
    expect(channelNames).toHaveLength(2);
  });

  it("watches the tables a run touches, scoped to the event", () => {
    const sub = join(bare());
    const filterOf = (table: string) =>
      (bindings.find((binding) => binding.cfg.table === table)?.cfg as { filter?: string }).filter;
    expect(bindings.map((binding) => binding.cfg.table)).toEqual([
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
    expect(filterOf("runs")).toBe(`event_id=eq.${EVENT_ID}`);
    // On its primary key, so other events stay quiet.
    expect(filterOf("events")).toBe(`id=eq.${EVENT_ID}`);
    // The run console on the timer's phone filters on active and split_enabled, so a
    // station switched off or removed elsewhere has to reach it without the poll. A
    // DELETE carries only the primary key, so an event_id filter would drop it.
    expect(filterOf("stations")).toBeUndefined();
    fire("stations");
    expect(sub.change).toHaveBeenCalledTimes(1);
  });

  it("stops calling a subscriber that has unsubscribed", () => {
    const stays = join(bare());
    const gone = join(bare());
    gone.leave();
    fire("splits");
    expect(stays.change).toHaveBeenCalledTimes(1);
    expect(gone.change).not.toHaveBeenCalled();
  });

  it("reports connecting until the socket answers, and never re-announces a status", () => {
    const sub = join(bare());
    expect(sub.health).toHaveBeenCalledWith("connecting");
    socket("SUBSCRIBED");
    socket("SUBSCRIBED");
    expect(sub.health.mock.calls.map((call) => call[0])).toEqual(["connecting", "live"]);
  });

  it.each(["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"])("reports live, then degraded on %s", (bad) => {
    const sub = join(bare());
    socket("SUBSCRIBED");
    expect(sub.health).toHaveBeenLastCalledWith("live");
    socket(bad);
    expect(sub.health).toHaveBeenLastCalledWith("degraded");
  });

  it("refetches on recovery, because it missed everything while it was down", () => {
    // With eventRow mocked, because this test could not see the half it was
    // missing without it: recovery replayed `change` and not the events-row
    // signal, so a card-back upload that landed during the outage stayed
    // un-refetched. "Everything" in the name of this test has to mean both.
    const sub = join(listener());
    socket("SUBSCRIBED");
    expect(sub.change).not.toHaveBeenCalled();
    expect(sub.eventRow).not.toHaveBeenCalled();
    expect(sub.participantRow).not.toHaveBeenCalled();
    socket("CHANNEL_ERROR");
    socket("SUBSCRIBED");
    expect(sub.change).toHaveBeenCalledTimes(1);
    expect(sub.eventRow).toHaveBeenCalledTimes(1);
    // A photo replaced during the outage deleted files too.
    expect(sub.participantRow).toHaveBeenCalledTimes(1);
  });

  it("recovers a subscriber that never asked for the events-row signal", () => {
    // eventRow is optional, and recovery now fires it. A subscriber without one
    // must not take the channel down with it — useEventSocial has two of these.
    const sub = join(bare());
    socket("SUBSCRIBED");
    socket("CHANNEL_ERROR");
    expect(() => socket("SUBSCRIBED")).not.toThrow();
    expect(sub.change).toHaveBeenCalledTimes(1);
  });

  it("hands a late joiner the health it already knows", () => {
    join(bare());
    socket("CHANNEL_ERROR");
    expect(join(bare()).health).toHaveBeenCalledWith("degraded");
  });

  it("polls slowly while the socket is healthy, and hard once it is not", () => {
    // One timer for the event, not one per mounted hook: refetchInterval lives
    // on the observer, so /admin's eight subscribers would each have polled.
    const { HEALTHY_POLL_MS, DEGRADED_POLL_MS } = channel;
    const first = join(bare());
    const second = join(bare());
    socket("SUBSCRIBED");

    vi.advanceTimersByTime(DEGRADED_POLL_MS);
    expect(first.change).not.toHaveBeenCalled();
    vi.advanceTimersByTime(HEALTHY_POLL_MS);
    expect(first.change).toHaveBeenCalledTimes(1);
    expect(second.change).toHaveBeenCalledTimes(1);

    socket("CHANNEL_ERROR");
    // Losing the socket fires its own catch-up refetch; the poll is what comes
    // after it.
    first.change.mockClear();
    vi.advanceTimersByTime(DEGRADED_POLL_MS);
    expect(first.change).toHaveBeenCalledTimes(1);
  });

  it("does not poll a tab nobody is looking at", () => {
    // refetchOnWindowFocus catches the tab up when it comes back, so polling a
    // phone in a pocket only costs battery.
    const { HEALTHY_POLL_MS } = channel;
    const sub = join(bare());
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

  it("stops polling once the channel is gone", () => {
    const sub = join(bare());
    sub.leave();
    vi.advanceTimersByTime(channel.TEARDOWN_GRACE_MS);
    sub.change.mockClear();
    vi.advanceTimersByTime(channel.HEALTHY_POLL_MS * 3);
    expect(sub.change).not.toHaveBeenCalled();
  });

  it("holds the channel open across a route change", () => {
    // The old page unmounts before the new one mounts, so the count dips to
    // zero for a tick. Closing there costs a reconnect and a blind window.
    const { TEARDOWN_GRACE_MS } = channel;
    join(bare()).leave();
    expect(removeChannel).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TEARDOWN_GRACE_MS - 1);
    join(bare());
    vi.advanceTimersByTime(TEARDOWN_GRACE_MS);
    expect(removeChannel).not.toHaveBeenCalled();
    expect(channelNames).toHaveLength(1);
  });

  it("closes the channel once nobody comes back for it, and opens a fresh one after", () => {
    join(bare()).leave();
    vi.advanceTimersByTime(channel.TEARDOWN_GRACE_MS);
    expect(removeChannel).toHaveBeenCalledTimes(1);
    join(bare());
    expect(channelNames).toHaveLength(2);
    // Distinct topics, so a channel opened while its predecessor is still
    // closing cannot collide with it.
    expect(channelNames[0]).not.toBe(channelNames[1]);
  });

  it("survives a subscriber that unsubscribes from its own callback", () => {
    const selfCancelling = { change: vi.fn(), health: vi.fn() };
    const leave = channel.subscribeToEventChannel(EVENT_ID, selfCancelling);
    selfCancelling.change.mockImplementation(() => leave());
    const other = join(bare());
    expect(() => fire("runs")).not.toThrow();
    expect(other.change).toHaveBeenCalledTimes(1);
  });
});
