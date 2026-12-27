// Plays the opening that a file brings along, on a card nobody has.
import { describe, expect, it } from "vitest";
import { TINY_REEL, TINY_SHOW, buildIntroFile, introParts } from "../build-intro-file";
import { introScene } from "../film";
import { readIntroFile, type IntroFile } from "../intro-file";
import type { Kit } from "../sound";
import { frameAt } from "../timeline";
import type { Act, Scene, Speck } from "../types";
import { trackAt } from "../tracks";
import { OPENINGS, introAct } from ".";

const props: IntroFile["meta"]["props"] = [[240, 420, 60, 48]];
const file = readIntroFile(
  buildIntroFile({
    opening: "reel",
    meta: { ...introParts().header.meta, props },
    reel: TINY_REEL,
  }),
);

function theScene(): Scene {
  const scene = file && introScene(file);
  if (!scene) throw new Error("the made-up film does not read");
  return scene;
}
const { act, ...rest } = theScene();
const at = (t: number) => frameAt(t, { act, ...rest });
const specksAt = (t: number) => {
  const seen: Speck[] = [];
  act.bits?.(t, at(t), (s) => seen.push(s));
  return seen;
};

/** Where in it there is a number that is not finite. */
function oddities(value: unknown, path: string): string[] {
  if (typeof value === "number") return Number.isFinite(value) ? [] : [`${path} is ${value}`];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, v]) => oddities(v, `${path}.${key}`));
}

describe("a track", () => {
  it("stands still before its first moment and after its last", () => {
    expect(trackAt(7, 3)).toBe(7);
    expect(trackAt([1, 10, 2, 20], 0)).toBe(10);
    expect(trackAt([1, 10, 2, 20], 9)).toBe(20);
  });

  it("goes straight from one value to the next", () => {
    const track = [0, 0, 1, 10, 3, 30, 4, 0];
    expect([0.5, 1, 2, 3.5].map((t) => trackAt(track, t))).toEqual([5, 10, 20, 15]);
  });

  it("jumps where two values share a moment", () => {
    const track = [0, 1, 1, 1, 1, 5, 2, 5];
    expect(trackAt(track, 0.999)).toBeCloseTo(1);
    expect(trackAt(track, 1)).toBe(5);
  });
});

describe("the opening", () => {
  it("gives nothing but numbers from the first frame to the last", () => {
    const odd: string[] = [];
    for (let i = -10; i <= 570; i++) {
      const t = i / 60;
      const f = at(t);
      const now = [act.things(t, f), act.spots?.(t), act.open.camera(t), act.open.pool(t)];
      odd.push(...oddities([f, now, specksAt(t)], `at ${t.toFixed(3)}`));
    }
    expect(odd).toEqual([]);
  });

  it("shows each thing in its own time only", () => {
    const shown = (t: number) => act.things(t, at(t)).map((o) => o.prop ?? o.ball);
    expect(shown(0.1)).toEqual([]);
    expect(shown(0.3)).toEqual([0]);
    expect(shown(1)).toEqual([0, "pong"]);
    expect(shown(9)).toEqual([0]);
  });

  it("moves the soft places of a picture, and lets a wave run through one", () => {
    const bends = (t: number) => act.things(t, at(t))[0]?.bend;
    expect(bends(1)).toEqual([
      expect.objectContaining({ by: [6, -2], sway: [1.5, 0.5], way: [0.1, 0], phase: 2 }),
      expect.objectContaining({ by: [0, 0], sway: [0, 0], way: [0, 0], phase: 0 }),
    ]);
    expect(bends(0.6)?.[0]?.by[0]).toBeCloseTo(3);
    expect(bends(9)?.[1]?.by).toEqual([0, 4]);
    expect(act.things(1, at(1))[1]?.bend).toBeUndefined();
  });

  it("throws the same specks every time, and only while they live", () => {
    expect(specksAt(0.9)).toEqual([]);
    expect(specksAt(1.3).length).toBeGreaterThan(0);
    expect(specksAt(1.3)).toEqual(specksAt(1.3));
    expect(specksAt(2.4)).toEqual([]);
  });

  it("shows on its clock what it says", () => {
    const { digits } = act.open;
    expect([-1, 0.5, 1, 8].map((t) => digits?.text(t))).toEqual([
      "00:00",
      "00:00",
      "00:01",
      "00:01",
    ]);
  });

  it("makes every sound it names", () => {
    const made: unknown[] = [];
    const kit: Kit = {
      tone: (from, f0, f1, dur, peak, o) => made.push(["tone", from, f0, f1, dur, peak, o]),
      hiss: (from, dur, peak, f0, f1, o) => made.push(["hiss", from, f0, f1, dur, peak, o]),
    };
    act.open.sound(kit);
    expect(made).toEqual([
      ["tone", 0.2, 200, 90, 0.3, 0.5, expect.objectContaining({ type: "triangle", heavy: true })],
      ["hiss", 1, 1800, 600, 0.1, 0.4, expect.objectContaining({ q: 0.8, wet: 0.4, pan: -0.5 })],
    ]);
  });
});

