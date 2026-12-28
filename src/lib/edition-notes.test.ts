// What a friend leaves with a card: what of it is kept, whose it is, and that erased is erased.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanInk,
  cleanNote,
  copyNotes,
  MAX_POINTS,
  MAX_STROKES,
  NOTE_LENGTH,
  parseNotes,
  strokePath,
  useEditionNote,
  useNotesOnPhone,
} from "./edition-notes";
import { STORAGE_KEYS } from "./storage-keys";

const stored = () => window.localStorage.getItem(STORAGE_KEYS.editionNotes);

describe("what is worth keeping", () => {
  it.each([
    ["nothing", null, null],
    ["only spaces", { text: "  \n " }, null],
    ["a sheet nobody touched", { ink: [] }, null],
    ["a word with a line break in it", { text: " Owes\nme " }, { text: "Owes me" }],
    ["one dot", { ink: [[10, 20]] }, { ink: [[10, 20]] }],
  ])("makes %s into what it is", (_, draft, note) => {
    expect(cleanNote(draft)).toEqual(note);
  });

  it("cuts a long one by the character, and never through an emoji", () => {
    const note = cleanNote({ text: `${"a".repeat(NOTE_LENGTH - 1)}🍺🍺` });
    expect(note).toEqual({ text: `${"a".repeat(NOTE_LENGTH - 1)}🍺` });
  });

  it("keeps whole numbers on the sheet, in pairs", () => {
    expect(cleanInk([[-4, 3.6, 9999, 9999, 7]])).toEqual([[0, 4, 600, 200]]);
    expect(cleanInk([["1", 2], [NaN, 1], "x", [], [5, 6]])).toEqual([[5, 6]]);
  });

  it("runs out of ink before it runs the phone out of room", () => {
    const long = Array.from({ length: (MAX_POINTS - 1) * 2 }, () => 1);
    expect(cleanInk([long, [2, 2, 3, 3], [4, 4]])).toEqual([long, [2, 2]]);
    expect(cleanInk(Array.from({ length: 200 }, () => [1, 1]))).toHaveLength(MAX_STROKES);
  });
});

describe("what is read back", () => {
  it.each([
    ["another build's record", { v: 2, notes: { me: { a: { text: "x" } } } }],
    ["a record without notes", { v: 1 }],
    ["a list", ["a"]],
    ["notes with nothing in them", { v: 1, notes: { me: { a: { text: " " }, b: 4 }, you: [] } }],
  ])("reads %s as no notes at all", (_, record) => {
    expect(parseNotes(JSON.stringify(record))).toEqual({ v: 1, notes: {} });
  });

  it("draws nothing but numbers, whatever was put under the key", () => {
    const { notes } = parseNotes(
      JSON.stringify({ v: 1, notes: { me: { a: { ink: [['"/><script>', 1]] } } } }),
    );
    expect(notes).toEqual({});
  });
});

describe("the line a stroke draws", () => {
  it("is a dot for a touch and a line for the rest", () => {
    expect(strokePath([5, 6])).toBe("M5 6h.1");
    expect(strokePath([5, 6, 7, 8, 9, 10])).toBe("M5 6L7 8 9 10");
  });
});

describe("a note on a card", () => {
  beforeEach(() => window.dispatchEvent(new StorageEvent("storage", { key: null })));

  it("belongs to whoever held the phone, and to that one card", () => {
    const mine = renderHook(() => useEditionNote("m:me", "p:a"));
    const other = renderHook(() => useEditionNote("m:me", "p:b"));
    const theirs = renderHook(() => useEditionNote("m:them", "p:a"));
    act(() => void mine.result.current.keep({ text: "Snores" }));
    expect(mine.result.current.note).toEqual({ text: "Snores" });
    expect(other.result.current.note).toBeNull();
    expect(theirs.result.current.note).toBeNull();
    // And a second one does not cost the first.
    act(() => void theirs.result.current.keep({ ink: [[1, 2]] }));
    act(() => void other.result.current.keep({ text: "Cheats" }));
    expect(mine.result.current.note).toEqual({ text: "Snores" });
    expect(theirs.result.current.note).toEqual({ ink: [[1, 2]] });
  });

  it("does not come along when a guest becomes somebody", () => {
    const { result, rerender } = renderHook(({ actor }) => useEditionNote(actor, "p:a"), {
      initialProps: { actor: "g:1" },
    });
    act(() => void result.current.keep({ text: "Snores" }));
    rerender({ actor: "m:me" });
    expect(result.current.note).toBeNull();
    rerender({ actor: "g:1" });
    expect(result.current.note).toEqual({ text: "Snores" });
  });

  it("is off the phone once it is erased", () => {
    const { result } = renderHook(() => useEditionNote("m:me", "p:a"));
    act(() => void result.current.keep({ text: "Snores" }));
    expect(stored()).toContain("Snores");
    act(() => void result.current.keep(null));
    expect(result.current.note).toBeNull();
    expect(stored()).toBeNull();
  });

  /** A note of mine, and one of somebody who had the phone before me. */
  function two() {
    const mine = renderHook(() => useEditionNote("m:me", "p:a"));
    const theirs = renderHook(() => useEditionNote("g:1", "p:traded"));
    const phone = renderHook(() => useNotesOnPhone("m:me"));
    act(() => void mine.result.current.keep({ text: "Snores" }));
    act(() => void theirs.result.current.keep({ text: "Cheats" }));
    return { mine, theirs, phone };
  }

  it("goes with the rest of its owner's, not with anybody else's, and comes back with an Undo", () => {
    const { mine, theirs, phone } = two();
    expect(phone.result.current).toMatchObject({ mine: 1, others: 1 });
    let undo: (() => void) | null = null;
    act(() => {
      undo = phone.result.current.eraseMine();
    });
    expect(phone.result.current).toMatchObject({ mine: 0, others: 1 });
    expect(stored()).not.toContain("Snores");
    expect(theirs.result.current.note).toEqual({ text: "Cheats" });
    // And what is written in between is newer than what comes back.
    act(() => void theirs.result.current.keep({ text: "Still cheats" }));
    act(() => undo?.());
    expect(mine.result.current.note).toEqual({ text: "Snores" });
    expect(theirs.result.current.note).toEqual({ text: "Still cheats" });
  });

  it("goes with everybody's only when that is what was asked", () => {
    const { phone } = two();
    act(() => void phone.result.current.eraseAll());
    expect(phone.result.current).toMatchObject({ mine: 0, others: 0 });
    expect(stored()).toBeNull();
  });

  it("is copied card by card, over what is there, and the first keeps its own", () => {
    const { mine, theirs } = two();
    act(() => void theirs.result.current.keep(null));
    const guest = renderHook(() => useEditionNote("g:1", "p:a"));
    act(() => void guest.result.current.keep({ text: "Borrows" }));
    act(() => void copyNotes("g:1", "m:me", ["p:other"]));
    expect(mine.result.current.note).toEqual({ text: "Snores" });
    act(() => void copyNotes("g:1", "m:me", ["p:a"]));
    expect(mine.result.current.note).toEqual({ text: "Borrows" });
    expect(guest.result.current.note).toEqual({ text: "Borrows" });
  });
});

