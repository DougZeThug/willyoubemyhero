import { describe, expect, it } from "vitest";
import { fakePen, highestInk } from "@/test/fake-stage";
import { CLIPS, type Clip } from "./clips";
import type { Pose } from "./pose";
import { drawMascot } from "./rig";
import { FLASH_AT, STAGES, type ClipName } from "./stages";

const ALL = Object.entries(CLIPS) as [ClipName, Clip][];
/** Twice as fine as the fastest phone screen. */
const FRAME = 1 / 240;

/** The ones he comes up for and goes away after, and what he stands behind. */
const VISITS = [
  ["snap", "corner"],
  ["swap", "corner"],
  ["streak", "figure"],
] as const;
const LEAVES = new Set<ClipName>(VISITS.map(([name]) => name));
const inkAt = (name: ClipName, t: number) =>
  highestInk((pen) => drawMascot(pen, CLIPS[name].pose(t)));

/** Every number in a pose, by where it is. */
function numbers(value: unknown, path = "", out = new Map<string, number>()) {
  if (typeof value === "number") out.set(path, value);
  else if (value && typeof value === "object")
    for (const [key, child] of Object.entries(value)) numbers(child, `${path}.${key}`, out);
  return out;
}

function* frames(clip: Clip): Generator<[number, Pose]> {
  for (let t = 0; t <= clip.length; t += FRAME) yield [t, clip.pose(t)];
}

describe.each(ALL)("%s", (name, clip) => {
  it("never jumps: nothing on him moves further in one frame than a hand can", () => {
    let last: Map<string, number> | null = null;
    for (const [t, pose] of frames(clip)) {
      const now = numbers(pose);
      for (const [path, value] of now) {
        expect(value, `${path} at ${t}`).not.toBeNaN();
        const before = last?.get(path);
        // His space is a thousand across, so this is a tenth of him in a two hundred and
        // fortieth of a second. Everything that is not a place is far smaller than that.
        if (before !== undefined)
          expect(Math.abs(value - before), `${path} at ${t.toFixed(3)}`).toBeLessThan(60);
      }
      last = now;
    }
  });

  // Whoever leaves is still on his way down when his is over. He is out of sight: see below.
  it.skipIf(LEAVES.has(name))("is over when it says it is, with nothing left moving", () => {
    const end = numbers(clip.pose(clip.length));
    for (const [path, value] of numbers(clip.pose(clip.length + 2))) {
      const far = Math.abs(value - (end.get(path) ?? NaN));
      // Half a unit is a fortieth of a dot in the masthead. Turns and scales are finer.
      expect(far, path).toBeLessThan(/\.(x|y|arm|0|1)$/.test(path) ? 1 : 0.02);
    }
  });

  it("can be drawn at every moment of it", () => {
    const { pen, numbers: drawn, calls } = fakePen();
    for (let t = 0; t <= clip.length; t += 1 / 30) drawMascot(pen, clip.pose(t));
    expect(calls).toContain("fill");
    expect(drawn.every(Number.isFinite), name).toBe(true);
  });
});

it.each(["blink", "doubleBlink", "tidy", "greet"] as const)(
  "%s starts and ends as the masthead's own picture, so the next can start from it",
  (name) => {
    const rest = numbers(CLIPS.blink.pose(0));
    for (const t of [0, CLIPS[name].length]) {
      const pose = numbers(CLIPS[name].pose(t));
      for (const [path, value] of rest) {
        if (path.startsWith(".hands")) continue;
        expect(Math.abs((pose.get(path) ?? NaN) - value), `${path} at ${t}`).toBeLessThan(1);
      }
    }
  },
);

it.each(VISITS)("%s comes from under the edge he stands behind, and goes back", (name, stage) => {
  const { floor } = STAGES[stage];
  // All of him, crown and cards and all: he is drawn standing there before he moves.
  expect(inkAt(name, 0)).toBeGreaterThan(floor);
  expect(inkAt(name, CLIPS[name].length)).toBeGreaterThan(floor);
  expect(inkAt(name, CLIPS[name].length / 2)).toBeLessThan(floor / 2);
});

