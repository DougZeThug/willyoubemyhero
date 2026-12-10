// Every animation in the card system asks this hook whether it is allowed to
// run, so a regression here is silent and total.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { usePrefersReducedMotion } from "./use-reduced-motion";

type Listener = (e: MediaQueryListEvent) => void;

/** A flippable matchMedia, hand-rolled since the shared `setMatchMedia` cannot fire its listeners.
 */
function stubReducedMotion(initial: boolean) {
  const listeners = new Set<Listener>();
  let reduced = initial;

  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("prefers-reduced-motion") && reduced,
    media: query,
    onchange: null,
    addEventListener: (_: string, fn: Listener) => listeners.add(fn),
    removeEventListener: (_: string, fn: Listener) => listeners.delete(fn),
    addListener: (fn: Listener) => listeners.add(fn),
    removeListener: (fn: Listener) => listeners.delete(fn),
    dispatchEvent: () => false,
  }));

  return {
    set(next: boolean) {
      reduced = next;
      act(() => listeners.forEach((fn) => fn({ matches: next } as MediaQueryListEvent)));
    },
    get listenerCount() {
      return listeners.size;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("usePrefersReducedMotion", () => {
  it("reports the setting on mount", () => {
    stubReducedMotion(true);
    expect(renderHook(() => usePrefersReducedMotion()).result.current).toBe(true);
  });

  it("is false when nothing is asking for less motion", () => {
    stubReducedMotion(false);
    expect(renderHook(() => usePrefersReducedMotion()).result.current).toBe(false);
  });

  it("follows a setting flipped while the screen is open", () => {
    const mq = stubReducedMotion(false);
    const { result } = renderHook(() => usePrefersReducedMotion());
    expect(result.current).toBe(false);

    mq.set(true);
    expect(result.current).toBe(true);

    mq.set(false);
    expect(result.current).toBe(false);
  });

  it("detaches its listener on unmount", () => {
    const mq = stubReducedMotion(true);
    const { unmount } = renderHook(() => usePrefersReducedMotion());
    expect(mq.listenerCount).toBe(1);
    unmount();
    expect(mq.listenerCount).toBe(0);
  });

  it("survives an environment with no matchMedia at all", () => {
    vi.stubGlobal("matchMedia", undefined);
    // Older jsdom and SSR look like this; the optional call is all that prevents a crash on every
    // card.
    expect(() => renderHook(() => usePrefersReducedMotion())).not.toThrow();
  });
});
