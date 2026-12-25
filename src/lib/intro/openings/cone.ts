// Somebody goes by three times, too fast to see: only the cone they brush shows it.
import { drum } from "../noises";
import { T, clamp, hit, lastPassed, mix, nth, ramp, rnd } from "../timeline";
import type { Make, P, Put } from "../types";
import type { Kit } from "../sound";
import { TAU, drops, dust, middle, onGround, push } from "./shared";

const PLIP = 2.14;
/** `from` is the side they come from, `amp` how far the cone leans. */
const PASSES = [
  { at: 0.46, from: 1, amp: 0.05 },
  { at: 0.94, from: -1, amp: 0.08 },
  { at: 1.4, from: 1, amp: 0.15 },
] as const;
const TIMES = PASSES.map((p) => p.at);
const TAPS = [1.72, 1.86, 1.97, 2.06, PLIP] as const;

/** It rolls round its own foot like a coin: slower and wider first, then quick and flat. */
function rock(t: number) {
  const i = lastPassed(TIMES, t);
  if (i < 0) return 0;
  const p = nth(PASSES, i);
  const s = t - p.at;
  return -p.from * p.amp * Math.exp(-s * 2.6) * Math.sin(TAU * (1.5 * s + 2.4 * s * s));
}

/** Where its middle is when it leans that far, on whichever edge of its foot is down. */
function stand(a: number, home: P): P {
  const [px, py] = a > 0 ? [531, 567] : [440, 543];
  const dx = home[0] - px;
  const dy = home[1] - py;
  return [px + Math.cos(a) * dx - Math.sin(a) * dy, py + Math.sin(a) * dx + Math.cos(a) * dy];
}

function passingSound(k: Kit, { at, from }: (typeof PASSES)[number], i: number) {
  k.hiss(at - 0.2, 0.24, 0.75 + i * 0.2, 700, 2600, {
    attack: 0.19,
    q: 0.8,
    wet: 0.3,
    pan: from * 0.6,
  });
  k.hiss(at, 0.3, 0.6 + i * 0.15, 2400, 500, { q: 0.7, wet: 0.35, pan: -from * 0.7 });
  for (let j = 0; j < 3; j++) drum(k, at - 0.12 + j * 0.1, 0.5 + i * 0.12, 105);
  // dirt coming down
  for (let j = 0; j < 16; j++)
    k.hiss(
      at + 0.05 + rnd(j * 2.1 + i) * 0.4,
      0.014,
      0.12 + 0.24 * rnd(j * 3.7),
      1500 + 2600 * rnd(j * 5.3),
      1100,
      { q: 1.2, wet: 0.25, pan: -from * 0.4 },
    );
}

/** The streaks of somebody going by. */
function streaks(
  t: number,
  { at, from }: (typeof PASSES)[number],
  i: number,
  lights: number,
  put: Put,
) {
  const k = ramp(t, at - 0.1, at + 0.24);
  if (k <= 0 || k >= 1) return;
  for (let j = 0; j < 26; j++) {
    const u = clamp(k * 1.7 - rnd(j + i * 40) * 0.7);
    put({
      x: from > 0 ? mix(690, 230, u) : mix(230, 690, u),
      y: 330 + 230 * rnd(j * 3.3 + i),
      z: -40 + 90 * rnd(j),
      size: 1.5 + 2.6 * rnd(j * 5 + i),
      stretch: 44,
      angle: Math.PI * +(from > 0) - 0.05 * from,
      color: j % 3 ? [0.96, 0.97, 0.9] : [0.72, 1, 0.16],
      alpha: 0.75 * lights * Math.sin(k * Math.PI),
      kind: 2,
    });
  }
}

export const cone: Make = (m) => {
  const home = middle(nth(m.props, 0));
  const z = onGround(m, 556) + 6;
  return {
    enter: (near, walk) => [
      88 * (1 - near),
      18 * (1 - near) - Math.abs(Math.sin(walk * Math.PI * 6)) * 13 * (1 - near),
      mix(-660, 45, near),
    ],
    open: {
      beats: TIMES,
      plip: PLIP,
      blur: 0.1,
      thuds: TIMES.map((at, i) => [at, 0.3 + i * 0.22]),
      camera: push([430, 470, 1.35, [420, 430, 1050]], [462, 462, 1.72, [480, 420, 960]], 2.1),
      pool: (t) => ({
        x: 484,
        y: 488,
        r: 116,
        shape: 1.05,
        k: 0.72 + 0.5 * Math.max(...TIMES.map((at) => hit(t, at, 0.1))),
      }),
      digits: {
        text: (t) => `0:0${(clamp((t - PASSES[0].at) / (PLIP - PASSES[0].at)) * 6.21).toFixed(2)}`,
        quad: [
          [434.5, 361],
          [531, 373.5],
          [434.5, 389.5],
        ],
      },
      sound(k) {
        PASSES.forEach((p, i) => passingSound(k, p, i));
        TAPS.forEach((at, i) => {
          k.tone(at, 250 - i * 8, 170, 0.05, 0.62 - i * 0.07, { wet: 0.3, heavy: true });
          k.hiss(at, 0.02, 0.4 - i * 0.04, 1300, 700, { q: 0.7, wet: 0.3 });
        });
        // the clock stops
        k.tone(PLIP, 1760, 1760, 0.12, 0.34, { type: "square", cut: 3000, wet: 0.5, pan: 0.3 });
        k.hiss(T.name[0], 0.24, 0.5, 2200, 800, { q: 0.5, wet: 0.5 });
      },
    },
    things(t) {
      const a =
        t < T.boom[0] ? rock(t) : 0.05 * Math.sin((t - T.name[0]) * 30) * hit(t, T.name[0], 0.12);
      const [x, y] = stand(a, home);
      return [{ prop: 0, x, y, z, turn: a, shadow: { x: 486, y: 560, z, size: 44, k: 0.6 } }];
    },
    bits(t, f, put) {
      PASSES.forEach((p, i) => {
        streaks(t, p, i, f.lights, put);
        for (let j = 0; j < 2; j++)
          dust(t, p.at + j * 0.05, put, {
            x: 470 - p.from * 40 * j,
            y: 566,
            z: z + 40,
            color: [0.52, 0.36, 0.2],
            power: 1 + i * 0.25,
            seed: i * 31 + j * 7,
          });
        drops(t, p.at, put, {
          x: 470,
          y: 566,
          z: z + 60,
          n: 26,
          power: 330 + 60 * i,
          color: [0.42, 0.24, 0.11],
          spread: 2.7,
          seed: 60 + i * 30,
          size: 2.1,
          life: 0.7,
        });
      });
      drops(t, T.name[0], put, {
        x: 262,
        y: 545,
        z: 60,
        n: 34,
        power: 430,
        color: [0.46, 0.27, 0.13],
        spread: 2.8,
        seed: 200,
        size: 2.4,
      });
      dust(t, T.name[0], put, {
        x: 262,
        y: 550,
        z: 60,
        color: [0.52, 0.38, 0.24],
        power: 1.6,
        seed: 41,
      });
    },
  };
};
