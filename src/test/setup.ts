// jsdom setup, loaded before every browser-environment test file.
import "@testing-library/jest-dom/vitest";
import "fake-indexeddb/auto";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

// Relay console.error verbatim with a prefix, since Vitest flattens React's "%s" component-error
// args.

const realConsoleError = console.error.bind(console);

console.error = (...args: unknown[]) => {
  realConsoleError(
    "[console.error]",
    ...args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))),
  );
};

// jsdom has no matchMedia, and callers branch on reduced motion, so the stub needs real listeners.
type MediaListener = (e: MediaQueryListEvent) => void;

export function setMatchMedia(matcher: (query: string) => boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => {
    const listeners = new Set<MediaListener>();
    return {
      matches: matcher(query),
      media: query,
      onchange: null,
      addEventListener: (_: string, fn: MediaListener) => listeners.add(fn),
      removeEventListener: (_: string, fn: MediaListener) => listeners.delete(fn),
      // Deprecated pair, still used by some libraries.
      addListener: (fn: MediaListener) => listeners.add(fn),
      removeListener: (fn: MediaListener) => listeners.delete(fn),
      dispatchEvent: () => false,
    };
  });
}

// Nor a layout to watch. A test that is about one puts its own in the place of this.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

beforeEach(() => {
  // Default: nothing matches, so animations run and the viewport reads desktop.
  setMatchMedia(() => false);
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});
