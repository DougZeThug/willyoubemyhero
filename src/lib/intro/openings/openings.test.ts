// Every opening from first frame to last on a card nobody has, looking for a number that is not
// one: a NaN does not fail on the GPU, it only makes something vanish.
import { describe, expect, it } from "vitest";
import { INTRO_OPENINGS, type IntroLook, type IntroMeta, type Rect } from "../intro-file";
import type { Kit } from "../sound";
import { T, frameAt } from "../timeline";
import type { Scene, Speck } from "../types";
import { OPENINGS } from ".";

const IDS = Object.keys(INTRO_OPENINGS) as (keyof typeof INTRO_OPENINGS)[];

function card(pieces: number, extras: boolean): IntroMeta {
  return {
    W: 560,
    H: 800,
    win: [213, 30, 535, 620],
    plate: [72, 22, 604, 604],
    player: [223, 86, 315, 480],
    table: extras ? [171, 414, 406, 249] : undefined,
    props: Array.from({ length: pieces }, (_, i): Rect => [240 + 12 * i, 420 - 9 * i, 60, 48]),
    fx: extras ? [219, 396, 64, 82] : undefined,
    board: { rect: [298, 364, 48, 28], color: [1, 0.27, 0.19] },
    name: [28, 650, 506, 86],
    letters: [
      [60, 660, 100, 730, 0],
      [220, 655, 300, 730, 1],
    ],
  };
}

const LOOK: IntroLook = {
  accent: [0.1, 0.4, 0.5],
  tint: { l: [1, 1, 1], r: [1, 1, 1], c: [1, 1, 1] },
  tone: 0,
  edge: 1,
};

/** Where in it there is a number that is not finite. */
function oddities(value: unknown, path: string): string[] {
  if (typeof value === "number") return Number.isFinite(value) ? [] : [`${path} is ${value}`];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, v]) => oddities(v, `${path}.${key}`));
}

const TIMES = [-1, ...Array.from({ length: Math.ceil(T.end * 60) + 1 }, (_, i) => i / 60), 9.5];

/** Everything one opening gives over the whole film. */
function everything(id: (typeof IDS)[number], extras: boolean) {
  const meta = card(INTRO_OPENINGS[id], extras);
  const act = OPENINGS[id](meta);
  const scene: Scene = { act, look: LOOK, meta };
  const odd: string[] = [];
  const things = new Set<number | string>();

  for (const t of TIMES) {
    const f = frameAt(t, scene);
    const seen: Speck[] = [];
    act.bits?.(t, f, (s) => seen.push(s));
    const now = act.things(t, f);
    // the two shots are asked for on their own: a frame leaves them out after the floodlights
    odd.push(
      ...oddities(
        { f, now, seen, camera: act.open.camera(t), pool: act.open.pool(t) },
        `${id} at ${t.toFixed(3)}`,
      ),
    );
    for (const o of now) things.add(o.prop ?? o.ball ?? "neither");
  }
  return { act, odd, things, meta };
}

describe.each(IDS)("%s", (id) => {
  it.each([
    ["with a table and strokes of its own", true],
    ["on a card with neither", false],
  ])("gives nothing but numbers %s", (_, extras) => {
    expect(everything(id, extras).odd).toEqual([]);
  });

  it("shows only pieces its card has", () => {
    const { things, meta } = everything(id, true);
    for (const prop of things) {
      if (typeof prop === "number") expect(meta.props[prop]).toBeDefined();
      else expect(["fx", "pong", "basket"]).toContain(prop);
    }
    for (let i = 0; i < meta.props.length; i++) expect(things).toContain(i);
  });

  it("is over before the floodlights come on", () => {
    const { open } = everything(id, true).act;
    expect(open.beats.length).toBeGreaterThan(0);
    expect(Math.max(...open.beats)).toBeLessThanOrEqual(open.plip);
    expect(open.plip).toBeLessThan(T.boom[0]);
  });

  it("has a clock that can be read, if it has one", () => {
    const { digits } = everything(id, true).act.open;
    if (!digits) return;
    for (const t of TIMES) expect(digits.text(t)).toMatch(/^[\d:.]{2,8}$/);
    expect(oddities(digits.quad, "quad")).toEqual([]);
  });

  it("makes sounds an audio context will take", () => {
    const { open } = everything(id, true).act;
    const made: { at: number; pitches: number[]; rest: number[]; o: object }[] = [];
    const kit: Kit = {
      tone: (at, f0, f1, dur, peak, o = {}) =>
        made.push({ at, pitches: [f0, f1], rest: [dur, peak], o }),
      hiss: (at, dur, peak, f0, f1, o = {}) =>
        made.push({ at, pitches: [f0, f1], rest: [dur, peak], o }),
    };
    open.sound(kit);
    expect(made.length).toBeGreaterThan(0);
    expect(oddities(made, "sound")).toEqual([]);
    for (const { at, pitches, rest } of made) {
      expect(at).toBeGreaterThanOrEqual(0);
      // an exponential ramp throws on anything at or below nothing
      for (const n of [...pitches, ...rest]) expect(n).toBeGreaterThan(0);
    }
  });
});