it.each([
  ["fan", "dealer"],
  ["swap", "corner"],
  ["streak", "figure"],
] as const)("%s throws nothing out of the top of the space he is given", (name, stage) => {
  for (let t = 0; t <= CLIPS[name].length; t += 1 / 60) {
    expect(inkAt(name, t), `at ${t.toFixed(2)}`).toBeGreaterThan(STAGES[stage].y);
  }
});

describe("the collector", () => {
  const { fan } = CLIPS;
  const spread = (t: number) => {
    const turns = (fan.pose(t).cards ?? []).map((card) => card.turn);
    return Math.max(...turns) - Math.min(...turns);
  };

  it("ends holding his cards exactly as his picture does, which is how he began", () => {
    const rest = numbers(fan.pose(0));
    for (const [path, value] of numbers(fan.pose(fan.length))) {
      // How far across the light has gone: not there yet, or gone past. Neither can be seen.
      if (path.endsWith(".gleam")) continue;
      expect(Math.abs(value - (rest.get(path) ?? NaN)), path).toBeLessThan(1);
    }
  });

  it("squares them up, throws them open wider than before, and raises one eyebrow", () => {
    expect(spread(0.6)).toBeLessThan(0.15);
    expect(spread(1.6)).toBeGreaterThan(spread(0) * 1.8);
    const { left, right } = fan.pose(1.6);
    expect(right.brow).toBeGreaterThan(0.9);
    expect(left.brow).toBeLessThan(0.1);
    // Both on you, and not on his cards or off to the side.
    expect([left.look, right.look]).toEqual([expect.closeTo(0, 1), expect.closeTo(0, 1)]);
  });
});

describe("the trade", () => {
  const card = (print: string, t: number) =>
    CLIPS.swap.pose(t).cards?.find((one) => one.print === print) ?? { x: NaN, y: NaN };

  it("has two cards change places, and nods with both of them caught", () => {
    const middle = 512;
    expect(card("star", 0.4).x).toBeLessThan(middle);
    expect(card("crown", 0.4).x).toBeGreaterThan(middle);
    // One over his head and one under his chin, so they never go through each other.
    expect(card("crown", 0.85).y - card("star", 0.85).y).toBeGreaterThan(300);
    expect(card("star", 1.5).x).toBeGreaterThan(middle);
    expect(card("crown", 1.5).x).toBeLessThan(middle);
    const chin = (t: number) => CLIPS.swap.pose(t).head.y;
    expect(chin(1.51) - chin(1.3)).toBeGreaterThan(15);
    expect(CLIPS.swap.pose(1.51).left.squeeze).toBeGreaterThan(0.9);
  });
});

describe("the streak", () => {
  const above = (t: number) => {
    const { head, crown } = CLIPS.streak.pose(t);
    return Math.hypot(crown.x - head.x, crown.y - head.y);
  };

  it("lifts his crown clean off, turns it once, and puts it back as it was", () => {
    const worn = above(0);
    expect(above(0.5)).toBeGreaterThan(worn + 150);
    expect(above(1.15)).toBeLessThan(worn);
    const { streak } = CLIPS;
    expect(streak.pose(1.15).crown.turn - streak.pose(0).crown.turn).toBeCloseTo(Math.PI * 2, 1);
  });
});

describe("the paparazzi", () => {
  it("is up, has his picture and is gone in under a second", () => {
    expect(inkAt("snap", FLASH_AT)).toBeLessThan(STAGES.corner.floor / 2);
    expect(CLIPS.snap.length).toBeLessThanOrEqual(1);
  });

  it("flashes on the beat the shutter is booked for, and not before", () => {
    // How far through the flash is: nought before it, one once it has gone out.
    const flash = (t: number) => CLIPS.snap.pose(t).camera?.flash;
    expect(flash(FLASH_AT - 0.001)).toBe(0);
    expect(flash(FLASH_AT + 0.02)).toBeGreaterThan(0);
    expect(flash(CLIPS.snap.length)).toBe(1);
  });
});
