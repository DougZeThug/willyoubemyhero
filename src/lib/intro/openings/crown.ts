// A clock ticks, and a crown falls out of the dark onto the head waiting under it.
import { T, clamp, hit, mix, nth, ramp, smooth } from "../timeline";
import type { Make, P, Put } from "../types";
import { drops, middle, push, thrown } from "./shared";

const FALLS = 1.16;
const LANDS = [1.58, 1.9, 2.08] as const;
const PLIP = 2.18;
const Z = -96;
const TICKS = [0.3, 0.55, 0.8, 1.05] as const;
/** The points of the crown. */
const TIPS: readonly P[] = [
  [320, 50],
  [338, 42.5],
  [360, 36],
  [382, 42],
  [400.5, 49],
];

/** Falling, then two small hops before it sits. */
function crownAt(t: number, home: P): [x: number, y: number, turn: number] {
  const [a, b, c] = LANDS;
  const first: P = [home[0] + 7, home[1]];
  const second: P = [home[0] - 2, home[1]];
  if (t < a) return [...thrown(t, FALLS, a, [402, -190], first, 1700), 0.3 - (a - t) * 9];
  if (t < b) return [...thrown(t, a, b, first, second, 1900), mix(0.3, -0.13, ramp(t, a, b))];
  if (t < c) return [...thrown(t, b, c, second, home, 1900), mix(-0.13, 0.05, ramp(t, b, c))];
  return [home[0], home[1], 0.05 * hit(t, c, 0.03) * Math.cos((t - c) * 60)];
}

/** The points catch the light one after another. */
function glints(t: number, start: number, fade: number, put: Put) {
  TIPS.forEach(([x, y], i) => {
    const s = start + i * 0.045;
    const k = hit(t, s, 0.07);
    if (t < s || k <= 0.03) return;
    put({
      x,
      y,
      z: Z + 4,
      size: 34 * k ** 0.4,
      color: [1, 0.9, 0.55],
      alpha: 1.3 * k * fade,
      kind: 1,
    });
    put({ x, y, z: Z + 4, size: 16, color: [1, 0.8, 0.4], alpha: 0.7 * k * fade, kind: 0 });
  });
}

export const crown: Make = (m) => {
  const home = middle(nth(m.props, 0));
  return {
    enter: () => [0, 0, 0],
    open: {
      beats: [...TICKS, LANDS[0]],
      plip: PLIP,
      blur: 0.6,
      withPlayer: () => [0, 0, 0],
      thuds: [
        [LANDS[0], 0.45],
        [LANDS[1], 0.2],
      ],
      camera: push([362, 150, 1.4, [300, 300, 900]], [362, 98, 1.95, [410, 220, 860]], 2.05),
      pool: (t) => ({
        x: 361,
        y: 112,
        r: 112,
        shape: 1.15,
        k: 0.62 + 0.3 * smooth(ramp(t, FALLS, LANDS[0])),
      }),
      glow: { at: [home[0], home[1] + 14, 60, 26], color: [1, 0.8, 0.3] },
      sound(k) {
        [...TICKS, 1.3, 1.55].forEach((s, i) => {
          k.tone(s, i % 2 ? 2500 : 3150, i % 2 ? 2400 : 3000, 0.022, 0.42, {
            wet: 0.35,
            pan: -0.25,
          });
          k.hiss(s, 0.012, 0.42, 4600, 3200, { q: 1.1, wet: 0.3, pan: -0.25 });
          k.tone(s, 420, 380, 0.03, 0.2, { wet: 0.3, pan: -0.25 });
        });
        k.hiss(FALLS, 0.08, 0.34, 700, 2400, { attack: 0.36, q: 1.2, wet: 0.3 });
        LANDS.forEach((s, i) => {
          const v = nth([1, 0.62, 0.4], i);
          for (const [j, f] of [1244, 2093, 3322, 4710, 6270].entries())
            k.tone(
              s,
              f * (1 + i * 0.012),
              f * (1 + i * 0.012),
              (0.75 - j * 0.12) * (0.6 + 0.4 * v),
              (0.36 * v) / (1 + j * 0.5),
              { wet: 0.7, pan: 0.05 * j },
            );
          k.tone(s, 230, 120, 0.08, 0.7 * v, { wet: 0.35, heavy: true });
          k.hiss(s, 0.02, 0.6 * v, 5200, 3000, { q: 0.6, wet: 0.4 });
        });
        // a thumb on the stopwatch, just before the first name lands
        k.tone(T.flick, 3600, 2900, 0.02, 0.5, { wet: 0.4 });
        k.hiss(T.flick, 0.014, 0.8, 4200, 2600, { q: 0.8, wet: 0.4 });
        for (const d of [0.05, 0.17])
          k.tone(T.flick + d, 2093, 2093, 0.07, 0.24, { type: "square", cut: 4200, wet: 0.5 });
      },
    },
    things(t, f) {
      if (t < FALLS && t >= 0) return [];
      const [x, y, turn] =
        t < 0 || t > T.boom[0]
          ? [home[0], home[1] - 5 * hit(t, T.name[0], 0.05) * +(t >= T.name[0]), 0]
          : crownAt(t, home);
      return [
        {
          prop: 0,
          x,
          y,
          z: mix(-60, Z, ramp(t, FALLS, LANDS[0])),
          turn,
          scale: t < LANDS[0] && t > 0 ? mix(1.35, 1, ramp(t, FALLS, LANDS[0])) : 1,
          shade: f.opening ? 1 : smooth(clamp(f.key * 1.6 - 0.5)) * 0.94 + 0.06,
          light: 0.5 * hit(t, LANDS[0], 0.12) + 0.5 * hit(t, PLIP, 0.1),
        },
      ];
    },
    bits(t, f, put) {
      for (const start of [PLIP - 0.06, T.name[0] - 0.02, T.name[1] + 0.35])
        glints(t, start, 1 - f.closing, put);
      drops(t, LANDS[0], put, {
        x: home[0],
        y: home[1] + 18,
        z: Z + 6,
        n: 26,
        power: 210,
        color: [1, 0.74, 0.24],
        spread: 3,
        seed: 14,
        size: 1.3,
        g: 700,
        life: 0.6,
      });
    },
  };
};
