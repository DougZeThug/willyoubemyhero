import { describe, expect, it } from "vitest";
import type { Rect } from "./intro-file";
import { createLens, depthOf, throughEye, type Lens } from "./lens";

const SOMEONE: Rect = [180, 60, 340, 640];
const from = (x: number, y: number, z = 1500): Lens => ({ ...createLens(), eye: [x, y, z] });

/** How far a hand that comes `reach` forward is seen beside the place it was painted over. */
function slide(lens: Lens, z: number, reach: number) {
  const at = [SOMEONE[0] + SOMEONE[2] / 2, SOMEONE[1] + SOMEONE[3] * 0.4] as const;
  const [nearX, nearY] = throughEye(lens, ...at, z + reach);
  const [farX, farY] = throughEye(lens, ...at, z);
  return Math.hypot(nearX - farX, nearY - farY);
}

describe("how deep someone is drawn", () => {
  it("is all of it from where the card was painted", () => {
    expect(depthOf(createLens(), SOMEONE, -60, 150)).toBe(1);
  });

  it("is all of it while the eye has only moved a little", () => {
    expect(depthOf(from(370, 440), SOMEONE, -60, 150)).toBe(1);
  });

  it("shrinks as the eye goes further, to every side", () => {
    const near = depthOf(from(600, 430), SOMEONE, -60, 150);
    const far = depthOf(from(900, 430), SOMEONE, -60, 150);
    expect(near).toBeLessThan(1);
    expect(far).toBeLessThan(near);
    expect(far).toBeGreaterThan(0);
    expect(depthOf(from(350, 1100), SOMEONE, -60, 150)).toBeLessThan(1);
  });

  it("keeps a held out hand beside the body it was painted over", () => {
    const lens = from(900, 800, 900);
    expect(slide(lens, -60, 150)).toBeGreaterThan(40);
    expect(slide(lens, -60, 150 * depthOf(lens, SOMEONE, -60, 150))).toBeLessThan(10);
  });
});
