// The tear rules and the order of the opening, played by hand: no DOM, no WebGL and no clock.
import { describe, expect, it, vi } from "vitest";
import {
  cardGoal,
  cardLayer,
  createFoilDirector,
  FOIL_AT,
  FOIL_TEAR,
  packKey,
  strokeFront,
  type FoilActor,
} from "./foil-ceremony";
import { createFoilPack } from "./foil-cloth";
import { TEAR } from "./pack";

const WIDTH = 260;
/** One stroke, `share` of a pack wide after the part that is ignored. */
const stroke = (from: number, share: number) =>
  strokeFront({ from, startX: 20, x: 20 + FOIL_TEAR.slop + share * WIDTH, width: WIDTH });

describe("one stroke of the finger", () => {
  it("ignores the first few pixels, so a thumb landing tears nothing", () => {
    expect(strokeFront({ from: 0, startX: 20, x: 20 + FOIL_TEAR.slop, width: WIDTH })).toEqual({
      front: 0,
      commits: false,
    });
    expect(strokeFront({ from: 0, startX: 20, x: 5, width: WIDTH }).front).toBe(0);
  });

  it("carries on from where the last one left the tear", () => {
    expect(stroke(0, 0.2).front).toBeCloseTo(0.2 / TEAR.span);
    expect(stroke(0.3, 0.1).front).toBeCloseTo(0.3 + 0.1 / TEAR.span);
  });

  it("opens the pack at the same place the plain one does", () => {
    const enough = TEAR.threshold * TEAR.span;
    expect(stroke(0, enough - 0.01).commits).toBe(false);
    expect(stroke(0, enough + 0.001).commits).toBe(true);
  });

  it("does not open a half-torn pack for a tap or a nudge", () => {
    for (const from of [0.55, 0.59, TEAR.threshold - 0.01]) {
      for (const share of [0, 0.02, FOIL_TEAR.stroke - 0.01]) {
        const { front, commits } = stroke(from, share);
        expect(commits).toBe(false);
        expect(front).toBeLessThan(TEAR.threshold);
      }
      expect(stroke(from, FOIL_TEAR.stroke + 0.001).commits).toBe(true);
    }
  });

  it("tears nothing on a pack that has no width yet", () => {
    expect(strokeFront({ from: 0.2, startX: 0, x: 300, width: 0 })).toEqual({
      front: 0.2,
      commits: false,
    });
  });
});

