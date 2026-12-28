// What a card's own screen is told about the Showcase, and that nothing is changed while nobody
// knows what stands there. What is done with it is showcase-spot.test.tsx.
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useDisplayPin } from "./use-display-pin";

vi.mock("@/lib/card-sfx", () => ({ cue: vi.fn() }));

const alice = { id: "a", name: "Alice Ace", url: null };
const pin = (pins: string[] | null) => {
  const save = vi.fn();
  const editor = {
    owner: "m:me@e1",
    held: [alice],
    start: pins,
    unread: () => false,
    late: null,
    line: "The lawyers",
  };
  const { result } = renderHook(() => useDisplayPin({ pins, held: [alice], editor, save }));
  return { save, ...result.current };
};

describe("useDisplayPin", () => {
  it("has the cards in their order, and the place of one that could not be read", () => {
    const { ready, spots, line, set, save } = pin(["late", "a"]);
    expect([ready, line]).toEqual([true, "The lawyers"]);
    expect(spots).toEqual([
      { id: "late", card: null },
      { id: "a", card: alice },
    ]);
    set(["a"], "cardPut");
    expect(save).toHaveBeenCalledWith(["a"]);
  });

  it("changes nothing while nobody knows what is up there", () => {
    const { ready, set, save } = pin(null);
    expect(ready).toBe(false);
    set(["a"], "cardPick");
    expect(save).not.toHaveBeenCalled();
  });
});
