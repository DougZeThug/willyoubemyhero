// The nudge topic's shared channel.
//
// What this has to get right is narrower than event-channel.ts but sharper: the
// topic must reach supabase VERBATIM, and an unsubscribe followed immediately by a
// resubscribe — which is what React StrictMode does on every mount — must not tear
// the channel down. Getting either wrong fails silently, with delivery simply
// never happening and nothing anywhere raising.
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
      // The spy's own return value has to survive, so a test can hold a removal
      // open and exercise the window a rejoin races against. `?? resolved` is the
      // default: removeChannel always hands back a promise in real supabase-js.
      removeChannel: (ch: unknown) => removeChannel(ch) ?? Promise.resolve("ok"),
    },
  };
});

const TOPIC = "nudge:v1:AbC-123_xyzQWer";
const OTHER = "nudge:v1:ZZZZ999_zzzzZZZZ";

let subscribeToNudges: typeof import("./nudge-channel").subscribeToNudges;
let GRACE: number;

/**
 * A channel is opened behind a promise — it may have to wait for a previous one
 * on the same topic to finish leaving — so every assertion about one has to let
 * the microtask queue drain first.
 */
const settle = () => vi.advanceTimersByTimeAsync(0);
const pastGrace = () => vi.advanceTimersByTimeAsync(GRACE);

const fire = () => {
  for (const b of bindings) b.cb();
};

// Not `cb`: supabase hands `subscribe` a status callback, not a node-style
// error-first one, so the status lands in the argument the error-first
// convention reserves for an Error — which is what a literal there looks like
// to a linter when the callee is named `cb`.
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
    // THE test in this file. Every other channel in the app appends a sequence
    // number or a random suffix to dodge collisions; doing that here would join a
    // topic the server never publishes to, and nothing would ever error.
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
    // The StrictMode case, and the reason this module exists at all. A synchronous
    // teardown would hand the remount a channel that is still leaving, whose
    // subscribe() is a silent no-op — leaving the app with no subscription and no
    // error to show for it.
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
    // A trade that settled between getMyTradeOffers reading the database and this
    // channel joining was broadcast to nobody. Without this the badge stays stale
    // until the next window focus, which on a desktop left open is a long time.
    // A rejoin is the same: everything that happened while it was away was
    // delivered to nobody, so a resumed stream is not enough on its own — the
    // same reason event-channel.ts fans out on its degraded-to-live recovery.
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
    // The window the grace timer does NOT cover. removeChannel resolves only once
    // the unsubscribe lands, and until then supabase-js still holds the topic:
    // opening now would be handed the dying channel, its subscribe() would no-op
    // because it is not closed, and the pending removal would tear it down under
    // the new entry — no nudges, and nothing raised anywhere.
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
