import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Pose } from "./pose";

const drawn = vi.hoisted(() => [] as Pose[]);
vi.mock("./rig", () => ({ drawMascot: (_: unknown, pose: Pose) => drawn.push(pose) }));

import { fakePen } from "@/test/fake-stage";
import { CLIPS } from "./clips";
import { Performer } from "./performer";
import { STAGES } from "./stages";

const lids = (pose: Pose) => (pose.left.lid ?? 0) + (pose.right.lid ?? 0);
const last = () => drawn[drawn.length - 1];
let him: Performer;
beforeEach(() => {
  drawn.length = 0;
  him = new Performer(fakePen().pen, STAGES.portrait);
});

/** Runs him at sixty a second and answers with how many frames it took. */
function run(from: number, limit = 1000) {
  for (let i = 0; i < limit; i += 1) if (!him.tick(from + (i * 1000) / 60)) return i;
  throw new Error("he never stopped");
}

describe("Performer", () => {
  it("has nothing to do until it is told", () => {
    expect(him.tick(0)).toBe(false);
    expect(drawn).toHaveLength(0);
  });

  it("starts at the start whenever its first frame comes, and stops at the end", () => {
    him.play("blink");
    expect(run(98_765)).toBeCloseTo(CLIPS.blink.length * 60, -1);
    expect(drawn[0]).toEqual(CLIPS.blink.pose(0));
    expect(last()).toEqual(CLIPS.blink.pose(CLIPS.blink.length));
    expect(him.tick(200_000)).toBe(false);
  });

  it("waits out a stall rather than skipping what happened in it", () => {
    him.play("blink");
    him.tick(0);
    him.tick(16);
    // Two seconds of nothing: longer than the whole clip.
    expect(him.tick(2016)).toBe(true);
    expect(lids(last())).toBeCloseTo(lids(CLIPS.blink.pose((16 + 1000 / 60) / 1000)), 6);
  });

  it("drops a frame without running late", () => {
    him.play("blink");
    him.tick(0);
    him.tick(50);
    expect(last()).toEqual(CLIPS.blink.pose(0.05));
  });

  it("grows a new clip out of the one it interrupts", () => {
    him.play("blink");
    him.tick(0);
    him.tick(60);
    const shut = lids(last());
    expect(shut).toBeGreaterThan(0.5);
    him.play("greet");
    him.tick(76);
    expect(lids(last())).toBeCloseTo(shut, 5);
    him.tick(76 + 100);
    him.tick(76 + 200);
    expect(last()).toEqual(CLIPS.greet.pose(0.2));
  });

  it("puts a hand away when the clip it was up for is cut short", () => {
    him.play("tidy");
    for (let ms = 0; ms <= 1200; ms += 16) him.tick(ms);
    const [up] = last().hands;
    him.play("doubleBlink");
    him.tick(1216);
    // On the first frame it is still where it was, and in front of him.
    expect(last().hands[0]).toMatchObject({ x: up!.x, y: up!.y, front: true });
    him.tick(1216 + 100);
    const [away] = last().hands;
    const home = CLIPS.tidy.pose(0).hands[0]!;
    expect(Math.hypot(away!.x - home.x, away!.y - home.y)).toBeLessThan(60);
    expect(away!.front).toBe(false);
    him.tick(1216 + 160);
    expect(last().hands).toEqual([]);
  });

  it("still puts it away when he is cut short a second time", () => {
    him.play("tidy");
    for (let ms = 0; ms <= 1200; ms += 16) him.tick(ms);
    him.play("doubleBlink");
    him.tick(1216);
    him.tick(1216 + 60);
    const [between] = last().hands;
    him.play("blink");
    him.tick(1292);
    expect(last().hands[0]).toMatchObject({ x: between!.x, y: between!.y });
    him.tick(1292 + 100);
    const home = CLIPS.tidy.pose(0).hands[0]!;
    const [away] = last().hands;
    expect(Math.hypot(away!.x - home.x, away!.y - home.y)).toBeLessThan(60);
    him.tick(1292 + 160);
    expect(last().hands).toEqual([]);
  });

  it("is drawn again as he stood when the canvas is given new dots", () => {
    him.redraw();
    expect(drawn).toHaveLength(0);
    him.stand("peek");
    him.redraw();
    expect(drawn).toEqual([CLIPS.peek.pose(0), CLIPS.peek.pose(0)]);
  });

  it("shows nothing below the edge he stands behind", () => {
    const { pen, calls } = fakePen();
    new Performer(pen, STAGES.corner).stand("snap");
    expect(calls).toContain("clip");
  });
});
