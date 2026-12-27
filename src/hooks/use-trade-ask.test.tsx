// The Trading Post, for somebody who asked for a card before they had a name.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tradeAsk } from "@/lib/trade-ask";
import { useTradeAsk } from "./use-trade-ask";

const now = vi.hoisted(() => ({
  me: null as { participantId: string } | null,
  account: { user: null as object | null, loading: false },
  location: { pathname: "/players/trade", state: {} as { ask?: string } },
  mine: { ready: true, statsKnown: true, collection: {} as Record<string, { count: number }> },
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/member-token", () => ({ useMemberSession: () => now.me }));
vi.mock("@/hooks/use-account", () => ({ useAuthUser: () => now.account }));
vi.mock("@/hooks/use-my-collection", () => ({ useMyCollection: () => now.mine }));
vi.mock("@tanstack/react-router", () => ({
  useRouterState: ({ select }: { select: (s: object) => unknown }) =>
    select({ location: now.location }),
}));

const BUNDLE = {
  participants: [
    { id: "ep-aj", participant: { name: "AJ Dewalt" } },
    { id: "ep-bo", participant: { name: "Bo" } },
  ],
} as unknown as Parameters<typeof useTradeAsk>[1];
const WANT = { side: "want", kind: "roster", eventParticipantId: "ep-aj" };
const onArrive = vi.fn();
const visit = (bundle = BUNDLE, open = false) =>
  renderHook(({ b }) => useTradeAsk("e1", b, onArrive, open), { initialProps: { b: bundle } });
/** Which tab is in front, and the news of it changing. */
const look = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => state === "hidden",
  });
  document.dispatchEvent(new Event("visibilitychange"));
};
const ask = (over = {}) =>
  tradeAsk.set({
    eventId: "e1",
    eventParticipantId: "ep-aj",
    name: "AJ Dewalt",
    at: Date.now(),
    ...over,
  });

beforeEach(() => {
  vi.clearAllMocks();
  now.me = null;
  now.account = { user: null, loading: false };
  now.location = { pathname: "/players/trade", state: {} };
  now.mine = { ready: true, statsKnown: true, collection: {} };
  tradeAsk.set(null);
  look("visible");
});
afterEach(() => vi.useRealTimers());

describe("with no name yet", () => {
  it("says whose card it is on the visit that asked for it", () => {
    ask();
    now.location.state = { ask: "ep-aj" };
    expect(visit().result.current).toBe("AJ Dewalt");
    expect(onArrive).not.toHaveBeenCalled();
  });

  it("has nobody to name on an ordinary visit, and forgets whoever was asked for before", () => {
    ask({ at: Date.now() - 60_000 });
    expect(visit().result.current).toBeUndefined();
    expect(tradeAsk.load()).toBeNull();
  });

  it("leaves alone what another tab asks for while this one stands open", () => {
    const page = visit();
    act(() => ask({ at: Date.now() + 1 }));
    page.rerender({ b: BUNDLE });
    expect(page.result.current).toBeUndefined();
    expect(tradeAsk.load()).not.toBeNull();
  });

  it("does not take the way to the door for an ordinary visit", () => {
    ask();
    now.location.state = { ask: "ep-aj" };
    const page = visit();
    now.location = { pathname: "/claim", state: {} };
    page.rerender({ b: BUNDLE });
    expect(tradeAsk.load()).not.toBeNull();
  });

  it("waits to hear whether anybody is signed in before it forgets", () => {
    ask();
    now.account = { user: null, loading: true };
    visit();
    expect(tradeAsk.load()).not.toBeNull();
  });

  it("still knows after signing in, which comes back with no note of it", () => {
    ask();
    now.account = { user: { id: "u" }, loading: false };
    expect(visit().result.current).toBe("AJ Dewalt");
  });
});