describe("what a second half brings along behind an opening of the app's own", () => {
  const made = readIntroFile(buildIntroFile({ show: TINY_SHOW }));
  const plain = OPENINGS.headlights(introParts().header.meta);
  function theAct(show = made?.show) {
    const act = made && introAct("headlights", { ...made, show });
    if (!act) throw new Error("the made-up film does not read");
    return act;
  }
  const frame = (t: number) => frameAt(t, { ...rest, act: plain });
  const bitsOf = (act: Act, t: number) => {
    const seen: Speck[] = [];
    act.bits?.(t, frame(t), (s) => seen.push(s));
    return seen;
  };
  const heardOf = (act: Act) => {
    const heard: number[] = [];
    act.open.sound({ tone: (at) => heard.push(at), hiss: (at) => heard.push(at) });
    return heard;
  };

  it("comes on top of what the opening shows and sounds like", () => {
    const own = theAct();
    expect(bitsOf(own, 1)).toEqual(bitsOf(plain, 1));
    expect(bitsOf(own, 5.6).length).toBeGreaterThan(bitsOf(plain, 5.6).length);
    expect(own.spots?.(4)).toEqual([
      ...(plain.spots?.(4) ?? []),
      expect.objectContaining({ x: 360, k: 0.6, color: [1, 0.4, 0.3] }),
    ]);
    expect(heardOf(own)).toEqual([...heardOf(plain), 5]);
  });

  it("is nothing where the film brings nothing", () => {
    const own = theAct({ ...TINY_SHOW, spots: undefined, sprays: undefined, sounds: undefined });
    for (const t of [1, 4, 5.6]) expect(bitsOf(own, t)).toEqual(bitsOf(plain, t));
    expect(heardOf(own)).toEqual(heardOf(plain));
  });

  it("lets paper tumble behind them, never wider than a sheet and never quite gone", () => {
    const sheets = Array.from({ length: 60 }, (_, i) => bitsOf(theAct(), 5 + i / 40)).flat();
    const paper = sheets.filter((s) => s.kind === 6);
    expect(paper.length).toBeGreaterThan(0);
    expect(paper.every((s) => s.behind)).toBe(true);
    const wide = paper.map((s) => s.stretch ?? 0);
    expect(Math.min(...wide)).toBeGreaterThan(0);
    expect(Math.min(...wide)).toBeLessThan(0.3);
    expect(Math.max(...wide)).toBeGreaterThan(0.7);
    expect(Math.max(...wide)).toBeLessThanOrEqual(0.8);
  });
});

it("is no scene when the file did not bring one", () => {
  expect(file && introScene({ ...file, reel: undefined })).toBeNull();
});
