// A play is chalked on the ground, the whistle goes, and the ball is thrown through the target.
import { thunk, whoosh } from "../noises";
import { T, clamp, hit, inOut, mix, nth, outCubic, ramp, rnd, smooth } from "../timeline";
import type { Frame } from "../timeline";
import type { IntroMeta } from "../intro-file";
import type { Kit } from "../sound";
import type { Make, P, Pool, Put, Shot, Thing } from "../types";
import { drops, lerp3, middle, onGround } from "./shared";

const BULL: P = [497, 246];
const SNAP = 1.42;
const GO = 1.5;
const PLIP = 1.98;
/**
 * When each chalk mark is drawn, in the order of the card's pieces after the ball: two rings, the
 * dash, three crosses, the short arrow from the bottom up, the long one from the right.
 */
const DRAWN = [
  0.2, 0.27, 0.31, 0.44, 0.54, 0.64, 0.8, 0.84, 0.88, 0.94, 0.985, 1.03, 1.07, 1.11, 1.15, 1.19,
  1.23,
] as const;

function chalk(t: number, m: IntroMeta): Thing[] {
  return m.props.slice(1).map((r, i) => {
    const [x, y] = middle(r);
    const at = nth(DRAWN, i);
    const drawing = 0.7 * hit(t, at, 0.12) + 0.16 * +(t < T.boom[0]) * +(t >= at);
    return {
      prop: i + 1,
      x,
      y,
      z: onGround(m, y) + 3,
      alpha: t < 0 || t > T.boom[0] ? 1 : ramp(t, at, at + 0.05),
      light: t < 0 ? 0 : drawing,
      behind: true,
    };
  });
}

/** Down on the chalk, then up after the ball. */
function camera(t: number): Shot {
  const k = inOut(ramp(t, SNAP - 0.04, PLIP - 0.06));
  const d = smooth(ramp(t, 0, SNAP));
  return {
    fx: mix(mix(330, 322, d), 474, k),
    fy: mix(mix(474, 468, d), 286, k),
    zoom: mix(mix(1.55, 1.82, d), 1.75, k),
    eye: lerp3([mix(260, 380, d), 430, 1000], [440, 330, 1000], k),
  };
}

function pool(t: number): Pool {
  if (t < SNAP + 0.18)
    return {
      x: 322,
      y: 464,
      r: 116,
      shape: 1.7,
      k: 0.8 * (1 - ramp(t, SNAP, SNAP + 0.18)) + 0.06,
    };
  return {
    x: BULL[0] - 4,
    y: BULL[1] + 10,
    r: 104,
    shape: 0.95,
    k: 0.34 + 0.4 * ramp(t, SNAP + 0.18, PLIP) + 0.8 * hit(t, PLIP, 0.1),
  };
}

function sound(k: Kit) {
  const scratch = (at: number, dur: number, v: number, pan = 0) => {
    k.hiss(at, dur, v, 3400, 2500, { attack: 0.012, q: 1.3, wet: 0.2, pan });
    k.hiss(at, dur, v * 0.6, 1500, 1200, { attack: 0.01, q: 2, wet: 0.2, pan });
  };
  DRAWN.slice(0, 6).forEach((at, i) => {
    scratch(at, 0.05, 0.62, -0.1);
    if (i > 2) scratch(at + 0.05, 0.035, 0.55, 0.05); // a cross is two strokes
  });
  scratch(DRAWN[6], 0.1, 0.6, 0.2);
  scratch(DRAWN[9], 0.3, 0.66, -0.05);
  // the whistle
  for (let i = 0; i < 7; i++)
    k.tone(SNAP - 0.12 + i * 0.022, 2850 + 130 * (i % 2), 2840 + 130 * (i % 2), 0.02, 0.3, {
      wet: 0.5,
    });
  whoosh(k, GO - 0.02, 0.48, 0.72, 900);
  // it spins
  for (let i = 0; i < 7; i++)
    k.hiss(GO + 0.04 + i * 0.06, 0.03, 0.16, 640 + 40 * i, 420, {
      attack: 0.02,
      q: 1.6,
      wet: 0.3,
      pan: 0.05 * i,
    });
  thunk(k, PLIP, 1.35);
  k.hiss(PLIP + 0.01, 0.2, 0.42, 420, 240, { type: "lowpass", wet: 0.5 }); // the cloth gives
  for (let i = 0; i < 5; i++)
    k.tone(PLIP + 0.03 + i * 0.035, 980 + i * 60, 980 + i * 60, 0.03, 0.2, {
      type: "square",
      cut: 2600,
      wet: 0.4,
      pan: 0.3,
    });
  whoosh(k, T.flick - 0.06, 0.36, 0.6, 1000);
}

