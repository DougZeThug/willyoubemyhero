import { describe, expect, it } from "vitest";
import * as timing from "./timing";
import { knock, landings, ramp, springStep, swell, toss, track, type Spring } from "./timing";

const SPRINGS = Object.entries(timing).filter(
  (entry): entry is [string, Spring] => typeof entry[1] === "object",
);

describe("springs", () => {
  it.each(SPRINGS)("%s starts from rest and ends where it was sent", (_, spring) => {
    expect(springStep(-1, spring)).toBe(0);
    expect(springStep(0, spring)).toBe(0);
    // No jump in speed on the way out, which is what a jerk is.
    expect(springStep(1 / 1000, spring)).toBeLessThan(0.005);
    expect(springStep(3, spring)).toBeCloseTo(1, 2);
  });

  it("never lets a lid swing past shut", () => {
    for (let t = 0; t < 2; t += 0.01) expect(springStep(t, timing.LID)).toBeLessThanOrEqual(1);
  });

  it("chases one target after another without a jump where they meet", () => {
    const at = (t: number) =>
      track(t, 10, [
        [0.1, 100],
        [0.2, -40, timing.BOUNCE],
      ]);
    expect(at(0)).toBe(10);
    for (let t = 0; t < 1; t += 0.001)
      expect(Math.abs(at(t + 0.001) - at(t)), `at ${t}`).toBeLessThan(4);
    expect(at(6)).toBeCloseTo(-40, 1);
  });

  it("knocks to the size it was asked for and dies away", () => {
    let peak = 0;
    for (let t = 0; t < 3; t += 0.001) peak = Math.max(peak, knock(t, 1, 7, timing.BOUNCE));
    expect(peak).toBeCloseTo(7, 1);
    expect(knock(1, 1, 7, timing.BOUNCE)).toBe(0);
    expect(knock(5, 1, 7, timing.BOUNCE)).toBeCloseTo(0, 2);
  });
});

it("ramps and swells between their two moments and nowhere else", () => {
  expect([ramp(0, 1, 2), ramp(1.5, 1, 2), ramp(3, 1, 2)]).toEqual([0, 0.5, 1]);
  expect([swell(0, 1, 2), swell(1.5, 1, 2)]).toEqual([0, 1]);
  expect(swell(3, 1, 2)).toBeCloseTo(0);
});

describe("a throw", () => {
  const up = (t: number) => toss(t, 0.2, 1, 250, [0.13, 0.02]);
  it("goes as high as it was thrown, and lands and hops when it says it does", () => {
    expect(up(0.2)).toBe(0);
    expect(up(0.6)).toBeCloseTo(250);
    const downs = landings(0.2, 1, [0.13, 0.02]);
    expect(downs).toHaveLength(3);
    for (const down of downs) expect(up(down)).toBeCloseTo(0);
    expect(up((downs[0] + downs[1]) / 2)).toBeCloseTo(250 * 0.13);
    expect(up(downs[2] + 1)).toBe(0);
  });
});
