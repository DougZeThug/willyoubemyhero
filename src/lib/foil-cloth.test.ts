// The foil as physics. Nothing here is about how it looks: only that it is the same pack every
// time, that a tear runs one way, and that every part of it ends up off the pack.
import { describe, expect, it } from "vitest";
import { createFoilPack, PACK_ASPECT, stripEnd, type FoilPack } from "./foil-cloth";

const points = (pack: FoilPack, part?: "body" | "strip") =>
  pack.sheets.filter((s) => !part || s.part === part).flatMap((s) => s.rows.flat());
const where = (pack: FoilPack) => points(pack).map(({ x, y, z }) => [x, y, z]);
const run = (pack: FoilPack, seconds: number) => {
  for (let t = 0; t < seconds; t += 1 / 60) pack.step(1 / 60);
};
const highest = (pack: FoilPack, part: "body" | "strip") =>
  Math.max(...points(pack, part).map((p) => p.y));

/** The whole life of a pack, so two of them can be compared. */
function open(seed: string) {
  const pack = createFoilPack(seed);
  pack.pull({ x: 0, y: 0.1, z: 0 });
  for (let f = 0; f <= 1; f += 0.05) {
    pack.tearTo(f);
    run(pack, 0.03);
  }
  pack.throwStrip({ x: 0, y: 1.6, z: 0.9 });
  pack.drop();
  run(pack, 0.4);
  return pack;
}

describe("the foil", () => {
  it("falls the same way for the same pack, and another way for another", () => {
    expect(where(open("pack-a"))).toEqual(where(open("pack-a")));
    expect(where(open("pack-a"))).not.toEqual(where(open("pack-b")));
  });

  it("lies still, the shape of a card, until somebody touches it", () => {
    const pack = createFoilPack("pack-a");
    const before = where(pack);
    run(pack, 1);
    expect(pack.restless).toBe(false);
    where(pack).forEach((p, i) => p.forEach((v, k) => expect(v).toBeCloseTo(before[i][k], 2)));
    const ys = points(pack).map((p) => p.y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(PACK_ASPECT, 2);
  });

  it("only ever tears further, unless it springs shut", () => {
    const pack = createFoilPack("pack-a");
    pack.tearTo(0.4);
    pack.tearTo(0.2);
    expect(pack.front).toBe(0.4);
    pack.tearTo(0.2, true);
    expect(pack.front).toBe(0.2);
    pack.tearTo(7);
    expect(pack.front).toBe(1);
  });

  it("lifts the torn end of the strip and leaves the rest on the pack", () => {
    const pack = createFoilPack("pack-a");
    pack.pull({ x: 0, y: 0, z: 0 });
    pack.tearTo(0.4);
    run(pack, 0.6);
    const strip = points(pack, "strip");
    const loose = strip.filter((p) => p.u < 0.05);
    const held = strip.filter((p) => p.u > 0.6);
    expect(Math.min(...loose.map((p) => p.z))).toBeGreaterThan(0.05);
    expect(Math.max(...held.map((p) => Math.abs(p.y - p.home.y)))).toBeLessThan(0.05);
    expect(stripEnd(0).y).toBeLessThan(stripEnd(0.6).y);
  });

  it("throws the strip off the top, and drops the wrapper off the bottom", () => {
    const pack = createFoilPack("pack-a");
    pack.tearTo(1);
    const top = highest(pack, "strip");
    pack.throwStrip({ x: 0, y: 1.6, z: 0.9 });
    run(pack, 0.15);
    expect(highest(pack, "strip")).toBeGreaterThan(top);
    expect(pack.dropped).toBe(false);
    pack.drop();
    run(pack, 2);
    expect(pack.dropped).toBe(true);
    expect(highest(pack, "body")).toBeLessThan(-PACK_ASPECT);
  });

  it("survives a phone that hands it one frame a second", () => {
    const pack = createFoilPack("pack-a");
    pack.pull({ x: 0.3, y: 0.35, z: 0.15 });
    pack.tearTo(1);
    for (let i = 0; i < 20; i++) pack.step(1);
    expect(where(pack).flat().every(Number.isFinite)).toBe(true);
    expect(Math.max(...where(pack).flat().map(Math.abs))).toBeLessThan(5);
  });
});
