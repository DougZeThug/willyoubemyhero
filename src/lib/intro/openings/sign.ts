// A light goes down the three lines painted on a sign, and each line makes its own noise.
import { whoosh } from "../noises";
import { T, hit, lastPassed, mix, nth, ramp } from "../timeline";
import type { Make } from "../types";
import { middle, push, struck } from "./shared";

const LINES = [0.42, 1.04, 1.66] as const;
const SPOTS = [
  { x: 242, y: 93, r: 50, shape: 2.3 },
  { x: 236, y: 126, r: 48, shape: 2.3 },
  { x: 229, y: 134, r: 88, shape: 1.15 },
] as const;

const shot = push([240, 176, 1.4, [320, 330, 1100]], [234, 174, 1.62, [250, 280, 1000]], 2.2);

export const sign: Make = (m) => {
  const home = middle(nth(m.props, 0));
  return {
    open: {
      beats: LINES,
      plip: 2.24,
      blur: 0,
      thuds: [
        [LINES[1], 0.5],
        [LINES[2], 0.7],
      ],
      camera(t) {
        const c = shot(t);
        return { ...c, zoom: c.zoom * (1 + 0.05 * Math.max(...LINES.map((s) => hit(t, s, 0.1)))) };
      },
      pool(t) {
        const i = Math.max(0, lastPassed(LINES, t));
        return {
          ...nth(SPOTS, i),
          k: t < LINES[0] ? 0.04 : (i === 2 ? 1.3 : 0.62) + 1.3 * hit(t, nth(LINES, i), 0.11),
        };
      },
      sound(k) {
        const [can, bag, brass] = LINES;
        k.tone(can - 0.16, 3100, 2700, 0.03, 0.3, { wet: 0.3 });
        k.hiss(can, 0.05, 1.4, 3000, 5200, { q: 0.4, wet: 0.4 });
        k.tone(can, 1500, 260, 0.06, 0.8, { wet: 0.4, heavy: true });
        k.hiss(can + 0.03, 0.42, 0.55, 6200, 4300, { q: 0.5, attack: 0.02, wet: 0.35 });
        whoosh(k, bag - 0.26, 0.26, 0.4, 700);
        k.tone(bag, 150, 68, 0.19, 1.05, { wet: 0.4, heavy: true });
        k.hiss(bag, 0.07, 1, 1100, 420, { q: 0.5, wet: 0.45 });
        k.hiss(bag + 0.02, 0.3, 0.34, 1700, 520, { attack: 0.07, q: 0.9, wet: 0.25 });
        for (const [i, f] of [220, 277.2, 329.6, 440, 554.4].entries())
          for (const d of [-1, 1])
            k.tone(brass, f * (1 + d * 0.003), f * (1 + d * 0.003), 0.62, 0.19, {
              type: "sawtooth",
              attack: 0.03,
              cut: 1900 - i * 90,
              wet: 0.65,
              pan: d * 0.5,
            });
        k.tone(brass, 110, 110, 0.6, 0.5, {
          type: "sawtooth",
          attack: 0.02,
          cut: 700,
          wet: 0.4,
          heavy: true,
        });
        k.hiss(brass, 0.55, 0.32, 1500, 1100, { attack: 0.06, q: 0.7, wet: 0.7 });
        whoosh(k, T.flick - 0.1, 0.42, 0.6, 700);
        k.hiss(T.name[0], 0.08, 0.7, 1000, 400, { q: 0.5, wet: 0.4 });
        k.tone(T.name[0], 150, 70, 0.17, 0.7, { wet: 0.4, heavy: true });
      },
    },
    things(t) {
      const k = ramp(t, T.flick - 0.04, T.name[0]);
      const z = 70;
      if (t >= 0 && k <= 0) return [];
      const e = k * (0.35 + 0.65 * k);
      const big = 1 + 0.18 * hit(t, T.name[0], 0.07) * +(t >= T.name[0]);
      return [
        ...struck(t, m, T.name[0], z - 4),
        {
          prop: 0,
          x: mix(292, home[0], e),
          y: mix(196, home[1], e) - 26 * Math.sin(k * Math.PI),
          z,
          scale: mix(0.42, 1, e) * big,
          turn: -5 * (1 - e),
        },
      ];
    },
  };
};
