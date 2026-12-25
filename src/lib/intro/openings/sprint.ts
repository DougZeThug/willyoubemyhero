// A dash against the clock: steps coming faster and faster, straight past the camera.
import { whoosh } from "../noises";
import { T, clamp, hit, lastPassed, mix, nth, ramp, rnd } from "../timeline";
import type { Make, V3 } from "../types";
import { dust, push, struck } from "./shared";

const STEPS = [0.44, 0.72, 0.96, 1.17, 1.36, 1.53, 1.69, 1.84, 1.98] as const;
const GO = 0.32;
const PLIP = 2.12;

function run(t: number): V3 {
  const k = ramp(t, GO, PLIP + 0.05) ** 1.35;
  return [mix(230, -250, k), mix(-8, 0, k) - Math.abs(Math.sin(k * 26)) * 7, mix(-720, 60, k)];
}

export const sprint: Make = (m) => ({
  enter: (near, walk) => [
    105 * (1 - near),
    20 * (1 - near) - Math.abs(Math.sin(walk * Math.PI * 7)) * 12 * (1 - near),
    mix(-680, 45, near),
  ],
  open: {
    beats: STEPS,
    plip: PLIP,
    blur: 0.12,
    thuds: STEPS.map((s, i) => [s, 0.1 + i * 0.05]),
    withPlayer: run,
    camera: push([352, 428, 1.1, [430, 440, 1100]], [290, 440, 1.32, [270, 430, 950]], 2.1),
    pool(t) {
      const [x, y] = run(t);
      const step = nth(STEPS, Math.max(0, lastPassed(STEPS, t)));
      return {
        x: 300 + x,
        y: 540 + y,
        r: 112,
        shape: 1.05,
        k: t < GO ? 0.1 : 0.3 + 0.62 * hit(t, step, 0.08),
      };
    },
    digits: {
      text: (t) => clamp(((t - GO) / (PLIP - GO)) * 4.38, 0, 4.38).toFixed(2),
      quad: [
        [213.4, 332],
        [260, 335.8],
        [212.2, 356.2],
      ],
    },
    sound(k) {
      k.tone(GO, 880, 880, 0.12, 0.42, { type: "square", cut: 2400, wet: 0.5, pan: -0.3 });
      STEPS.forEach((s, i) => {
        const v = 0.34 + i * 0.055;
        const pan = 0.6 - i * 0.14;
        k.tone(s, 120, 52, 0.12, v, { wet: 0.35, glide: 0.06, heavy: true, pan });
        k.hiss(s, 0.035, 0.75 * v, 1500, 600, { q: 0.6, wet: 0.4, pan });
      });
      whoosh(k, 1.5, 0.75, 0.6, 1000);
      for (const d of [0, 0.13])
        k.tone(PLIP + d, 1320, 1320, 0.09, 0.42, {
          type: "square",
          cut: 3200,
          wet: 0.5,
          pan: -0.3,
        });
      k.hiss(T.name[0], 0.2, 0.55, 2600, 900, { q: 0.5, wet: 0.5 });
    },
  },
  things: (t) => struck(t, m, T.name[0], 40),
  bits(t, f, put) {
    STEPS.forEach((s, i) => {
      const [x, y, z] = run(s);
      dust(t, s, put, {
        x: 262 + x,
        y: 588 + y,
        z,
        color: [0.5, 0.46, 0.5],
        power: 0.6 + i * 0.08,
        seed: i * 17,
      });
    });
    const k = ramp(t, 1.5, 2.2);
    if (k > 0 && k < 1)
      for (let i = 0; i < 12; i++)
        put({
          x: mix(620, 60, clamp(k * 1.5 - rnd(i) * 0.5)),
          y: 395 + 180 * rnd(i * 3.3),
          z: -60,
          size: 1.6 + 1.6 * rnd(i * 5),
          stretch: 46,
          angle: Math.PI - 0.16,
          color: [0.95, 0.9, 1],
          alpha: 0.4 * f.lights * Math.sin(k * Math.PI),
          kind: 2,
        });
    dust(t, T.name[0], put, {
      x: 262,
      y: 592,
      z: 80,
      color: [0.6, 0.52, 0.44],
      power: 1.6,
      seed: 9,
    });
  },
});
