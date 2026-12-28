// A preference kept on this device: one `wwbh:` localStorage key, a module value,
// and a React hook over both.
//
// Every touch of storage is in a try/catch so a locked private-mode browser
// degrades to "works for this page load", and a custom event announces writes
// because `storage` only fires in *other* tabs.

import { useEffect, useLayoutEffect, useState } from "react";

export type DeviceStore<T> = {
  /**
   * The module value: the last thing set or loaded, and the only thing left to
   * trust when a write is refused. Reading it never touches storage.
   */
  get(): T;
  /** Catch the module value up with storage. Call to hydrate before any hook mounts. */
  load(): T;
  /**
   * True once storage holds it. False for a write the phone refused, because the browser is full
   * or blocks storage: the value then stands for as long as this page does, and no longer.
   */
  set(next: T): boolean;
  /**
   * The same, and as if it had not been asked for when the phone refuses. For whatever takes its
   * own button away with it: erased on the screen only, a note leaves nothing to press again.
   */
  setOrStay(next: T): boolean;
  /** Whether the last write was kept. False means a reload loses what is on the screen. */
  saved(): boolean;
  /**
   * Reactive view. Starts at `empty` so the server and the first client render
   * agree, then loads in an effect — SSR has no localStorage, and a mismatched
   * first paint is the bug use-photo-urls.ts is written around.
   *
   * `afterLoad` runs once the value is loaded and BEFORE the listeners attach, so
   * a write it makes does not repaint this hook.
   */
  useValue(options?: { afterLoad?: (value: T) => void }): T;
};

export function createDeviceStore<T>(config: {
  key: string;
  /** What an unwritten, unparseable or unreadable key means. */
  empty: T;
  /** Receives the raw string; may throw or return `empty` on junk someone else wrote. */
  parse: (raw: string) => T;
  /** Null takes the key off the device altogether. */
  serialize: (value: T) => string | null;
  /**
   * Load before paint rather than after. Load-bearing for a value the first frame
   * must already show: a passive effect runs after the browser has painted, so the
   * default would flash for one frame before correcting.
   */
  layout?: boolean;
  /** When given, a `set` of an equal value skips the write and the re-render it would fan out. */
  equals?: (a: T, b: T) => boolean;
}): DeviceStore<T> {
  const { key, empty, parse, serialize, equals } = config;
  const useLoad = config.layout && typeof window !== "undefined" ? useLayoutEffect : useEffect;
  const changed = `${key}-changed`;
  let current = empty;
  // What storage went on holding when it refused the last write. While it still holds that, the
  // module value is the newer of the two: the next screen to load used to read the old one back
  // over it, and a note somebody had just seen under their card was gone on the way to the next.
  let refused: { over: string | null | undefined } | null = null;

  function read(raw: string | null): T {
    if (raw === null) return empty;
    try {
      return parse(raw);
    } catch {
      return empty;
    }
  }

  function load() {
    if (typeof window === "undefined") return empty;
    const raw = lookUp(key);
    // Unreadable is not empty: what this page has is still the best anybody knows.
    if (raw === undefined || (refused && refused.over === raw)) return current;
    refused = null;
    current = read(raw);
    return current;
  }

  function set(next: T) {
    if (!refused && equals?.(current, next)) return true;
    current = next;
    if (typeof window === "undefined") return false;
    const raw = serialize(next);
    if (raw === null) removeStored(key);
    else writeStored(key, raw);
    // Looked at, not assumed: a full or a private browser throws, and some drop it silently.
    const over = lookUp(key);
    refused = over === raw ? null : { over };
    emitLocal(changed);
    return refused === null;
  }

  function setOrStay(next: T) {
    const before = current;
    if (set(next)) return true;
    set(before);
    return false;
  }

  function useValue(options: { afterLoad?: (value: T) => void } = {}) {
    const [value, setValue] = useState<T>(empty);
    useLoad(() => {
      // Our own writes trust the module value; re-reading storage would hand a
      // private-mode browser back what it just refused to save, and the thing
      // would visibly undo itself under the thumb that changed it.
      const mine = () => setValue(current);
      const reread = () => setValue(load());
      reread();
      options.afterLoad?.(current);
      const offHere = onLocal(changed, mine);
      const offTheirs = onOtherTab([key], reread);
      return () => {
        offHere();
        offTheirs();
      };
    }, []);

    return value;
  }

  return { get: () => current, load, set, setOrStay, saved: () => refused === null, useValue };
}

/** `{ ids: string[] }` as stored by the pinned/seen id lists; junk reads as an empty list. */
export function parseIdList(raw: string): readonly string[] {
  const ids = (JSON.parse(raw) as { ids?: unknown } | null)?.ids;
  return Array.isArray(ids) ? ids.filter((v): v is string => typeof v === "string") : [];
}

/** True for a string-valued boolean flag stored as "1". */
export const parseFlag = (raw: string) => raw === "1";

/** What is under a key: null where there is nothing, undefined where the phone will not say. */
export function lookUp(key: string): string | null | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

/** `localStorage.getItem` that reads as absent where storage is blocked or there is no window. */
export const readStored = (key: string): string | null => lookUp(key) ?? null;

/** Guarded `localStorage.setItem`: where storage is blocked the write is simply lost. */
export function writeStored(key: string, value: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* private mode with storage blocked: nothing to persist to */
  }
}

/** Whether anything written here is kept. A blocked store throws on the write, not before it. */
export function storageWorks(): boolean {
  const probe = "wwbh:probe";
  try {
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

/**
 * `localStorage.setItem` that lets a blocked store throw. For tokens: a sign-in
 * that cannot be kept must fail loudly, not look like it worked and leave the
 * device with no session.
 */
export function writeStrict(key: string, value: string) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(key, value);
}

/** Guarded `localStorage.removeItem`. */
export function removeStored(key: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* private mode with storage blocked: nothing to remove */
  }
}

// `storage` only fires in OTHER tabs, so a write needs a window event of its own
// to reach this tab's listeners. This pair is that convention, in one place.
export function emitLocal(name: string) {
  window.dispatchEvent(new Event(name));
}

export function onLocal(name: string, listener: () => void): () => void {
  window.addEventListener(name, listener);
  return () => window.removeEventListener(name, listener);
}

/**
 * Another tab changed one of `keys`.
 *
 * `storage` fires for every key the other tab writes, so a listener that does not
 * filter re-reads (and re-notifies) on unrelated writes -- and, for a store that
 * holds a value in memory, clobbers that hold with whatever storage says. A null
 * key is localStorage.clear(), which concerns every store.
 */
export function onOtherTab(keys: readonly string[], listener: () => void): () => void {
  const handler = (e: StorageEvent) => {
    if (e.key !== null && !keys.includes(e.key)) return;
    listener();
  };
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}
