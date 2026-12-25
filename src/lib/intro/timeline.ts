import type { Beats } from "./show-script";
import type { Opening, P, Scene, V3 } from "./types";

// What happens when, in seconds. The picture, the sound and the particles all read this one
// table, so a beat moved here moves everywhere. Each opening ends before `boom`.
export const T = {
  boom: [2.72, 3.08, 3.44], // floodlights: left, right, all of them
  step: [3.44, 5.2], // the player comes forward
  flick: 4.88, // what they throw, flip or strike sets off
  name: [5.2, 5.56], // first name, last name
  close: [7.15, 8.3], // the card closes round them
  pieces: { edge: 7.72, column: 7.86, tag: 7.98, crest: 8.1, plate: 8.22 },
  stamp: 8.56, // the name drops into the nameplate
  sweep: [8.66, 9.5],
  end: 9.3, // the live card takes over
} as const;
/** The part of it that a film can have at moments of its own. */
export const BEATS: Beats = {
  names: T.name,
  close: T.close,
  stamp: T.stamp,
  sweep: T.sweep,
  end: T.end,
};
/** The last picture of a film, the one that stays, is drawn as of this long after its end. */
export const AT_REST = 0.2;

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const smooth = (k: number) => k * k * (3 - 2 * k);
export const ramp = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
export const outCubic = (k: number) => 1 - (1 - k) ** 3;
export const inCubic = (k: number) => k * k * k;
export const inOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
/** Struck at `at`, then dying away; `half` is how long until half is left. */
export const hit = (t: number, at: number, half: number) => (t < at ? 0 : 2 ** (-(t - at) / half));
/** The same number for the same seed, so any moment can be drawn on its own. */
export const rnd = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** The item at `i`, where the caller knows there is one: better a throw than NaN sent to the GPU. */
export function nth<X>(list: readonly X[], i: number): X {
  const found = list[i];
  if (found === undefined) throw new RangeError(`nothing at ${i} of ${list.length}`);
  return found;
}

/** Which of these moments was the last to pass, or -1 before the first. */
export function lastPassed(moments: readonly number[], t: number): number {
  let i = moments.length - 1;
  while (i >= 0 && !(t >= nth(moments, i))) i--;
  return i;
}

export type Frame = Omit<ReturnType<typeof frameAt>, keyof Manner> & Manner;

/** A floodlight coming on: a hard strike, a short stutter, then steady. */
function lamp(t: number, at: number) {
  if (t < at) return 0;
  const s = t - at;
  const stutter = s < 0.12 ? (s < 0.045 ? 1 : s < 0.075 ? 0.35 : 0.9) : 1;
  return stutter * (1 + 1.1 * hit(t, at, 0.11));
}

/** The string lights and the one pool of light an opening is played in. */
function stringLights(t: number, open: Opening, opening: boolean) {
  // They go down when it starts, and come back a few at a time with every beat.
  const house = t < 0 ? 1 : 1 - smooth(ramp(t, 0, 0.32));
  const lights = 1 - smooth(ramp(t, open.plip + 0.02, open.plip + 0.16));
  const lit = open.beats.reduce((s, at) => s + +(t >= at), 0) / open.beats.length;
  const strings = opening
    ? Math.max(house, lights * (0.12 + 0.88 * lit))
    : ramp(t, T.boom[2], T.boom[2] + 0.5);
  const knock = Math.max(...open.beats.map((at) => hit(t, at, 0.09)));
  return { house, lights, strings, knock };
}

/** How far along the player is, and how near. */
function approach(t: number) {
  // They walk, then in the last third they are suddenly close.
  const walk = ramp(t, T.step[0], T.step[1]);
  const near =
    0.42 * smooth(clamp(walk / 0.72)) + 0.58 * inCubic(ramp(t, T.step[1] - 0.72, T.step[1]));
  return { walk, near, drift: ramp(t, T.name[0], T.close[0]) };
}

function shaking(t: number, open: Opening, opening: boolean, slam: number) {
  const rumble = Math.max(...T.boom.map((at, i) => hit(t, at, 0.07) * (i === 2 ? 1 : 0.55)));
  const thud = hit(t, T.stamp, 0.05) * 0.7;
  const early = opening
    ? Math.max(0, ...(open.thuds ?? []).map(([at, k]) => hit(t, at, 0.06) * k))
    : 0;
  return slam * 9 + rumble * 5 + thud * 6 + early * 8;
}

/** The shot from the floodlights on. */
function mainShot({ look }: Scene, dx: number, at: ReturnType<typeof approach>) {
  const { walk, near, drift } = at;
  const wide = look.zoom ?? 1;
  // Someone who stays put is walked up to instead.
  const come = look.stays ? mix(0.7, 1, near) : 1;
  const [aimX, aimY] = look.aim ?? [0, 0];
  const eye: V3 = [
    dx + mix(mix(300, 372, walk), 318, smooth(drift)),
    mix(470, 430, near),
    mix(2300, 900, near),
  ];
  return {
    fx: dx + mix(352, 344, near) + 8 * drift + aimX,
    fy: mix(322, 306, near) + aimY,
    zoom: (mix(0.98, 1.0, near) + 0.03 * drift) * wide * come,
    eye,
  };
}

