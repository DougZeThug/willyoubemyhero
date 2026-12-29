// The film's last frame has to end up exactly on the card: a pixel out and the card jumps.
import { describe, expect, it } from "vitest";
import { LIGHT_SOLID, landOn, swell, type Box } from "./film-landing";

/** Where the part of the frame that stays ends up on the page. */
function shown(from: Box, to: Box): Box {
  const { scale, x, y, keep } = landOn(from, to);
  return { x: x + keep.x * scale, y: y + keep.y * scale, w: keep.w * scale, h: keep.h * scale };
}

describe("a film landing on its card", () => {
  it.each<[string, Box, Box]>([
    ["the same shape, smaller", { x: 23, y: 60, w: 344, h: 481.6 }, { x: 35, y: 150, w: 320, h: 448 }], // prettier-ignore
    [
      "art taller than the card",
      { x: 23, y: 40, w: 344, h: 520 },
      { x: 55, y: 210, w: 280, h: 392 },
    ],
    [
      "art wider than the card",
      { x: 23, y: 90, w: 344, h: 440 },
      { x: 55, y: 210, w: 280, h: 392 },
    ],
    ["a card larger than the film's", { x: 95, y: 40, w: 200, h: 280 }, { x: 35, y: 150, w: 320, h: 448 }], // prettier-ignore
  ])("covers it, and nothing else: %s", (_, from, to) => {
    const at = shown(from, to);
    for (const side of ["x", "y", "w", "h"] as const) expect(at[side]).toBeCloseTo(to[side], 6);
    // And never shows more of the frame than the film's card.
    const { keep } = landOn(from, to);
    expect(keep.x).toBeGreaterThanOrEqual(from.x - 1e-6);
    expect(keep.y).toBeGreaterThanOrEqual(from.y - 1e-6);
  });

  it("keeps the middle of the art in the middle of the card", () => {
    const from = { x: 23, y: 40, w: 344, h: 520 };
    const to = { x: 55, y: 210, w: 280, h: 392 };
    const { scale, x, y } = landOn(from, to);
    expect(x + (from.x + from.w / 2) * scale).toBeCloseTo(to.x + to.w / 2, 6);
    expect(y + (from.y + from.h / 2) * scale).toBeCloseTo(to.y + to.h / 2, 6);
  });
});

describe("the light a film comes up out of", () => {
  const FRAME = { w: 390, h: 844 };

  it.each<[string, Box]>([
    ["low on the screen", { x: 55, y: 400, w: 280, h: 392 }],
    ["high and to one side", { x: 0, y: 20, w: 150, h: 210 }],
    ["in the middle", { x: 55, y: 226, w: 280, h: 392 }],
  ])("starts at the card and leaves no corner of the screen out: %s", (_, card) => {
    const { x, y, from, to } = swell(FRAME, card);
    expect([x, y]).toEqual([card.x + card.w / 2, card.y + card.h / 2]);
    expect(from).toBeLessThan(to);
    for (const [cx, cy] of [
      [0, 0],
      [FRAME.w, 0],
      [0, FRAME.h],
      [FRAME.w, FRAME.h],
    ] as const)
      expect(Math.hypot(cx - x, cy - y)).toBeLessThanOrEqual((to / 2) * LIGHT_SOLID + 1e-6);
  });
});