/** Signed in, and an hour goes by over the form that asks what to call them. */
describe("when the name takes too long", () => {
  const MINUTE = 60_000;
  const wait = () => {
    ask();
    now.account = { user: { id: "u" }, loading: false };
    return visit();
  };
  beforeEach(() => void vi.useFakeTimers());

  it("stops naming the card after the hour, on a page that never went anywhere", () => {
    const page = wait();
    act(() => void vi.advanceTimersByTime(59 * MINUTE));
    expect(page.result.current).toBe("AJ Dewalt");
    act(() => void vi.advanceTimersByTime(2 * MINUTE));
    expect(page.result.current).toBeUndefined();
    expect(tradeAsk.load()).toBeNull();
  });

  it("does not hand an old one over, though the phone slept through the hour", () => {
    const page = wait();
    // Asleep: the clock went on and no timer did.
    vi.setSystemTime(Date.now() + 61 * MINUTE);
    now.me = { participantId: "p-me" };
    act(() => page.rerender({ b: BUNDLE }));
    expect(onArrive).not.toHaveBeenCalled();
    expect(tradeAsk.load()).toBeNull();
  });

  it("still hands over one that is almost an hour old", () => {
    const page = wait();
    act(() => void vi.advanceTimersByTime(59 * MINUTE));
    now.me = { participantId: "p-me" };
    act(() => page.rerender({ b: BUNDLE }));
    expect(onArrive).toHaveBeenCalledExactlyOnceWith(WANT);
  });
});

describe("once they have one", () => {
  beforeEach(() => {
    now.me = { participantId: "p-me" };
  });

  it("hands the card over, once", () => {
    ask();
    const page = visit();
    expect(onArrive).toHaveBeenCalledExactlyOnceWith(WANT);
    expect(tradeAsk.load()).toBeNull();
    page.rerender({ b: BUNDLE });
    page.unmount();
    visit();
    expect(onArrive).toHaveBeenCalledTimes(1);
  });

  it("hands it over on the page they were named on", () => {
    ask();
    now.me = null;
    now.account = { user: { id: "u" }, loading: false };
    const page = visit();
    expect(onArrive).not.toHaveBeenCalled();
    now.me = { participantId: "p-me" };
    act(() => page.rerender({ b: BUNDLE }));
    expect(onArrive).toHaveBeenCalledExactlyOnceWith(WANT);
  });

  it("leaves the card for the tab in front, when an email link signs in both", () => {
    look("hidden");
    ask();
    const page = visit();
    expect(onArrive).not.toHaveBeenCalled();
    expect(tradeAsk.load()).not.toBeNull();
    // Nobody else took it, and they came back to this one.
    act(() => look("visible"));
    page.rerender({ b: BUNDLE });
    expect(onArrive).toHaveBeenCalledExactlyOnceWith(WANT);
  });

  it("does not keep a builder waiting that was opened before their cards were counted", () => {
    ask();
    now.mine.ready = false;
    visit(BUNDLE, true);
    expect(onArrive).toHaveBeenCalledExactlyOnceWith(WANT);
  });

  it("waits for the roster and for their collection", () => {
    ask();
    now.mine.ready = false;
    const page = visit(undefined);
    page.rerender({ b: { participants: [] } as unknown as typeof BUNDLE });
    page.rerender({ b: BUNDLE });
    expect(onArrive).not.toHaveBeenCalled();
    now.mine = { ...now.mine, ready: true };
    page.rerender({ b: BUNDLE });
    expect(onArrive).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["another event's", { eventId: "e0" }],
    ["one of somebody who left the roster", { eventParticipantId: "ep-gone" }],
  ])("drops a card that is %s", (_, over) => {
    ask(over);
    visit();
    expect(onArrive).not.toHaveBeenCalled();
    expect(tradeAsk.load()).toBeNull();
  });

  it("does not ask for a card the name already came with, and says so", () => {
    ask();
    now.mine.collection = { "ep-aj": { count: 1 } };
    visit();
    expect(onArrive).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("AJ Dewalt is already in your Vault");
  });

  it("goes ahead when nobody could count, whatever this phone remembers", () => {
    ask();
    now.mine = { ready: true, statsKnown: false, collection: { "ep-aj": { count: 1 } } };
    visit();
    expect(onArrive).toHaveBeenCalledWith(WANT);
  });
});
