// Footsteps out of the dark while the clock runs down. Each one lights nothing but the shoes,
// nearer every time.
import { T, clamp, hit, lastPassed, mix, nth, outCubic, ramp } from "../timeline";
import type { Make, V3 } from "../types";
import { dust, lerp3, push } from "./shared";

const STEPS = [0.5, 0.94, 1.36, 1.76, 2.12, 2.42] as const;
const PLIP = 2.56;

const last = (t: number) => Math.max(0, lastPassed(STEPS, t));
const where = (i: number): V3 => [
  mix(150, 34, i / 5) + (i % 2 ? 14 : -14),
  mix(-6, 14, i / 5),
  mix(-620, -60, i / 5),
];

export const footsteps: Make = () => ({
  enter: (near, walk) => [
    -64 * (1 - near),
    30 * (1 - near) - Math.abs(Math.sin(walk * Math.PI * 4)) * 14 * (1 - near),
    mix(-600, 45, near),
  ],
  open: {
    beats: STEPS,
    plip: PLIP,
    blur: 0.12,
    thuds: STEPS.map((s, i) => [s, 0.3 + i * 0.17]),
    withPlayer(t) {
      const i = last(t);
      const step = nth(STEPS, i);
      return lerp3(where(Math.max(0, i - 1)), where(i), outCubic(ramp(t, step - 0.02, step + 0.1)));
    },
    camera: push([446, 468, 1.3, [430, 440, 1100]], [410, 480, 1.5, [390, 440, 900]], 2.5),
    pool(t) {
      const i = last(t);
      const [x, y] = where(i);
      return {
        x: 304 + x * 0.9,
        y: 512 + y,
        r: 74,
        shape: 1.25,
        k: t < STEPS[0] ? 0.06 : 0.16 + (0.75 + i * 0.06) * hit(t, nth(STEPS, i), 0.13),
      };
    },
    digits: {
      text: (t) => `00:0${clamp(5 - Math.max(0, t), 2.3, 5).toFixed(1)}`,
      quad: [
        [462.8, 429.4],
        [519.6, 427.8],
        [461.4, 446.4],
      ],
    },
    sound(k) {
      STEPS.forEach((s, i) => {
        const v = 0.55 + i * 0.09;
        k.tone(s, 98, 40, 0.24, v, { wet: 0.4, glide: 0.1, heavy: true });
        k.hiss(s, 0.05, 0.5 * v, 900, 320, { q: 0.6, wet: 0.5, pan: 0.4 - i * 0.1 });
        if (i > 2)
          k.tone(s + 0.03, 2150 + 160 * i, 2750, 0.07, 0.13, {
            attack: 0.015,
            wet: 0.5,
            pan: 0.3 - i * 0.1,
          });
      });
      for (let i = 0; i < 26; i++)
        k.tone(
          i * 0.1 + 0.02,
          i % 10 ? 1450 : 1950,
          i % 10 ? 1440 : 1940,
          0.018,
          i % 10 ? 0.06 : 0.16,
          { wet: 0.25, pan: 0.3 },
        );
      k.tone(T.name[0] - 0.1, 2300, 2900, 0.09, 0.14, { attack: 0.02, wet: 0.5 });
    },
  },
  things: () => [],
  bits(t, _f, put) {
    STEPS.forEach((s, i) => {
      const [x, y, z] = where(i);
      dust(t, s, put, {
        x: 320 + x,
        y: 524 + y,
        z,
        color: [0.5, 0.42, 0.38],
        power: 0.7 + i * 0.12,
        seed: i * 13,
      });
    });
    dust(t, T.name[0], put, {
      x: 340,
      y: 540,
      z: 40,
      color: [0.5, 0.42, 0.36],
      power: 1.3,
      seed: 5,
    });
  },
});
