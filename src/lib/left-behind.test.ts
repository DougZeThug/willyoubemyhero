// Who may be offered what a guest made on this phone, and who may not.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  claimsSaved,
  leaveWithGuest,
  noteCopied,
  noteGuestClaim,
  parseClaims,
  useCopied,
  useGuestsBefore,
  useStillTheirs,
} from "./left-behind";
import { STORAGE_KEYS } from "./storage-keys";

const before = (actor: string | null) => renderHook(() => useGuestsBefore(actor)).result.current;
const NOTE = { text: "Snores" };
/** A note under a guest, written the way the app leaves it. */
const wrote = (guest: string) =>
  localStorage.setItem(
    STORAGE_KEYS.editionNotes,
    JSON.stringify({ v: 1, notes: { [`g:${guest}`]: { "p:a": NOTE } } }),
  );
const claim = (guest: string, player: string) => {
  let offered = false;
  act(() => {
    offered = noteGuestClaim(guest, player);
  });
  return offered;
};

beforeEach(() => window.dispatchEvent(new StorageEvent("storage", { key: null })));

describe("somebody who claims a name as the guest they were", () => {
  it("is offered that guest's things, also after a reload, and nobody else on the phone is", () => {
    wrote("1");
    expect(claim("1", "dana")).toBe(true);
    expect(before("m:dana")).toEqual(["g:1"]);
    expect(before("m:kj")).toEqual([]);
    expect(before("g:1")).toEqual([]);
    expect(before(null)).toEqual([]);
    expect(parseClaims(localStorage.getItem(STORAGE_KEYS.guestClaims)!)).toEqual({
      v: 1,
      claims: { "g:1": { to: "m:dana" } },
    });
  });

  it("is not told about anything when there was nothing", () => {
    expect(claim("1", "dana")).toBe(false);
    expect(localStorage.getItem(STORAGE_KEYS.guestClaims)).toBeNull();
  });

  it("counts a display as something, and an emptied one as nothing", () => {
    const pins = (ids: string[]) =>
      localStorage.setItem(
        STORAGE_KEYS.showcase,
        JSON.stringify({ v: 1, pins: { "g:1|event": ids }, lines: {} }),
      );
    pins([]);
    expect(claim("1", "dana")).toBe(false);
    pins(["p:a"]);
    expect(claim("1", "dana")).toBe(true);
  });

  it("keeps it when the next person claims another name with the same guest pass", () => {
    wrote("1");
    claim("1", "dana");
    expect(claim("1", "kj")).toBe(false);
    expect(before("m:dana")).toEqual(["g:1"]);
    expect(before("m:kj")).toEqual([]);
    expect(renderHook(() => useStillTheirs("g:1")).result.current).toBe(false);
    expect(renderHook(() => useStillTheirs("g:2")).result.current).toBe(true);
  });

  it("is offered every guest they were, the last one first", () => {
    localStorage.setItem(
      STORAGE_KEYS.editionNotes,
      JSON.stringify({ v: 1, notes: { "g:1": { "p:a": NOTE }, "g:2": { "p:a": NOTE } } }),
    );
    claim("1", "dana");
    claim("2", "dana");
    expect(before("m:dana")).toEqual(["g:2", "g:1"]);
    act(() => leaveWithGuest("g:2"));
    expect(before("m:dana")).toEqual(["g:1"]);
  });

  it("keeps what was copied, until they claim again", () => {
    wrote("1");
    claim("1", "dana");
    act(() => noteCopied("g:1", ["p:a"]));
    act(() => noteCopied("g:1", ["p:a", "g:1|event"]));
    const copied = () => renderHook(() => useCopied("g:1")).result.current;
    expect(copied()).toEqual(["p:a", "g:1|event"]);
    expect(before("m:dana")).toEqual(["g:1"]);
    const kept = localStorage.getItem(STORAGE_KEYS.guestClaims)!;
    expect(parseClaims(kept).claims["g:1"]?.copied).toHaveLength(2);
    claim("1", "dana");
    expect(copied()).toEqual([]);
  });

  it("is not asked again once they have left it, until they claim again", () => {
    wrote("1");
    claim("1", "dana");
    act(() => leaveWithGuest("g:1"));
    expect(before("m:dana")).toEqual([]);
    claim("1", "dana");
    expect(before("m:dana")).toEqual(["g:1"]);
  });
});

describe("on a phone that would not write it down", () => {
  afterEach(() => vi.restoreAllMocks());
  const full = () =>
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("no room", "QuotaExceededError");
    });

  it("still offers it, and says that a reload will not", () => {
    wrote("1");
    const no = full();
    expect(claim("1", "dana")).toBe(true);
    expect(claimsSaved()).toBe(false);
    expect(before("m:dana")).toEqual(["g:1"]);
    no.mockRestore();
    claim("1", "dana");
    expect(claimsSaved()).toBe(true);
  });

  it("goes on offering what they said to leave", () => {
    wrote("1");
    claim("1", "dana");
    const no = full();
    act(() => void expect(leaveWithGuest("g:1")).toBe(false));
    expect(before("m:dana")).toEqual(["g:1"]);
    no.mockRestore();
    act(() => void expect(leaveWithGuest("g:1")).toBe(true));
    expect(before("m:dana")).toEqual([]);
  });
});

it.each([
  ["another build's", { v: 2, claims: { "g:1": { to: "m:a" } } }],
  ["a list", []],
  ["junk in it", { v: 1, claims: { "g:1": { to: 4 }, "g:2": "m:a" } }],
])("reads %s record as no claims", (_, record) =>
  expect(parseClaims(JSON.stringify(record))).toEqual({ v: 1, claims: {} }),
);
