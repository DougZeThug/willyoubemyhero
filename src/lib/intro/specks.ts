// What flashes in the crowd and what flies off the letters. Both are worked out from the moment
// alone, so any frame can be drawn on its own.
import type { IntroLook, IntroMeta } from "./intro-file";
import { onScreen, throughEye, type Lens } from "./lens";
import { nameLines } from "./letters";
import { T, clamp, hit, mix, nth, rnd, type Frame } from "./timeline";
import type { Speck } from "./types";

/** A speck where it is on the screen, in CSS pixels. */
export type Bit = Omit<Speck, "z">;

const SPOTS = [
  [205, 168],
  [252, 196],
  [548, 214],
  [212, 150],
  [566, 190],
  [150, 210],
  [120, 170],
  [600, 230],
  [236, 172],
  [526, 205],
  [172, 188],
  [585, 175],
] as const;

export function cameraFlashes(f: Frame, { crowd, quiet }: IntroLook, lens: Lens): Bit[] {
  const out: Bit[] = [];
  if (quiet || f.t < T.boom[2] || f.closing > 0.6) return out;
  for (let i = 0; i < 34; i++) {
    const after =
      i < 20
        ? i * 0.09 + rnd(i) * 0.08
        : T.name[0] - T.boom[2] - 0.15 + (i - 20) * 0.12 + rnd(i) * 0.1;
    const k = hit(f.t, T.boom[2] + 0.18 + after, 0.05);
    if (k < 0.02) continue;
    const [sx, sy] = nth(SPOTS, Math.floor(rnd(i * 9.1) * SPOTS.length));
    // the spots are one card's own; every other has its crowd at another height
    const ax = crowd ? sx + f.dx : sx;
    const ay = crowd ? mix(crowd[0], crowd[1], rnd(i * 4.3)) : sy;
    const [qx, qy] = throughEye(lens, ax + rnd(i * 3) * 14, ay + rnd(i * 5) * 16, -600);
    const [x, y] = onScreen(lens, qx, qy);
    const zoom = lens.view[2];
    out.push(
      { x, y, size: 44 * zoom * k ** 0.4, color: [0.9, 0.97, 1], alpha: k * 1.5, kind: 1 },
      { x, y, size: 30 * zoom, color: [0.7, 0.9, 1], alpha: k * 0.5, kind: 0 },
    );
  }
  return out;
}

type Burst = {
  at: number;
  x0: number;
  x1: number;
  y: number;
  count: number;
  seed: number;
  power: number;
};

function burst(t: number, { at, x0, x1, y, count, seed, power }: Burst): Bit[] {
  const out: Bit[] = [];
  const s = t - at;
  if (s < 0 || s > 0.9) return out;
  for (let i = 0; i < count; i++) {
    const r = seed + i * 1.7;
    const u = rnd(r);
    const side = u * 2 - 1;
    const vx = side * power * (0.5 + rnd(r + 2)) + (rnd(r + 3) - 0.5) * power * 0.7;
    const vy = -power * (0.25 + 1.05 * rnd(r + 4)) * (rnd(r + 5) > 0.25 ? 1 : -0.6);
    const life = 0.28 + 0.6 * rnd(r + 6);
    if (s > life) continue;
    const drag = (1 - Math.exp(-3.2 * s)) / 3.2;
    const nowX = vx * Math.exp(-3.2 * s);
    const nowY = vy * Math.exp(-3.2 * s) + 700 * s;
    const k = 1 - s / life;
    out.push({
      x: mix(x0, x1, u) + vx * drag,
      y: y + vy * drag + 700 * s * s * 0.5,
      size: 1.5 + 1.1 * k,
      stretch: clamp(Math.hypot(nowX, nowY) * 0.013, 1, 13),
      angle: Math.atan2(nowY, nowX),
      color: k > 0.6 ? [1, 0.95, 0.8] : [1, 0.66, 0.26],
      alpha: Math.min(1, k * 1.6),
      kind: 2,
    });
  }
  return out;
}

/** Struck off the edges of the letters as each line lands, and off the plate at the end. */
export function nameSparks(f: Frame, meta: IntroMeta, lens: Lens): Bit[] {
  const [first, last] = nameLines(meta, lens);
  const across = (l: typeof first) => {
    const half = ((l.x1 - l.x0) / 2) * l.s;
    return { x0: lens.w / 2 - half, x1: lens.w / 2 + half, y: l.cy };
  };
  const mid = meta.name[1] + meta.name[3] / 2;
  // off the plate it is printed on, which reaches from side to side, or off the name alone
  const plate = meta.blank ? [meta.name[0], meta.name[0] + meta.name[2]] : [60, meta.W - 59];
  const [x0, y] = onScreen(lens, nth(plate, 0), mid);
  const [x1] = onScreen(lens, nth(plate, 1), mid);
  return [
    ...burst(f.t, { at: T.name[0], ...across(first), count: 46, seed: 10, power: lens.w * 1.5 }),
    ...burst(f.t, { at: T.name[1], ...across(last), count: 74, seed: 300, power: lens.w * 1.9 }),
    ...burst(f.t, { at: T.stamp, x0, x1, y, count: 34, seed: 700, power: lens.w * 0.95 }),
  ];
}
