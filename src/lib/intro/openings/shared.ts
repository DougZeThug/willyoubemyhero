// What several openings are made of. Each opening is taken from its own card's picture and ends
// at the floodlights; everything after them is the same for everybody.
import type { IntroMeta } from "../intro-file";
import { clamp, hit, mix, outCubic, ramp, rnd, smooth } from "../timeline";
import type { P, Put, Rect, Shot, Thing, V3 } from "../types";

export const TAU = Math.PI * 2;

/** Thrown from `p` at `t0`, down at `q` at `t1`. */
export function thrown(t: number, t0: number, t1: number, p: P, q: P, g: number): [number, number] {
  const d = t1 - t0;
  const s = t - t0;
  const v = (q[1] - p[1] - 0.5 * g * d * d) / d;
  return [mix(p[0], q[0], s / d), p[1] + v * s + 0.5 * g * s * s];
}

export const middle = (r: Rect): P => [r[0] + r[2] / 2, r[1] + r[3] / 2];

/** How far the front layer stands out at a height; the stage lays it the same way. */
export const onTable = (m: IntroMeta, y: number) => -25 + 0.7 * (y - (m.table?.[1] ?? 430));

/** How far back the ground is at a height. */
export const onGround = (m: IntroMeta, y: number) =>
  -620 + 575 * clamp((y - (m.win[3] - 276)) / 277) ** 1.15;

export const lerp3 = (a: V3, b: V3, k: number): V3 => [
  mix(a[0], b[0], k),
  mix(a[1], b[1], k),
  mix(a[2], b[2], k),
];

type Framing = readonly [fx: number, fy: number, zoom: number, eye: V3];

/** A slow push from one framing to another, over the whole opening. */
export const push =
  (a: Framing, b: Framing, end: number) =>
  (t: number): Shot => {
    const k = smooth(ramp(t, 0, end));
    return {
      fx: mix(a[0], b[0], k),
      fy: mix(a[1], b[1], k),
      zoom: mix(a[2], b[2], k),
      eye: lerp3(a[3], b[3], k),
    };
  };

/** The strokes drawn round a cup or a shoe: there from the moment it strikes. */
export function struck(t: number, m: IntroMeta, at: number, z: number): Thing[] {
  if (!m.fx || t < at) return [];
  const [x, y] = middle(m.fx);
  const scale = 1 + 0.35 * hit(t, at, 0.05);
  return [{ prop: "fx", x, y, z, scale, light: 0.9 * hit(t, at, 0.16) }];
}

type Splash = {
  x: number;
  y: number;
  z: number;
  n: number;
  seed?: number;
  power: number;
  color: V3;
  spread?: number;
  size?: number;
  g?: number;
  life?: number;
};

export function drops(t: number, at: number, put: Put, o: Splash) {
  const { seed = 0, spread = 1.7, size = 2.2, g = 1150, life = 0.7 } = o;
  const s = t - at;
  if (s < 0 || s > life) return;
  for (let i = 0; i < o.n; i++) {
    const r = seed + i;
    const a = (rnd(r) - 0.5) * spread;
    const v = o.power * (0.4 + 0.6 * rnd(r + 40));
    const drag = (1 - Math.exp(-1.6 * s)) / 1.6;
    put({
      x: o.x + Math.sin(a) * v * drag,
      y: o.y - Math.cos(a) * v * drag + 0.5 * g * s * s,
      z: o.z,
      size: (0.5 + rnd(r + 80)) * size,
      color: o.color,
      alpha: 1 - smooth(ramp(s, life * 0.35, life)),
      kind: 3,
    });
  }
}

type Puff = { x: number; y: number; z: number; color: V3; power?: number; seed?: number };

export function dust(t: number, at: number, put: Put, o: Puff) {
  const { x, y, z, color, power = 1, seed = 0 } = o;
  const s = t - at;
  if (s < 0 || s > 0.7) return;
  const k = 1 - smooth(ramp(s, 0.05, 0.7));
  for (let i = 0; i < 9; i++) {
    const side = rnd(seed + i * 3.1) * 2 - 1;
    put({
      x: x + side * 62 * power * outCubic(clamp(s / 0.55)),
      y: y - 26 * power * rnd(seed + i * 5.7) * outCubic(clamp(s / 0.6)),
      z,
      size: (10 + 22 * outCubic(clamp(s / 0.5))) * power,
      color,
      alpha: 0.16 * k,
      kind: 0,
      stretch: 1.5,
    });
  }
  put({
    x,
    y,
    z,
    size: (14 + 70 * outCubic(clamp(s / 0.3))) * power,
    color,
    alpha: 0.14 * hit(s, 0, 0.07),
    kind: 4,
    stretch: 2.6,
  });
}
