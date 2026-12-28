// What a friend leaves with a card: what of it is kept, whose it is, and that erased is erased.
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  cleanInk,
  cleanNote,
  MAX_POINTS,
  MAX_STROKES,
  NOTE_LENGTH,
  parseNotes,
  strokePath,
  useAllNotes,
  useEditionNote,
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
    act(() => mine.result.current.keep({ text: "Snores" }));
    expect(mine.result.current.note).toEqual({ text: "Snores" });
    expect(other.result.current.note).toBeNull();
    expect(theirs.result.current.note).toBeNull();
    // And a second one does not cost the first.
    act(() => theirs.result.current.keep({ ink: [[1, 2]] }));
    act(() => other.result.current.keep({ text: "Cheats" }));
    expect(mine.result.current.note).toEqual({ text: "Snores" });
    expect(theirs.result.current.note).toEqual({ ink: [[1, 2]] });
  });

  it("does not come along when a guest becomes somebody", () => {
    const { result, rerender } = renderHook(({ actor }) => useEditionNote(actor, "p:a"), {
      initialProps: { actor: "g:1" },
    });
    act(() => result.current.keep({ text: "Snores" }));
    rerender({ actor: "m:me" });
    expect(result.current.note).toBeNull();
    rerender({ actor: "g:1" });
    expect(result.current.note).toEqual({ text: "Snores" });
  });

  it("is off the phone once it is erased", () => {
    const { result } = renderHook(() => useEditionNote("m:me", "p:a"));
    act(() => result.current.keep({ text: "Snores" }));
    expect(stored()).toContain("Snores");
    act(() => result.current.keep(null));
    expect(result.current.note).toBeNull();
    expect(stored()).toBeNull();
  });

  it("goes with all the others, whoever's they are, and comes back with an Undo", () => {
    const mine = renderHook(() => useEditionNote("m:me", "p:a"));
    const behind = renderHook(() => useEditionNote("g:1", "p:traded"));
    const all = renderHook(() => useAllNotes());
    act(() => mine.result.current.keep({ text: "Snores" }));
    act(() => behind.result.current.keep({ text: "Cheats" }));
    expect(all.result.current.count).toBe(2);
    let undo = () => {};
    act(() => {
      undo = all.result.current.eraseAll();
    });
    expect(all.result.current.count).toBe(0);
    expect(stored()).toBeNull();
    act(() => undo());
    expect(mine.result.current.note).toEqual({ text: "Snores" });
    expect(behind.result.current.note).toEqual({ text: "Cheats" });
  });
});