/** The throw: away from us and through. */
function thrownBall(t: number): Thing {
  const k = ramp(t, GO, PLIP);
  const s = Math.max(0, t - PLIP);
  const far = 1 - (1 - k) ** 1.5;
  return {
    prop: 0,
    x: mix(318, BULL[0], k) - 26 * s,
    y: mix(640, BULL[1], far) + 60 * s + 900 * s * s,
    z: mix(180, -560, far),
    scale: mix(2.5, 0.52, far),
    turn: -0.9 + t * 24 * +(s <= 0) + s * 9,
    sy: 0.92,
    light: 0.3 * (1 - k),
    behind: true,
  };
}

/** Chalk dust where the hand is. */
function chalkDust(t: number, f: Frame, m: IntroMeta, put: Put) {
  DRAWN.forEach((at, i) => {
    const r = nth(m.props, i + 1);
    const s = t - at;
    if (s < 0 || s > 0.5) return;
    for (let j = 0; j < 3; j++)
      put({
        x: r[0] + r[2] * rnd(i * 3 + j) + (rnd(j + i) - 0.5) * 26 * s,
        y: r[1] + r[3] * rnd(i + j * 5) - 26 * s,
        z: onGround(m, r[1]) + 10,
        size: 3 + 12 * s,
        color: i > 2 && i < 5 ? [0.9, 0.9, 0.9] : [1, 0.45, 0.72],
        alpha: 0.22 * (1 - s / 0.5) * f.lights,
        kind: 0,
      });
  });
}

/** The glow the ball leaves behind it. */
function wake(t: number, put: Put) {
  const k = ramp(t, GO, PLIP);
  if (k <= 0 || k >= 1) return;
  for (let i = 0; i < 44; i++) {
    const u = clamp(k - 0.05 - 0.007 * i);
    const e = 1 - (1 - u) ** 1.5;
    put({
      x: mix(318, BULL[0], u),
      y: mix(640, BULL[1], e),
      z: mix(180, -560, e),
      size: 17 * (1 - i / 50) * mix(1.6, 0.7, e),
      color: [1, 0.35, 0.62],
      alpha: 0.13 * (1 - i / 44),
      kind: 0,
    });
  }
}

export const playbook: Make = (m) => {
  const ball = middle(nth(m.props, 0));
  return {
    open: {
      beats: [DRAWN[0], DRAWN[3], DRAWN[9], PLIP],
      plip: PLIP + 0.14,
      blur: 0,
      thuds: [[PLIP, 0.85]],
      camera,
      pool,
      digits: {
        text: (t) => String(Math.round(89 * outCubic(ramp(t, PLIP, PLIP + 0.2)))).padStart(2, "0"),
        quad: [
          [479, 337],
          [516.5, 336],
          [478, 365],
        ],
      },
      sound,
    },
    things(t) {
      const out = chalk(t, m);
      if (t >= GO && t < T.boom[0]) out.push(thrownBall(t));
      // and it comes back out of the dark, over his cap, to where the card has it
      const k = ramp(t, T.flick - 0.08, T.name[0] - 0.04);
      if (k > 0 || t < 0)
        out.push({
          prop: 0,
          x: mix(600, ball[0], outCubic(k)),
          y: mix(-110, ball[1], outCubic(k)),
          z: mix(160, -80, k),
          scale: mix(2.6, 1, outCubic(k)) * (1 + 0.1 * hit(t, T.name[0], 0.06) * +(t >= T.name[0])),
          turn: 9 * (1 - k),
        });
      return out;
    },
    bits(t, f, put) {
      chalkDust(t, f, m, put);
      wake(t, put);
      drops(t, PLIP, put, {
        x: BULL[0],
        y: BULL[1],
        z: -540,
        n: 24,
        power: 260,
        color: [1, 0.5, 0.7],
        spread: 6.2,
        seed: 31,
        size: 1.5,
        g: 500,
        life: 0.5,
      });
    },
  };
};