describe("which pack this is", () => {
  it("does not change when the picture is signed again", () => {
    const signed = (token: string) => `https://cdn.test/back.webp?token=${token}`;
    expect(packKey("day:me", signed("a"))).toBe(packKey("day:me", signed("b")));
  });

  it("changes with the day, the person and the picture", () => {
    const keys = [
      packKey("day:me", "/a.webp"),
      packKey("day2:me", "/a.webp"),
      packKey("day:you", "/a.webp"),
      packKey("day:me", "/b.webp"),
      packKey("day:me", null),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });
});

function setUp(seed = "pack-a") {
  const log: string[] = [];
  const cloth = createFoilPack(seed);
  const actor: FoilActor = {
    cloth,
    glow: 0,
    throwStrip: () => log.push("strip thrown"),
    drop: () => log.push("wrapper dropped"),
  };
  const onDone = vi.fn(() => log.push("done"));
  const director = createFoilDirector({
    actor,
    seed,
    count: 3,
    onCue: (name) => log.push(name),
    onDone,
  });
  const run = (ms: number) => {
    for (let t = 0; t < ms; t += 10) director.advance(0.01);
  };
  /** A finger that pulls the tear to `front` and lets go. */
  const pullTo = (front: number) => {
    director.hold({ x: 0, y: 0, z: 0 }, front);
    director.hold(null, cloth.front);
  };
  return { log, cloth, actor, director, onDone, run, pullTo };
}

describe("letting go", () => {
  it("springs shut from a tear too short to count", () => {
    const { cloth, pullTo, run } = setUp();
    pullTo(FOIL_TEAR.keeps - 0.01);
    run(400);
    expect(cloth.front).toBe(0);
  });

  it("stays where it got to from any longer one", () => {
    const { cloth, pullTo, run, director } = setUp();
    pullTo(0.4);
    run(2000);
    expect(cloth.front).toBe(0.4);
    // And a finger that comes back does not close it.
    director.hold({ x: 0, y: 0, z: 0 }, 0.1);
    expect(cloth.front).toBe(0.4);
  });

  it("holds just short of open when there is nothing to deal, and opens from there later", () => {
    const { cloth, director, run, log } = setUp();
    director.hold({ x: 0, y: 0, z: 0 }, 0.7);
    director.refuse();
    run(1000);
    expect(cloth.front).toBe(FOIL_TEAR.refused);
    expect(director.at).toBeNull();
    expect(log).toEqual([]);
    expect(stroke(cloth.front, FOIL_TEAR.stroke + 0.001).commits).toBe(true);
  });

  it("hangs straight again when it is refused, though the finger is still down", () => {
    const { cloth, director, run } = setUp();
    director.hold({ x: 0, y: 0.3, z: 0.1 }, 0.7);
    run(500);
    expect(cloth.pose.x).toBeGreaterThan(0.01);
    const pull = vi.spyOn(cloth, "pull");
    director.refuse();
    run(1500);
    expect(pull).toHaveBeenLastCalledWith({ x: 0, y: 0, z: 0 });
    expect(cloth.pose.x).toBeCloseTo(0, 3);
    expect(cloth.pose.y).toBeCloseTo(0, 3);
  });
});

describe("the opening", () => {
  it("plays every part once, in order, and ends once", () => {
    const { log, director, onDone, run } = setUp();
    director.commit(2);
    run(FOIL_AT.done - 100);
    expect(onDone).not.toHaveBeenCalled();
    run(1000);
    expect(log).toEqual([
      "tearRip",
      "packOpen",
      "strip thrown",
      "packBurst",
      "wrapper dropped",
      "deckGather",
      "done",
    ]);
    director.commit(2);
    run(5000);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("finishes the rip from wherever it had got to, never backwards", () => {
    const { cloth, director, pullTo } = setUp();
    pullTo(0.6);
    director.commit(3);
    let last = cloth.front;
    for (let t = 0; t < FOIL_AT.parted + 20; t += 10) {
      director.advance(0.01);
      expect(cloth.front).toBeGreaterThanOrEqual(last);
      last = cloth.front;
    }
    expect(last).toBe(1);
  });

  it("still ends when the frames are slow", () => {
    const { director, onDone } = setUp();
    director.commit(2);
    for (let i = 0; i < 14; i++) director.advance(0.25);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("leaves the deck where its last goal is, the front card square", () => {
    const { director, run } = setUp();
    director.commit(2);
    run(FOIL_AT.done);
    director.cards.forEach((card, i) => {
      const goal = cardGoal(i, 3, FOIL_AT.done);
      expect(card.x).toBeCloseTo(goal.x, 1);
      expect(card.y).toBeCloseTo(goal.y, 1);
      expect(card.w).toBeCloseTo(goal.w, 1);
    });
    expect(Math.abs(director.cards[0].rotate)).toBeLessThan(0.5);
  });

  it("moves the cards the same way for the same pack", () => {
    const flight = (seed: string) => {
      const { director, run } = setUp(seed);
      director.commit(2);
      run(FOIL_AT.fan + 300);
      return director.cards.map(({ x, y, w, rotate }) => [x, y, w, rotate]);
    };
    expect(flight("pack-a")).toEqual(flight("pack-a"));
    expect(flight("pack-a")).not.toEqual(flight("pack-b"));
  });
});

describe("the fan", () => {
  it("is topped by its middle card, and the deck by its first", () => {
    const top = (ms: number) => {
      const layers = [0, 1, 2].map((i) => cardLayer(i, 3, ms));
      return layers.indexOf(Math.max(...layers));
    };
    expect(top(FOIL_AT.rise)).toBe(0);
    expect(top(FOIL_AT.fan)).toBe(1);
    expect(top(FOIL_AT.gather)).toBe(0);
  });

  it("puts a single card in the middle rather than nowhere", () => {
    const goal = cardGoal(0, 1, FOIL_AT.fan);
    expect(goal.x).toBe(0);
    expect(goal.rotate).toBe(0);
  });
});
