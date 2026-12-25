// An engine turns over in the dark, headlights come on, the horn goes twice, and it rolls up close.
import { T, clamp, hit, mix, ramp, smooth } from "../timeline";
import type { Frame } from "../timeline";
import type { Make, P, Put, V3 } from "../types";
import type { Kit } from "../sound";
import { dust, push } from "./shared";

const ON = 0.72;
const HORN = [1.12, 1.46] as const;
const PLIP = 2.24;
const LAMPS: readonly P[] = [
  [306, 330],
  [430, 330],
];
const DIRT: V3 = [0.5, 0.46, 0.42];

function blow(k: Kit, at: number, dur: number) {
  for (const [i, f] of [233, 294, 349, 466].entries())
    for (const d of [-0.6, 0.7])
      k.tone(at, f * (1 + d / 100) * 0.97, f * (1 + d / 100), dur, 0.2, {
        type: "sawtooth",
        attack: 0.03,
        glide: 0.06,
        cut: 1900 - i * 120,
        wet: 0.6,
        pan: d * 0.6,
      });
  k.tone(at, 116, 116.5, dur, 0.4, {
    type: "sawtooth",
    attack: 0.03,
    cut: 800,
    wet: 0.4,
    heavy: true,
  });
}

function truck(t: number, f: Frame, put: Put) {
  const z = mix(-420, -60, smooth(ramp(t, ON, PLIP + 0.1)));
  const flicker = t < ON + 0.05 ? 1 : t < ON + 0.09 ? 0.3 : 1;
  const k =
    f.lights *
    flicker *
    (0.85 + 0.9 * Math.max(hit(t, ON, 0.07), hit(t, HORN[0], 0.09), hit(t, HORN[1], 0.18)));
  for (const [i, [x, y]] of LAMPS.entries()) {
    for (const [size, a] of [
      [180, 0.26],
      [74, 0.55],
      [30, 1],
      [17, 1.6],
    ] as const)
      put({ x, y, z, size, color: [1, 0.95, 0.82], alpha: a * k, kind: 0 });
    put({ x, y, z, size: 170, color: [1, 0.93, 0.76], alpha: 0.8 * k, kind: 1 });
    put({
      x: x + (i ? 12 : -12),
      y: y + 118,
      z,
      size: 60,
      color: [1, 0.9, 0.7],
      alpha: 0.16 * k,
      kind: 0,
      stretch: 2.6,
    });
  }
  // the row over the cab
  for (let i = 0; i < 5; i++)
    put({ x: 320 + i * 24, y: 226, z, size: 9, color: [1, 0.55, 0.12], alpha: 0.9 * k, kind: 0 });
}

export const headlights: Make = () => ({
  enter: (near, walk) => [
    60 * (1 - near),
    24 * (1 - near) - Math.abs(Math.sin(walk * Math.PI * 6)) * 13 * (1 - near),
    mix(-640, 45, near),
  ],
  open: {
    beats: [ON, ...HORN],
    plip: PLIP,
    blur: 1,
    thuds: [
      [ON, 0.35],
      [HORN[0], 0.5],
      [HORN[1], 0.7],
    ],
    camera: push([368, 400, 0.98, [330, 430, 1000]], [368, 392, 1.32, [390, 430, 820]], 2.2),
    pool: (t) => ({
      x: 368,
      y: 520,
      r: 150,
      k:
        0.85 *
        clamp((t - ON) * 30) *
        (0.8 + 0.5 * Math.max(hit(t, HORN[0], 0.1), hit(t, HORN[1], 0.2))),
    }),
    sound(k) {
      // it turns over
      for (let i = 0; i < 6; i++)
        k.tone(0.12 + i * 0.075, 74, 60, 0.06, 0.5, {
          type: "sawtooth",
          cut: 480,
          wet: 0.2,
          heavy: true,
        });
      k.tone(0.6, 38, 52, 1.55, 0.6, {
        type: "sawtooth",
        attack: 0.1,
        glide: 0.5,
        cut: 320,
        wet: 0.2,
        heavy: true,
      });
      for (let i = 0; i < 26; i++)
        k.tone(0.62 + i * 0.062, 58, 40, 0.055, 0.34, { wet: 0.1, heavy: true });
      k.hiss(ON, 0.02, 0.7, 3000, 1500, { q: 0.7, wet: 0.5 });
      blow(k, HORN[0], 0.16);
      blow(k, HORN[1], 0.72);
      k.hiss(PLIP, 0.3, 0.45, 3400, 1500, { q: 0.5, wet: 0.5 }); // air brakes
    },
  },
  things: () => [],
  bits(t, f, put) {
    if (t > ON && t < PLIP + 0.3) truck(t, f, put);
    dust(t, T.name[0], put, { x: 390, y: 612, z: 60, color: DIRT, power: 1.5, seed: 3 });
    dust(t, T.name[1], put, { x: 385, y: 612, z: 60, color: DIRT, power: 1.8, seed: 23 });
  },
});
