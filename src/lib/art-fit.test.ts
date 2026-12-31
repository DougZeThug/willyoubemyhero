import { describe, expect, it } from "vitest";
import { artCrop, needsRoom, room } from "./art-fit";

const CARD = { w: 5, h: 7 };
const TALL = { w: 1000, h: 1500 };
const WIDE = { w: 1200, h: 1500 };

describe("how a print sits in the card", () => {
  it("shows all of art that is card shaped, trimmed or whole", () => {
    expect(artCrop({ w: 500, h: 700 }, CARD)).toEqual([1, 1, 0, 0]);
    expect(artCrop({ w: 500, h: 700 }, CARD, true)).toEqual([1, 1, 0, 0]);
  });

  it("trims the sides of wide art and the ends of tall art, evenly", () => {
    expect(artCrop({ w: 1000, h: 700 }, CARD)).toEqual([0.5, 1, 0.25, 0]);
    expect(artCrop({ w: 500, h: 1400 }, CARD)).toEqual([1, 0.5, 0, 0.25]);
  });

  it.each([
    ["two by three", TALL, "x"],
    ["four by five", WIDE, "y"],
  ] as const)("keeps every edge of a whole print that is %s inside the card", (_, art, side) => {
    const [sx, sy, ox, oy] = artCrop(art, CARD, true);
    // The print's own 0 and 1, asked for from the card: where its two edges stand in the box.
    const at = (edge: number, s: number, o: number) => (edge - o) / s;
    const ends = [at(0, sx, ox), at(1, sx, ox), at(0, sy, oy), at(1, sy, oy)];
    expect(Math.min(...ends)).toBeGreaterThanOrEqual(-1e-9);
    expect(Math.max(...ends)).toBeLessThanOrEqual(1 + 1e-9);
    // And the strip the page puts beside it ends where the light has the print begin.
    const beside = room(art.w / art.h);
    expect(beside.side).toBe(side);
    expect(beside.share).toBeCloseTo(side === "x" ? at(0, sx, ox) : at(0, sy, oy), 9);
  });

  it("leaves a print alone that is off by a hair, and one nobody has measured", () => {
    expect(needsRoom(1000 / 1400)).toBe(false);
    expect(needsRoom(0.7105)).toBe(false);
    expect(needsRoom(2 / 3)).toBe(true);
    expect(needsRoom(3 / 4)).toBe(true);
    for (const nothing of [0, NaN, Infinity]) expect(needsRoom(nothing)).toBe(false);
  });
});
