// The stage is only ever ids, so everything that keeps a card nobody holds off it is here: what
// is read back, whose it is, and what is met with the collection before anything is drawn.
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  cleanLine,
  cleanPins,
  featuredSpot,
  LINE_LENGTH,
  parseShowcase,
  pinnedIds,
  stagedIds,
  togglePin,
  useShowcase,
} from "./showcase";
import { STORAGE_KEYS } from "./storage-keys";

describe("what is read back", () => {
  it.each([
    ["nothing at all", null, []],
    ["a string where a list belongs", "abc", []],
    ["numbers and gaps", ["a", 4, null, "b"], ["a", "b"]],
    ["the same card twice", ["a", "a", "b"], ["a", "b"]],
    ["more than three", ["a", "b", "c", "d"], ["a", "b", "c"]],
  ])("makes %s into at most three cards", (_, stored, pins) => {
    expect(cleanPins(stored)).toEqual(pins);
  });

  it.each([
    ["another build's record", { v: 2, pins: { "m:me|e1": ["a"] } }],
    ["a record without pins", { v: 1 }],
    ["a list", ["a"]],
  ])("reads %s as a stage nobody has set", (_, stored) => {
    expect(parseShowcase(JSON.stringify(stored))).toEqual({ v: 1, pins: {}, lines: {} });
  });
});

describe("the line over the three", () => {
  it.each([
    ["nothing", undefined, ""],
    ["something that is not text", 4, ""],
    ["spaces and a line break", "  My \n emergency  contacts ", "My emergency contacts"],
    ["one that is too long, by the character", "🍺".repeat(50), "🍺".repeat(LINE_LENGTH)],
  ])("makes %s into one short line", (_, stored, line) => {
    expect(cleanLine(stored)).toBe(line);
  });

  it("is not there in a record from before there were any", () => {
    const old = { v: 1, pins: { "m:me|e1": ["a"] } };
    expect(parseShowcase(JSON.stringify(old))).toEqual({ ...old, lines: {} });
  });
});

describe("what stands on the stage", () => {
  const held = new Set(["a", "b", "c", "d"]);

  it("suggests the first three held while nobody has chosen", () => {
    expect(stagedIds(null, held, ["x", "a", "b", "c", "d"])).toEqual(["a", "b", "c"]);
  });

  it("drops a chosen card that has been traded away, and puts nobody else's in its place", () => {
    expect(stagedIds(["a", "gone", "c"], held, ["d"])).toEqual(["a", "c"]);
  });

  it("stays empty for somebody who emptied it", () => {
    expect(stagedIds([], held, ["a"])).toEqual([]);
  });
});

describe("which of them looking through it starts on", () => {
  it.each([
    [3, 1],
    [2, 0],
    [1, 0],
  ])("of %i it is number %i, the one at the front of the fan", (count, spot) => {
    expect(featuredSpot(count)).toBe(spot);
  });
});

describe("what pinning one more starts from", () => {
  const none = () => false;
  it.each([
    ["the three suggested ones, for somebody who never chose", ["a", "b", "c"], null, none],
    ["the ones still here, without the one traded away", ["a", "b"], ["gone", "a", "b"], none],
  ])("is %s", (_, staged, chosen, unread) => {
    expect(pinnedIds(staged, chosen, unread)).toEqual(staged);
  });

  it("keeps the place of one nobody could look up", () => {
    const unread = (id: string) => id === "s:dog";
    expect(pinnedIds(["a", "b"], ["a", "s:dog", "b"], unread)).toEqual(["a", "s:dog", "b"]);
  });
});

describe("putting a card up", () => {
  it.each([
    ["up", ["a"], "b", { ids: ["a", "b"], on: true, dropped: null }],
    ["down", ["a", "b"], "a", { ids: ["b"], on: false, dropped: null }],
    ["up on a full stage", ["a", "b", "c"], "d", { ids: ["a", "b", "d"], on: true, dropped: "c" }],
  ])("goes %s", (_, now, id, then) => {
    expect(togglePin(now, id)).toEqual(then);
  });
});

describe("useShowcase", () => {
  beforeEach(() => window.dispatchEvent(new StorageEvent("storage", { key: null })));

  it("keeps each person's stage, and each event's, to themselves", () => {
    const mine = renderHook(() => useShowcase("m:me", "e1"));
    const theirs = renderHook(() => useShowcase("m:them", "e1"));
    const nextYear = renderHook(() => useShowcase("m:me", "e2"));
    expect(mine.result.current.chosen).toBeNull();
    act(() => mine.result.current.save(["a", "b"]));
    expect(mine.result.current.chosen).toEqual(["a", "b"]);
    expect(theirs.result.current.chosen).toBeNull();
    expect(nextYear.result.current.chosen).toBeNull();
    // And setting the second does not cost the first.
    act(() => theirs.result.current.save([]));
    expect(mine.result.current.chosen).toEqual(["a", "b"]);
    expect(theirs.result.current.chosen).toEqual([]);
    const kept = window.localStorage.getItem(STORAGE_KEYS.showcase);
    expect(parseShowcase(kept ?? "").pins).toEqual({ "m:me|e1": ["a", "b"], "m:them|e1": [] });
  });

  it("keeps the line over them while cards come and go, until it is taken away", () => {
    const mine = renderHook(() => useShowcase("m:me", "e1"));
    const theirs = renderHook(() => useShowcase("m:them", "e1"));
    expect(mine.result.current.line).toBe("");
    act(() => mine.result.current.save(["a", "b"], "My emergency contacts"));
    act(() => mine.result.current.save(["a"]));
    act(() => theirs.result.current.save(["c"], "The lawyers"));
    expect(mine.result.current.line).toBe("My emergency contacts");
    act(() => mine.result.current.save(["a", "b"], " "));
    expect(mine.result.current.line).toBe("");
    const kept = window.localStorage.getItem(STORAGE_KEYS.showcase);
    expect(parseShowcase(kept ?? "").lines).toEqual({ "m:them|e1": "The lawyers" });
  });
});
