// The film's last frame has to end up exactly on the card: a pixel out and the card jumps.
import { describe, expect, it } from "vitest";
import { landOn, type Box } from "./film-landing";

const FRAME = { w: 390, h: 844 };

/** Where the part of the frame that is still shown ends up on the page. */
function shown(frame: typeof FRAME, from: Box, to: Box): Box {
  const { scale, x, y, clip } = landOn(frame, from, to);
  return {
    x: x + clip.left * scale,
    y: y + clip.top * scale,
    w: (frame.w - clip.left - clip.right) * scale,
    h: (frame.h - clip.top - clip.bottom) * scale,
  };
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
    const at = shown(FRAME, from, to);
    for (const side of ["x", "y", "w", "h"] as const) expect(at[side]).toBeCloseTo(to[side], 6);
    // And never shows more of the frame than the film's card.
    const { clip } = landOn(FRAME, from, to);
    expect(clip.left).toBeGreaterThanOrEqual(from.x - 1e-6);
    expect(clip.top).toBeGreaterThanOrEqual(from.y - 1e-6);
  });

  it("keeps the middle of the art in the middle of the card", () => {
    const from = { x: 23, y: 40, w: 344, h: 520 };
    const to = { x: 55, y: 210, w: 280, h: 392 };
    const { scale, x, y } = landOn(FRAME, from, to);
    expect(x + (from.x + from.w / 2) * scale).toBeCloseTo(to.x + to.w / 2, 6);
    expect(y + (from.y + from.h / 2) * scale).toBeCloseTo(to.y + to.h / 2, 6);
  });
});
