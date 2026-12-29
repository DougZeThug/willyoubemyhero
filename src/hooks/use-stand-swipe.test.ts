// The card under a finger on the reveal stand: it may follow a throw, and must never jump.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStandSwipe } from "./use-stand-swipe";

let now = 0;
const onAdvance = vi.fn();

beforeEach(() => {
  now = 1_000;
  // Only the hook's clock. Motion keeps real time, so nothing animates inside a loop of moves.
  vi.spyOn(Date, "now").mockImplementation(() => now);
  onAdvance.mockClear();
});
afterEach(() => vi.restoreAllMocks());

function stand() {
  const { result, rerender } = renderHook(
    ({ shownKey }) => useStandSwipe({ reduced: false, canAdvance: true, onAdvance, shownKey }),
    { initialProps: { shownKey: "a" } },
  );
  const at = (x: number, y: number, pointerId: number) =>
    ({ pointerId, clientX: 200 + x, clientY: 300 + y }) as React.PointerEvent;
  const send = (event: "Down" | "Move" | "Up", x: number, y = 0, ms = 0, id = 1) => {
    now += ms;
    act(() => result.current.handlers[`onPointer${event}`](at(x, y, id)));
    return result.current.dragX.get();
  };
  return {
    x: () => result.current.dragX.get(),
    down: (x = 0, y = 0, id = 1) => send("Down", x, y, 0, id),
    move: (x: number, y = 0, ms = 16) => send("Move", x, y, ms),
    up: (x: number, y = 0, id = 1) => send("Up", x, y, 0, id),
    step: () => rerender({ shownKey: "b" }),
    thrown: () => result.current.thrown,
  };
}

const home = (x: () => number) => vi.waitFor(() => expect(x()).toBe(0), { timeout: 2_000 });

describe("moving a card about", () => {
  it.each([
    ["quick circles", 80, 8],
    ["slow circles", 80, 30],
    ["wide circles", 160, 12],
  ])("never moves the card further than the finger moved: %s", (_, radius, ms) => {
    const card = stand();
    card.down();
    let was = card.x();
    for (let i = 1; i <= 120; i++) {
      const angle = (i / 40) * 2 * Math.PI;
      const finger = radius * 2 * Math.sin(Math.PI / 40);
      const is = card.move(-radius * Math.sin(angle), radius * (1 - Math.cos(angle)), ms);
      expect(Math.abs(is - was)).toBeLessThanOrEqual(finger);
      was = is;
    }
  });

  it("lets go of the slide once the finger turns back, and does not step from there", async () => {
    const card = stand();
    card.down();
    for (let x = -10; x >= -90; x -= 10) card.move(x);
    card.move(-60);
    await home(card.x);
    expect(card.move(-100)).toBe(0);
    card.up(-100);
    expect(onAdvance).not.toHaveBeenCalled();
  });

  it("stays on its mark under a finger that has rested there, which can still throw it", () => {
    const card = stand();
    card.down();
    card.move(2, 1, 800);
    expect(card.move(-60)).toBe(0);
    card.move(-150);
    card.up(-150);
    expect(onAdvance).toHaveBeenCalledTimes(1);
  });
});

describe("following a throw", () => {
  it("ignores the wobble of a tap, then follows from there", () => {
    const card = stand();
    card.down();
    expect(card.move(-7)).toBe(0);
    expect(card.move(-10)).toBe(0);
    expect(card.move(-60)).toBeCloseTo(-45);
    // A throw that curves is still one throw.
    expect(card.move(-100, 90)).toBeCloseTo(-81);
  });

  it("goes home after a tap caught it halfway there", async () => {
    const card = stand();
    card.down();
    card.move(-10);
    card.move(-40);
    now += 1_000;
    card.up(-40);
    card.down();
    expect(card.x()).not.toBe(0);
    card.up(0);
    await home(card.x);
  });

  it("goes home when two fingers lift one after the other", async () => {
    const card = stand();
    card.down();
    card.move(-10);
    card.move(-40);
    card.down(20, 0, 2);
    card.up(-40);
    expect(card.x()).not.toBe(0);
    card.up(20, 0, 2);
    await home(card.x);
  });

  it("does not carry on with the next card when the arrow key stepped under the finger", () => {
    const card = stand();
    card.down();
    card.move(-10);
    card.move(-30);
    card.step();
    expect(card.move(-80)).toBe(0);
    card.up(-80);
    expect(onAdvance).not.toHaveBeenCalled();
  });

  it("follows the next card at once, while the last one is still on its way out", () => {
    const card = stand();
    card.step();
    card.down();
    card.move(-10);
    expect(card.move(-60)).toBeCloseTo(-45);
  });

  it("says whether a finger sent the card off, and only of that card", () => {
    const card = stand();
    card.down();
    card.move(-10);
    card.move(-80);
    expect(card.thrown()).toBe(false);
    card.up(-80);
    expect(card.thrown()).toBe(true);
    card.step();
    expect(card.thrown()).toBe(false);
  });
});
