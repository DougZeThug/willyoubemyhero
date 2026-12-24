// The climb as a clock: each step on time, one sound each, and none left over for the next card.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLadder } from "./use-ladder";
import { playLadderStep } from "@/lib/card-sfx";
import { secretLadder, stepAt } from "@/lib/reveal-ladder";

vi.mock("@/lib/card-sfx", () => ({ playLadderStep: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const { steps } = secretLadder("mythic");

type Args = { steps: readonly string[] | null; climbing: boolean; card: string };
const climb = (args: Partial<Args> = {}) =>
  renderHook((p: Args) => useLadder(p.steps, p.climbing, p.card), {
    initialProps: { steps, climbing: true, card: "a", ...args },
  });

describe("useLadder", () => {
  it("takes one step at a time, each with its own colour and its own sound", () => {
    const { result } = climb();
    expect(result.current).toBeNull();
    pass(0);
    expect(result.current).toMatchObject({ step: 1, colour: steps[0] });
    for (let i = 1; i < steps.length; i++) {
      pass(stepAt(i) - stepAt(i - 1) - 1);
      expect(result.current?.step).toBe(i);
      pass(1);
      expect(result.current).toMatchObject({ step: i + 1, colour: steps[i] });
    }
    pass(5000);
    expect(vi.mocked(playLadderStep).mock.calls).toEqual([[1], [2], [3], [4], [5]]);
  });

  it("does not start until it is told to, or for a card that has no climb", () => {
    const { result } = climb({ climbing: false });
    const none = climb({ steps: null });
    pass(5000);
    expect(result.current).toBeNull();
    expect(none.result.current).toBeNull();
    expect(playLadderStep).not.toHaveBeenCalled();
  });

  it("does not start again because the screen was drawn again", () => {
    const { result, rerender } = climb();
    pass(600);
    rerender({ steps: secretLadder("mythic").steps, climbing: true, card: "a" });
    pass(400);
    expect(result.current?.step).toBe(3);
    expect(playLadderStep).toHaveBeenCalledTimes(3);
  });

  it("keeps the step it reached while the card turns, and starts the next card dark", () => {
    const { result, rerender } = climb();
    pass(1000);
    rerender({ steps, climbing: false, card: "a" });
    pass(3000);
    expect(result.current?.step).toBe(3);
    rerender({ steps, climbing: false, card: "b" });
    expect(result.current).toBeNull();
    expect(playLadderStep).toHaveBeenCalledTimes(3);
  });

  it("says nothing more once the screen has gone", () => {
    const { unmount } = climb();
    pass(0);
    unmount();
    pass(5000);
    expect(playLadderStep).toHaveBeenCalledTimes(1);
  });
});
