import { describe, expect, it } from "vitest";
import { fakePen } from "@/test/fake-stage";
import { CLIPS, type Clip } from "./clips";
import type { Pose } from "./pose";
import { drawMascot } from "./rig";
import { FLASH_AT, STAGES, type ClipName } from "./stages";

const ALL = Object.entries(CLIPS) as [ClipName, Clip][];
/** Twice as fine as the fastest phone screen. */
const FRAME = 1 / 240;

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

  // The photographer is still on his way down when his is over. He is out of sight: see below.
  it.skipIf(name === "snap")("is over when it says it is, with nothing left moving", () => {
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

describe("the paparazzi", () => {
  it("comes from under the edge of the screen and goes back under it, in under a second", () => {
    const { snap } = CLIPS;
    const { floor } = STAGES.corner;
    const top = (t: number) => {
      const { head, crown } = snap.pose(t);
      return Math.min(head.y, crown.y);
    };
    expect(top(0)).toBeGreaterThan(floor);
    expect(top(snap.length)).toBeGreaterThan(floor);
    expect(top(FLASH_AT)).toBeLessThan(floor / 2);
    expect(snap.length).toBeLessThanOrEqual(1);
  });

  it("flashes on the beat the shutter is booked for, and not before", () => {
    // How far through the flash is: nought before it, one once it has gone out.
    const flash = (t: number) => CLIPS.snap.pose(t).camera?.flash;
    expect(flash(FLASH_AT - 0.001)).toBe(0);
    expect(flash(FLASH_AT + 0.02)).toBeGreaterThan(0);
    expect(flash(CLIPS.snap.length)).toBe(1);
  });
});
