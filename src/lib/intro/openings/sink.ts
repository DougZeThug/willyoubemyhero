// A ball takes three bounces along the table and goes into the last cup, as the thrower sees it.
import { clamp, hit, mix, nth, outCubic, ramp, rnd, smooth } from "../timeline";
import type { Frame } from "../timeline";
import type { Make, P, Put, Rect, Thing } from "../types";
import { middle } from "./shared";

const TOCK = [0.5, 1.08, 1.55] as const;
const PLIP = 2.18;
const SPOTS = [
  [226, 574],
  [246, 579],
  [268, 583],
] as const satisfies readonly P[];
/** The mouth of the cup: its middle and its radii. */
const CUP: Rect = [431.5, 498, 45, 13.5];
const G = 1500;
const HOPS: readonly (readonly [number, number, P, P])[] = [
  [TOCK[0], TOCK[1], SPOTS[0], SPOTS[1]],
  [TOCK[1], TOCK[2], SPOTS[1], SPOTS[2]],
  [TOCK[2], PLIP, SPOTS[2], [CUP[0], CUP[1] - 4]],
];

type Ball = { x: number; y: number; ground: number; inCup: boolean };

function ball(t: number): Ball | null {
  if (t < 0 || t > PLIP + 0.14) return null;
  if (t < TOCK[0]) {
    const s = TOCK[0] - t;
    const [x, y] = SPOTS[0];
    return { x: x - s * 30, y: y - 0.5 * G * s * s - s * 540, ground: y, inCup: false };
  }
  // the last hop carries on past its end, down into the cup
  const i = t < TOCK[1] ? 0 : t < TOCK[2] ? 1 : 2;
  const [t0, t1, p, q] = nth(HOPS, i);
  const d = t1 - t0;
  const s = t - t0;
  return {
    x: i === 2 && s > d ? CUP[0] + (s - d) * 40 : mix(p[0], q[0], s / d),
    y: p[1] + ((q[1] - p[1] - 0.5 * G * d * d) / d) * s + 0.5 * G * s * s,
    ground: mix(p[1], q[1], s / d),
    inCup: i === 2 && s / d > 0.8,
  };
}

/** The blur behind it on the last hop, the long one. */
function trail(t: number): Thing[] {
  const out: Thing[] = [];
  if (t <= TOCK[2]) return out;
  for (let i = 1; i < 9; i++) {
    const p = ball(t - i * 0.016);
    if (!p || t - i * 0.016 < TOCK[2]) break;
    out.push({
      ball: "pong",
      x: p.x,
      y: p.y,
      z: 95,
      r: 14.5 * (1 - i * 0.07) * 1.1,
      alpha: 0.13 * (1 - i / 9),
      light: -1,
    });
  }
  return out;
}

function flying(t: number, b: Ball): Thing {
  const was = ball(Math.max(0, t - 1 / 60)) ?? b;
  const flat = TOCK.some((at) => Math.abs(t - at) < 0.02);
  const up = clamp((b.ground - b.y) / 170);
  return {
    ball: "pong",
    x: b.x,
    y: b.y,
    z: b.inCup ? 40 : 95,
    r: 14.5,
    dir: flat ? [0, 1] : [b.x - was.x, b.y - was.y],
    sy: flat ? 0.86 : 1 + Math.min(0.22, Math.hypot(b.x - was.x, b.y - was.y) * 0.018),
    hole: b.inCup ? CUP : undefined,
    shadow: b.inCup
      ? undefined
      : {
          x: b.x + up * 16,
          y: b.ground + 13,
          z: 95,
          size: 7 * (1 + up * 0.8),
          k: 0.75 * (1 - up * 0.75),
        },
  };
}

function splash(t: number, _f: Frame, put: Put) {
  const u = t - PLIP;
  if (u >= 0 && u <= 0.75)
    for (let i = 0; i < 30; i++) {
      const a = (rnd(i) - 0.5) * 1.7;
      const v = 170 + 270 * rnd(i + 40);
      const y = -Math.cos(a) * v * u + 0.5 * 1150 * u * u;
      // back under the rim it is inside the cup again
      if (y > 10) continue;
      put({
        x: CUP[0] + Math.sin(a) * v * u * 0.55,
        y: CUP[1] - 2 + y,
        z: 25,
        size: 1.4 + 2.8 * rnd(i + 80),
        color: [0.96, 0.62, 0.17],
        alpha: 1 - smooth(ramp(u, 0.25, 0.6)),
        kind: 3,
      });
    }
  if (u > 0 && u < 0.7)
    put({
      x: CUP[0],
      y: CUP[1] - 2,
      z: 25,
      size: 14 + 150 * outCubic(clamp(u / 0.3)),
      color: [1, 0.72, 0.32],
      alpha: 0.5 * hit(u, 0, 0.09),
      kind: 0,
      stretch: 1.3,
    });
}

export const sink: Make = (m) => {
  const piece = nth(m.props, 0);
  const home = middle(piece);
  return {
    open: {
      beats: TOCK,
      plip: PLIP,
      camera(t) {
        const over = smooth(ramp(t, TOCK[2] - 0.05, PLIP));
        const k = smooth(ramp(t, 0, PLIP));
        return {
          fx: mix(mix(292, 300, clamp(t / 1.5)), 392, over),
          fy: mix(418, 446, over),
          zoom: mix(1.1, 1.34, k),
          eye: [mix(210, 470, smooth(ramp(t, 0, PLIP + 0.3))), 470, 820],
        };
      },
      pool(t) {
        const b = ball(t);
        return { x: b ? mix(b.x, 262, 0.35) : 262, y: b ? b.ground : 580, r: 105 };
      },
      glow: { at: [431.5, 500, 46, 16], color: [1, 0.72, 0.3] },
      sound(k) {
        TOCK.forEach((at, i) => {
          const loud = 0.5 + i * 0.1;
          const pan = -0.3 + i * 0.12;
          k.tone(at, 1180, 940, 0.055, loud, { wet: 0.5, pan });
          k.tone(at, 2350, 2100, 0.025, loud * 0.45, { wet: 0.4, pan });
          k.hiss(at, 0.012, loud * 0.7, 3200, 2400, { q: 0.6, wet: 0.3 });
          k.tone(at, 190, 120, 0.05, loud * 0.5, { wet: 0.2 });
        });
        k.tone(PLIP, 380, 1250, 0.07, 0.42, { wet: 0.55, pan: 0.2 });
        k.tone(PLIP + 0.07, 620, 1700, 0.05, 0.2, { wet: 0.55, pan: 0.2 });
        k.hiss(PLIP, 0.22, 0.32, 2600, 900, { q: 0.7, wet: 0.5, pan: 0.2 });
      },
    },
    things(t, f) {
      const b = ball(t);
      const out = b ? [...trail(t), flying(t, b)] : [];
      if (f.flick > 0) {
        const k = 1 - f.flick;
        out.push({
          prop: 0,
          x: home[0] - 32 * k,
          y: home[1] - 46 * k,
          z: 40 + f.player.at[2] * 0.9,
          asPrinted: true,
          cut: piece[1] + piece[3] * mix(0.8, 1.05, f.flick),
        });
      }
      return out;
    },
    bits: splash,
  };
};