/** What a film's own second half can have otherwise; every other film has it like this. */
export type Manner = {
  /** How far the left and the right beam are swung, in radians. */
  tilt: readonly [number, number];
  ambientColor: Triple;
  keyLight: { k: number; color: Triple; from: Triple; way: Triple; round?: Triple };
  figure: Stance & { real: number };
  /** Left, top, right, bottom of what the dark leaves free, how soft, how round. */
  iris?: readonly [number, number, number, number, number, number];
  vig: number;
  flashColor: Triple;
  /** One colour for the whole world, and how much of it. */
  grade: readonly [number, number, number, number];
  lines: number;
  warp: readonly [number, number];
};
type Triple = readonly [number, number, number];
type Stance = { turn: number; sx: number; sy: number; alpha: number; shade: number; pivot: P };
const UPRIGHT: Stance = { turn: 0, sx: 1, sy: 1, alpha: 1, shade: 1, pivot: [0, 0] };
const AS_EVER: Omit<Manner, "vig" | "figure"> = {
  tilt: [0, 0],
  ambientColor: [0.8, 0.95, 1.15],
  // rises from the hand to the face, a little from the left
  keyLight: { k: 1, color: [1, 0.97, 0.92], from: [-0.42, -0.38, 0.82], way: [0, -1, 1] },
  flashColor: [0.86, 0.97, 1],
  grade: [1, 1, 1, 0],
  lines: 0,
  warp: [1, 1],
};

/** Whether the player is there at all, and how far from home. */
function whereabouts(
  t: number,
  scene: Scene,
  opening: boolean,
  show: number,
  near: number,
  walk: number,
) {
  const { open, enter } = scene.act;
  const on = !opening || !!scene.look.stays || !!open.withPlayer;
  if (opening) return { on, at: open.withPlayer?.(t) ?? ([0, 0, 0] satisfies V3) };
  const [x, y, z] = enter?.(near, walk) ?? [0, 20 * (1 - near), mix(-560, 45, near)];
  const at: V3 = [x * show, y * show, z * show];
  return { on, at };
}

/** Everything the stage draws at time `t`. Pure, so a tap to skip or a scrub is just another `t`. */
export function frameAt(t: number, scene: Scene) {
  const { open } = scene.act;
  const { win } = scene.meta;
  const dx = (win[0] + win[2]) / 2 - 356;
  const closing = inOut(ramp(t, T.close[0], T.close[1]));
  const show = 1 - closing;
  const opening = t < T.boom[0] - 0.02;
  const { house, lights, strings, knock } = stringLights(t, open, opening);
  const coming = approach(t);
  const { walk, near, drift } = coming;

  const lampL = lamp(t, T.boom[0]);
  const lampR = lamp(t, T.boom[1]);
  const lampC = lamp(t, T.boom[2]);

  const slam = Math.max(hit(t, T.name[0], 0.07), hit(t, T.name[1], 0.09) * 1.25);
  const shake = shaking(t, open, opening, slam);
  const shot = opening ? open.camera(t) : mainShot(scene, dx, coming);
  const pool = open.pool(t);
  const real = smooth(ramp(t, T.close[0] + 0.25, T.close[1] + 0.1));

  return {
    ...AS_EVER,
    vig: 0.62 * (1 - closing),
    t,
    dx,
    closing,
    show,
    near,
    opening,
    camera: {
      ...shot,
      jx: shake * Math.sin(t * 91) * (1 - 0.5 * closing),
      jy: shake * Math.cos(t * 113 + 1),
      roll: slam * 0.012 * Math.sin(t * 60),
    },
    strings,
    ambient: opening
      ? 0.028 + 0.05 * strings + 0.03 * knock + (open.withPlayer ? 0.02 : 0.16) * house
      : 0.012 + 0.13 * clamp(lampC),
    pool: {
      ...pool,
      k: opening
        ? (pool.k ?? 1) *
          lights *
          (0.85 + 0.5 * knock) *
          Math.max(smooth(ramp(t, 0.2, 0.46)), house * 0.45)
        : 0,
    },
    lights,
    glow: hit(t, open.plip, 0.05) * 1.6 * +(t > open.plip),
    lampL: lampL * mix(1, 0.8, drift) * show,
    lampR: lampR * mix(1, 0.8, drift) * show,
    lampC: lampC * mix(1, 0.62, drift) * show,
    board: scoreboard(t) * show,
    // The front light climbs from the hand to the face.
    key: smooth(ramp(t, T.boom[2] + 0.12, T.step[1] - 0.25)),
    pop: slam,
    player: whereabouts(t, scene, opening, show, near, walk),
    // Thick while they are a shape in it, thin once there is a face to see.
    smoke:
      (opening
        ? 0.16 * lights
        : (0.35 + 0.65 * clamp(lampL)) *
          mix(1, 0.34, smooth(ramp(t, T.boom[2] + 0.1, T.step[1] - 0.6)))) * show,
    real,
    figure: { ...UPRIGHT, real },
    blur: opening ? blurAt(open, t) : mix(0.75, 0.28, near) * show,
    flick: t < T.flick ? 0 : outCubic(ramp(t, T.flick, T.name[0])),
    flash: Math.min(
      0.75,
      hit(t, T.boom[2], 0.05) * 0.5 +
        hit(t, T.name[0], 0.035) * 0.34 +
        hit(t, T.name[1], 0.03) * 0.26,
    ),
    grain: mix(0.075, 0.0, closing),
    sweep: ramp(t, T.sweep[0], T.sweep[1]),
    printed: ramp(t, T.stamp - 0.02, T.stamp + 0.1),
  };
}

const blurAt = ({ blur = 1 }: Opening, t: number) => (typeof blur === "number" ? blur : blur(t));

/** Dark, then flickering, then on. */
function scoreboard(t: number) {
  if (t < T.boom[2]) return 0;
  return t < T.boom[2] + 0.4 ? +(rnd(Math.floor(t * 24)) > 0.35) : 1;
}
