// The share graphic's height budget: the root clips, so overflow cuts the counter off the best
// packs.
import { describe, expect, it } from "vitest";
import {
  CAPTION,
  FOOTER,
  HEADER,
  sharePackWidth,
  SHARE_H,
  SHARE_PER_LINE,
  SHARE_W,
} from "./share-pack-layout";

// From one print kept in to a special day's five, and the line after that.
describe.each([1, 2, 3, 4, 5, 6])("a picture of %i cards", (cards) => {
  const width = sharePackWidth(cards);
  const across = Math.min(cards, SHARE_PER_LINE);
  const lines = Math.ceil(cards / SHARE_PER_LINE);

  it("fits the canvas both ways", () => {
    expect(across * width + (across - 1) * 28 + 64 * 2).toBeLessThanOrEqual(SHARE_W);
    const rows = lines * (width * 1.4 + CAPTION) + (lines - 1) * 28;
    expect(64 * 2 + HEADER + FOOTER + 28 * 2 + rows).toBeLessThanOrEqual(SHARE_H);
  });

  it("has cards somebody can make out on a phone", () => {
    expect(width).toBeGreaterThan(270);
  });
});

describe("the budget", () => {
  it("allows for the two-line names the graphic allows", () => {
    // 12 gap + 2 lines at 1.05 + 4 margin + the label at line-height 1.
    expect(CAPTION).toBeGreaterThanOrEqual(12 + 2 * 30 * 1.05 + 4 + 18);
    // 22 padding + 2 rule + the 44px counter at line-height 1.
    expect(FOOTER).toBeGreaterThanOrEqual(22 + 2 + 44);
  });

  it("pins a day's pack and a special day's", () => {
    expect([sharePackWidth(3), sharePackWidth(5)]).toEqual([298, 279]);
  });
});
