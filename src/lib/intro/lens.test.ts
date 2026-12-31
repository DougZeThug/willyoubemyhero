import { describe, expect, it } from "vitest";
import { aim, createLens, depthOf, placeSides, throughEye, type Lens } from "./lens";
import type { IntroMeta, Rect } from "./intro-file";
import type { Frame } from "./timeline";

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

describe("where the camera points", () => {
  const card = { x: 24, y: 160, w: 364, h: 510 };
  const camera = { fx: 200, fy: 300, zoom: 0.4, roll: 0.2, jx: 0, jy: 0, eye: [350, 430, 1500] };
  const seen = (whole: boolean | undefined, closing: number, rest = card) => {
    const lens: Lens = { ...createLens(), w: 412, h: 892, card, rest };
    aim(lens, { camera, closing } as unknown as Frame, { W: 700, H: 980, whole } as IntroMeta);
    return { middle: lens.view.slice(0, 2), zoom: lens.view[2], screen: lens.screen.slice(0, 2) };
  };
  const atTheCard = { middle: [350, 490], zoom: 0.52, screen: [206, 415] };

  it("goes where the film says until the card closes", () => {
    expect(seen(undefined, 0)).not.toEqual(atTheCard);
    expect(seen(undefined, 1).zoom).toBeCloseTo(atTheCard.zoom);
  });

  it("never leaves the card's place in a film shot for it", () => {
    for (const closing of [0, 0.4, 1]) {
      const { middle, zoom, screen } = seen(true, closing);
      expect(middle).toEqual(atTheCard.middle);
      expect(zoom).toBeCloseTo(atTheCard.zoom);
      expect(screen).toEqual(atTheCard.screen);
    }
  });

  it("comes down where there is room for it, over what stands under the card", () => {
    const rest = { x: 66, y: 20, w: 280, h: 392 };
    const atRest = { zoom: 0.4, screen: [206, 216] };
    for (const whole of [true, undefined]) {
      expect(seen(whole, 1, rest).zoom).toBeCloseTo(atRest.zoom);
      expect(seen(whole, 1, rest).screen).toEqual(atRest.screen);
      // Until then it has the whole screen, and nobody can tell.
      expect(seen(whole, 0, rest)).toEqual(seen(whole, 0));
    }
    // And on the way it is between the two.
    const { zoom = 0, screen } = seen(true, 0.5, rest);
    expect(zoom).toBeGreaterThan(atRest.zoom);
    expect(zoom).toBeLessThan(atTheCard.zoom);
    expect(screen[1]).toBeCloseTo((216 + 415) / 2);
  });
});

describe("how far the place is seen", () => {
  const sides = (over: Partial<IntroMeta>) => placeSides({ props: [], ...over } as IntroMeta);
  const SHOT: Rect = [-57, -514, 814, 2008];

  it("ends with the shot in a film that is one, or it would stand beside it on a wide screen", () => {
    expect(sides({ whole: true, props: [SHOT] })).toEqual([-57, 757]);
  });

  it("is all there is of it in every other film", () => {
    const [left, right] = sides({ props: [SHOT] });
    expect(left).toBeLessThan(-1e4);
    expect(right).toBeGreaterThan(1e4);
    expect(sides({ whole: true })).toEqual([left, right]);
  });
});
