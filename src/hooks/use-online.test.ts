// Whether the app thinks it can reach anything: the phone cases are a device offline before load
// (no event fires) and a signal that returns. SSR is covered by a constant initial state.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { OFFLINE_MESSAGE, offlineReason, useIsOnline } from "./use-online";

/** A `navigator.onLine` that can be flipped, with the events that go with it. */
function stubNetwork(initial: boolean) {
  let online = initial;
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    get: () => online,
  });
  return (next: boolean) => {
    online = next;
    act(() => {
      window.dispatchEvent(new Event(next ? "online" : "offline"));
    });
  };
}

afterEach(() => {
  // Back to jsdom's own descriptor, which every other suite renders against.
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
  vi.unstubAllGlobals();
});

describe("useIsOnline", () => {
  it("reads a device that was already offline when the page loaded", () => {
    // Neither event fires for a state already true, so the first effect asks.
    stubNetwork(false);
    const { result } = renderHook(() => useIsOnline());
    expect(result.current).toBe(false);
  });

  it("follows the signal down and back up", () => {
    const setOnline = stubNetwork(true);
    const { result } = renderHook(() => useIsOnline());
    expect(result.current).toBe(true);

    setOnline(false);
    expect(result.current).toBe(false);

    setOnline(true);
    expect(result.current).toBe(true);
  });

  it("stops listening on unmount", () => {
    stubNetwork(true);
    const remove = vi.spyOn(window, "removeEventListener");
    renderHook(() => useIsOnline()).unmount();
    expect(remove.mock.calls.map(([type]) => type)).toEqual(
      expect.arrayContaining(["online", "offline"]),
    );
    remove.mockRestore();
  });
});

describe("offlineReason", () => {
  it("says nothing at all while there is a signal", () => {
    // Spread onto a control, so an empty object is what leaves `title` and
    // `aria-description` off the element entirely rather than setting them empty.
    expect(offlineReason(false)).toEqual({});
  });

  it("gives a disabled control both a tooltip and a description", () => {
    // `title` for pointers, `aria-description` for screen readers: never a grey button with no
    // reason.
    expect(offlineReason(true)).toEqual({
      title: OFFLINE_MESSAGE,
      "aria-description": OFFLINE_MESSAGE,
    });
  });

  it("leads with what still works", () => {
    // The vault and packs work offline, so the message says so.
    expect(OFFLINE_MESSAGE).toMatch(/vault still works/i);
  });
});
