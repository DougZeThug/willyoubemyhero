// The nudge topic's shared channel: the topic must reach supabase verbatim, and StrictMode's
// unsubscribe-resubscribe must not tear the channel down. Both fail silently.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Binding = { cfg: { event?: string }; cb: () => void };

const bindings: Binding[] = [];
const statusCallbacks: ((status: string) => void)[] = [];
const channelNames: string[] = [];
const removeChannel = vi.fn();

vi.mock("@/integrations/supabase/client", () => {
  const makeChannel = () => {
    const channel: Record<string, unknown> = {
      on: (_type: string, cfg: { event?: string }, cb: () => void) => {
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
      // The spy's return survives so a test can hold a removal open; real removeChannel returns a
      // promise.
      removeChannel: (ch: unknown) => removeChannel(ch) ?? Promise.resolve("ok"),
    },
  };
});

const TOPIC = "nudge:v1:AbC-123_xyzQWer";
const OTHER = "nudge:v1:ZZZZ999_zzzzZZZZ";

let subscribeToNudges: typeof import("./nudge-channel").subscribeToNudges;
let GRACE: number;

/** Channels open behind a promise (a previous one may be leaving), so let microtasks drain first.
 */
const settle = () => vi.advanceTimersByTimeAsync(0);
const pastGrace = () => vi.advanceTimersByTimeAsync(GRACE);

const fire = () => {
  for (const b of bindings) b.cb();
};

// Not `cb`: subscribe takes a status callback, which a linter would misread as error-first.
const join = () => {
  for (const onStatus of statusCallbacks) onStatus("SUBSCRIBED");
};

// Holds the next removal open until `release` is called.
function holdRemoval() {
  let release: () => void = () => undefined;
  removeChannel.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  return () => release();
}

// Joins once, leaves at once, and lets the grace run out.
async function abandon() {
  subscribeToNudges(TOPIC, vi.fn())();
  await settle();
  await pastGrace();
}

/** The module keeps its registry at module scope, so each test needs its own. */
beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  bindings.length = 0;
  statusCallbacks.length = 0;
  channelNames.length = 0;
  removeChannel.mockReset();
  ({ subscribeToNudges, NUDGE_TEARDOWN_GRACE_MS: GRACE } = await import("./nudge-channel"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("subscribeToNudges", () => {
  it("joins the topic exactly as given, under the event the server sends", async () => {
    // The test here: other channels add a suffix, which would join a topic nobody publishes to.
    const { TRADE_NUDGE_EVENT } = await import("./trades");
    subscribeToNudges(TOPIC, vi.fn());
    await settle();
    expect(channelNames).toEqual([TOPIC]);
    expect(bindings).toHaveLength(1);
    expect(bindings[0].cfg).toEqual({ event: TRADE_NUDGE_EVENT });
  });

  it("opens one channel however many join, tells every subscriber, and stops telling one that left", async () => {
    const [stays, goes] = [vi.fn(), vi.fn()];
    subscribeToNudges(TOPIC, stays);
    const leave = subscribeToNudges(TOPIC, goes);
    await settle();
    expect(channelNames).toHaveLength(1);
    fire();
    leave();
    fire();
    expect(stays).toHaveBeenCalledTimes(2);
    expect(goes).toHaveBeenCalledTimes(1);
  });

  it("survives a subscriber that unsubscribes from its own callback", async () => {
    const other = vi.fn();
    const selfCancelling = vi.fn();
    const leave = subscribeToNudges(TOPIC, selfCancelling);
    selfCancelling.mockImplementation(() => leave());
    subscribeToNudges(TOPIC, other);
    await settle();
    expect(() => fire()).not.toThrow();
    expect(other).toHaveBeenCalledTimes(1);
  });

  it("holds the channel open through a remount", async () => {
    // The StrictMode case: a sync teardown hands the remount a leaving channel whose subscribe
    // no-ops.
    const leave = subscribeToNudges(TOPIC, vi.fn());
    await settle();
    leave();
    vi.advanceTimersByTime(GRACE - 1);
    expect(removeChannel).not.toHaveBeenCalled();

    const notify = vi.fn();
    subscribeToNudges(TOPIC, notify);
    await vi.advanceTimersByTimeAsync(GRACE * 2);
    // Same channel, never removed, and still delivering.
    expect(channelNames).toHaveLength(1);
    expect(removeChannel).not.toHaveBeenCalled();
    fire();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("closes the channel once nobody comes back, and reopens rather than reusing a dead entry", async () => {
    await abandon();
    expect(removeChannel).toHaveBeenCalledTimes(1);
    subscribeToNudges(TOPIC, vi.fn());
    await settle();
    expect(channelNames).toEqual([TOPIC, TOPIC]);
  });

  it("refetches on join, closing the gap the response could not cover, and again on each rejoin", async () => {
    // A trade settling between the read and the join, or during a rejoin, went to nobody; notify on
    // join, as event-channel.ts does on recovery.
    const notify = vi.fn();
    subscribeToNudges(TOPIC, notify);
    await settle();
    expect(notify).not.toHaveBeenCalled();
    join();
    expect(notify).toHaveBeenCalledTimes(1);
    join();
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("waits for the old channel to leave before opening a new one", async () => {
    // Until removeChannel resolves, supabase-js still holds the topic; opening then gets the dying
    // channel.
    const release = holdRemoval();
    await abandon();
    expect(removeChannel).toHaveBeenCalledTimes(1);

    // Rejoin while the removal is still in flight.
    const notify = vi.fn();
    subscribeToNudges(TOPIC, notify);
    await settle();
    expect(channelNames).toHaveLength(1);

    release();
    await settle();
    // Only now is a second, live channel built.
    expect(channelNames).toEqual([TOPIC, TOPIC]);
    join();
    expect(notify).toHaveBeenCalled();
  });

  it("builds nothing for a topic abandoned before its turn came round", async () => {
    const release = holdRemoval();
    await abandon();

    // Joins and leaves again entirely inside the removal window.
    subscribeToNudges(TOPIC, vi.fn())();
    await pastGrace();
    release();
    await settle();
    // The second entry never opened a channel, so there is none to leak.
    expect(channelNames).toHaveLength(1);
    expect(removeChannel).toHaveBeenCalledTimes(1);
  });

  it("keeps two topics apart", async () => {
    // Claiming a different player on the same phone swaps the topic.
    subscribeToNudges(TOPIC, vi.fn());
    subscribeToNudges(OTHER, vi.fn());
    await settle();
    expect(channelNames).toEqual([TOPIC, OTHER]);
  });
});