describe("a note the phone would not save", () => {
  beforeEach(() => window.dispatchEvent(new StorageEvent("storage", { key: null })));
  afterEach(() => vi.restoreAllMocks());
  const full = () =>
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("no room", "QuotaExceededError");
    });

  it("is reported, and is still under its card on the next screen of that visit", () => {
    const { result, unmount } = renderHook(() => useEditionNote("m:me", "p:a"));
    full();
    let kept = true;
    act(() => {
      kept = result.current.keep({ text: "Snores" });
    });
    expect(kept).toBe(false);
    expect(result.current.onPhone).toBeNull();
    unmount();
    const next = renderHook(() => useEditionNote("m:me", "p:a"));
    expect(next.result.current).toMatchObject({ note: { text: "Snores" }, onPhone: null });
    // Not the next person's on this phone.
    expect(renderHook(() => useEditionNote("m:them", "p:a")).result.current.note).toBeNull();
  });

  it("does not cast doubt on one that was saved before", () => {
    const old = renderHook(() => useEditionNote("m:me", "p:a"));
    act(() => void old.result.current.keep({ text: "Snores" }));
    full();
    const other = renderHook(() => useEditionNote("m:me", "p:b"));
    act(() => void other.result.current.keep({ text: "Cheats" }));
    expect(old.result.current.onPhone).toEqual({ text: "Snores" });
    expect(other.result.current.onPhone).toBeNull();
  });

  it("stays on the screen as well when it is an erasing the phone refused, to be tried again", () => {
    const mine = renderHook(() => useEditionNote("m:me", "p:a"));
    act(() => void mine.result.current.keep({ text: "Snores" }));
    const phone = renderHook(() => useNotesOnPhone("m:me"));
    const no = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    act(() => void expect(phone.result.current.eraseMine()).toBeNull());
    act(() => void expect(phone.result.current.eraseAll()).toBe(false));
    expect(phone.result.current).toMatchObject({ mine: 1, others: 0 });
    no.mockRestore();
    act(() => void expect(phone.result.current.eraseMine()).not.toBeNull());
    expect(stored()).toBeNull();
  });

  it("does not pass for erased where the phone will not say", () => {
    const { result } = renderHook(() => useEditionNote("m:me", "p:a"));
    act(() => void result.current.keep({ text: "Snores" }));
    for (const call of ["getItem", "removeItem"] as const) {
      vi.spyOn(Storage.prototype, call).mockImplementation(() => {
        throw new DOMException("blocked", "SecurityError");
      });
    }
    act(() => void expect(result.current.keep(null)).toBe(false));
  });

  it("does not fail a copy that has no note in it", () => {
    const { result } = renderHook(() => useEditionNote("g:1", "p:a"));
    full();
    act(() => void result.current.keep({ text: "Snores" }));
    expect(copyNotes("g:1", "m:me", ["display"])).toBe(true);
    act(() => void expect(copyNotes("g:1", "m:me", ["p:a"])).toBe(false));
  });

  it("goes in with the next try, once there is room", () => {
    const { result } = renderHook(() => useEditionNote("m:me", "p:a"));
    const no = full();
    act(() => void result.current.keep({ text: "Snores" }));
    no.mockRestore();
    let kept = false;
    act(() => {
      kept = result.current.keep(result.current.note);
    });
    expect(kept).toBe(true);
    expect(stored()).toContain("Snores");
  });
});
