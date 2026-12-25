// What flashes in the crowd and what flies off the letters. Both are worked out from the moment
// alone, so any frame can be drawn on its own.
import { onScreen, throughEye, type Lens } from "./lens";
import { nameLetters, nameLines } from "./letters";
import type { ShowBurst } from "./show-script";
import { T, clamp, hit, mix, nth, rnd, type Frame } from "./timeline";
import type { Scene, Speck, V3 } from "./types";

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

/** `show` has its own say about when they come; it has them all, then, one after another. */
function flashesAt(i: number, photos: readonly [number, number] | undefined) {
  if (photos) return photos[0] + ((photos[1] - photos[0]) * (i + rnd(i))) / 34;
  return (
    T.boom[2] +
    0.18 +
    (i < 20
      ? i * 0.09 + rnd(i) * 0.08
      : T.name[0] - T.boom[2] - 0.15 + (i - 20) * 0.12 + rnd(i) * 0.1)
  );
}

export function cameraFlashes(f: Frame, { look, show }: Scene, lens: Lens): Bit[] {
  const { crowd, quiet } = look;
  const out: Bit[] = [];
  if (show ? !show.photos : quiet || f.t < T.boom[2]) return out;
  if (f.closing > 0.6 || f.opening) return out;
  for (let i = 0; i < 34; i++) {
    const k = hit(f.t, flashesAt(i, show?.photos), 0.05);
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

type Edge = { x0: number; x1: number; y: number };

/** Something of its own that a film throws off its letters. */
function ownBurst(t: number, o: ShowBurst, { x0, x1, y }: Edge, wide: number): Bit[] {
  const s = t - o.at;
  if (s < 0 || s > o.life) return [];
  const out: Bit[] = [];
  for (let i = 0; i < o.n; i++) {
    const r = o.seed + i * 1.7;
    const life = o.life * (0.4 + 0.6 * rnd(r + 6));
    if (s > life) continue;
    const u = rnd(r);
    const power = o.power * wide;
    const vx = (u * 2 - 1) * power * (0.5 + rnd(r + 2)) + (rnd(r + 3) - 0.5) * power * 0.7;
    const vy = -power * (0.25 + 1.05 * rnd(r + 4)) * (rnd(r + 5) < 0.5 + o.up / 2 ? 1 : -1);
    const gone = Math.exp(-o.drag * s);
    const way = (1 - gone) / o.drag;
    const [nowX, nowY] = [vx * gone, vy * gone + o.g * s];
    const k = 1 - s / life;
    out.push({
      x: mix(x0, x1, u) + vx * way,
      y: y + vy * way + o.g * s * s * 0.5,
      size: o.size * (0.6 + 0.8 * rnd(r + 8)) * (o.streak ? 0.55 + 0.45 * k : 1),
      stretch: o.streak ? clamp(Math.hypot(nowX, nowY) * 0.013, 1, 13) : 1,
      angle: o.streak ? Math.atan2(nowY, nowX) : (rnd(r + 7) - 0.5) * (6 + 14 * s),
      color: nth<V3>(o.colors, Math.floor(rnd(r + 9) * o.colors.length)),
      alpha: Math.min(1, k * 1.8),
      kind: o.kind,
    });
  }
  return out;
}

/** The light round letters that have one. */
function halos(f: Frame, scene: Scene, lens: Lens): Bit[] {
  const own = scene.show?.letters;
  if (!own?.halo) return [];
  const first = scene.meta.letters.filter((l) => l[4] === 0).length;
  return nameLetters(f, scene, lens).flatMap((g, i) => {
    const alpha = own.halo * g.a * (1 - f.printed) * (0.3 + 0.7 * g.depth);
    const size = Math.max(g.box[2], g.box[3]) * g.s * 1.15;
    return alpha > 0.01
      ? { x: g.x, y: g.y, size, color: own.colors[i < first ? 0 : 1], alpha, kind: 0 }
      : [];
  });
}

/** Struck off the edges of the letters as each line lands, and off the plate at the end. */
export function nameSparks(f: Frame, scene: Scene, lens: Lens): Bit[] {
  const { meta, show } = scene;
  const lines = nameLines(meta, lens, show?.letters.lines);
  const across = (l: (typeof lines)[0]): Edge => {
    const half = ((l.x1 - l.x0) / 2) * l.s * Math.cos(l.roll);
    return { x0: l.cx - half, x1: l.cx + half, y: l.cy };
  };
  const mid = meta.name[1] + meta.name[3] / 2;
  // off the plate it is printed on, which reaches from side to side, or off the name alone
  const wide = meta.blank ? [meta.name[0], meta.name[0] + meta.name[2]] : [60, meta.W - 59];
  const [x0, y] = onScreen(lens, nth(wide, 0), mid);
  const [x1] = onScreen(lens, nth(wide, 1), mid);
  const [first, last, plate] = [across(lines[0]), across(lines[1]), { x0, x1, y }];
  if (show)
    return [
      ...halos(f, scene, lens),
      ...show.bursts.flatMap((o) => ownBurst(f.t, o, nth([first, last, plate], o.who), lens.w)),
    ];
  return [
    ...burst(f.t, { at: T.name[0], ...first, count: 46, seed: 10, power: lens.w * 1.5 }),
    ...burst(f.t, { at: T.name[1], ...last, count: 74, seed: 300, power: lens.w * 1.9 }),
    ...burst(f.t, { at: T.stamp, ...plate, count: 34, seed: 700, power: lens.w * 0.95 }),
  ];
}
