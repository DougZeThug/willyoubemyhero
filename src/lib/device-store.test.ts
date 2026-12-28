// What a phone does with a write it was asked to keep: whether it says so when it could not, and
// that the thing is still there on the next screen.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDeviceStore, parseIdList } from "./device-store";

const KEY = "wwbh:test";

/** A store of its own per test: the value of a real one lives as long as the page does. */
const fresh = () =>
  createDeviceStore<readonly string[]>({
    key: KEY,
    empty: [],
    parse: parseIdList,
    serialize: (ids) => (ids.length > 0 ? JSON.stringify({ ids }) : null),
  });

const stored = () => window.localStorage.getItem(KEY);
const full = () =>
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("no room", "QuotaExceededError");
  });

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("a write the phone kept", () => {
  it("is said to be, and is read back by the next page load", () => {
    expect(fresh().set(["a"])).toBe(true);
    expect(fresh().load()).toEqual(["a"]);
  });

  it("counts taking the key off as kept", () => {
    const store = fresh();
    store.set(["a"]);
    expect(store.set([])).toBe(true);
    expect(stored()).toBeNull();
  });
});

describe("a write the phone refused", () => {
  it("is said to be, whether it threw or was dropped without a word", () => {
    const store = fresh();
    full();
    expect(store.set(["a"])).toBe(false);
    vi.restoreAllMocks();
    // Some private windows take the call and keep nothing.
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => undefined);
    expect(store.set(["b"])).toBe(false);
    expect(store.saved()).toBe(false);
  });

  it("is still there on the next screen of the same visit, over what was stored before", () => {
    const store = fresh();
    store.set(["old"]);
    full();
    const first = renderHook(() => store.useValue());
    act(() => void store.set(["new"]));
    first.unmount();

    expect(renderHook(() => store.useValue()).result.current).toEqual(["new"]);
    expect(stored()).toBe('{"ids":["old"]}');
  });

  it("is gone with the page, which is what the screens say about it", () => {
    fresh().set(["old"]);
    const store = fresh();
    full();
    store.set(["new"]);
    vi.restoreAllMocks();
    expect(fresh().load()).toEqual(["old"]);
  });

  it("goes in with the next one that is kept", () => {
    const store = fresh();
    const no = full();
    store.set(["a"]);
    no.mockRestore();
    expect(store.set([...store.get(), "b"])).toBe(true);
    expect(store.saved()).toBe(true);
    expect(fresh().load()).toEqual(["a", "b"]);
  });

  it("gives way to another tab that did get something stored", () => {
    const store = fresh();
    const no = full();
    store.set(["mine"]);
    const { result } = renderHook(() => store.useValue());
    no.mockRestore();
    window.localStorage.setItem(KEY, '{"ids":["theirs"]}');
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: KEY })));
    expect(result.current).toEqual(["theirs"]);
    expect(store.saved()).toBe(true);
  });

  it("is not taken for a deletion where the phone will not say what it holds", () => {
    const store = fresh();
    store.set(["a"]);
    for (const call of ["getItem", "removeItem"] as const) {
      vi.spyOn(Storage.prototype, call).mockImplementation(() => {
        throw new DOMException("blocked", "SecurityError");
      });
    }
    expect(store.set([])).toBe(false);
    expect(store.saved()).toBe(false);
    vi.restoreAllMocks();
    expect(stored()).toBe('{"ids":["a"]}');
  });

  it("leaves everything as it was when that is what was asked", () => {
    const store = fresh();
    store.set(["old"]);
    const { result } = renderHook(() => store.useValue());
    const no = full();
    act(() => void expect(store.setOrStay(["new"])).toBe(false));
    expect(result.current).toEqual(["old"]);
    expect(store.saved()).toBe(true);
    no.mockRestore();
    act(() => void expect(store.setOrStay(["new"])).toBe(true));
    expect(result.current).toEqual(["new"]);
  });

  it("is the same where storage cannot even be read", () => {
    const store = fresh();
    full();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(store.set(["a"])).toBe(false);
    expect(store.load()).toEqual(["a"]);
  });
});
