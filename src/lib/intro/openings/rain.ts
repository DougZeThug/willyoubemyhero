// Five balls come bouncing over the table; four miss, and the last one goes in.
import { whoosh } from "../noises";
import { T, clamp, hit, mix, nth, outCubic, ramp, smooth } from "../timeline";
import type { IntroMeta } from "../intro-file";
import type { Make, P, Rect, Thing } from "../types";
import type { Kit } from "../sound";
import { drops, middle, onTable, push, thrown } from "./shared";

/** The mouth of the cup: its middle and its radii. */
const CUP: Rect = [243.5, 401, 21, 8];
const PLIP = 2.14;
const R = 13.5;
/** Which ball goes in. */
const WINNER = 4;

/** From when to when, from where to where, and how hard it falls. */
type Hop = readonly [t0: number, t1: number, p: P, q: P, g: number];
const BALLS: readonly (readonly [Hop, ...Hop[]])[] = [
  [
    [0.12, 0.4, [296, 250], [322, 546], 1500],
    [0.4, 0.74, [322, 546], [414, 556], 1900],
    [0.74, 0.98, [414, 556], [492, 610], 1900],
  ],
  [
    [0.34, 0.62, [404, 220], [297, 416], 1500],
    [0.62, 0.98, [297, 416], [372, 540], 1700],
    [0.98, 1.24, [372, 540], [452, 585], 1900],
  ],
  [
    [0.62, 0.88, [214, 230], [330, 558], 1500],
    [0.88, 1.16, [330, 558], [372, 566], 1900],
    [1.16, 1.36, [372, 566], [410, 600], 1900],
  ],
  [
    [0.86, 1.1, [330, 200], [376, 391], 1500],
    [1.1, 1.46, [376, 391], [306, 552], 1700],
    [1.46, 1.7, [306, 552], [262, 610], 1900],
  ],
  [
    [1.12, 1.4, [440, 210], [331, 391], 1500],
    [1.4, PLIP, [331, 391], [CUP[0], CUP[1]], 1150],
  ],
];

const depth = (m: IntroMeta, y: number) => onTable(m, Math.min(y, 560)) + 8;

/** One hop. `sinking`: the one that ends inside the cup rather than on something. */
function hopping(t: number, hop: Hop, sinking: boolean, m: IntroMeta): Thing {
  const [a, b, p, q, g] = hop;
  const [x, y] = thrown(t, a, b, p, q, g);
  const k = ramp(t, a, b);
  const onTop = q[1] > 430;
  return {
    ball: "pong",
    x,
    y: y - R * 0.8 * (sinking ? 1 - k : 1),
    z: mix(depth(m, p[1] < 380 ? q[1] : p[1]), depth(m, q[1]), k),
    r: R,
    shadow: onTop
      ? {
          x: q[0] + (x - q[0]) * 0.6,
          y: q[1] + 2,
          z: depth(m, q[1]),
          size: 11 + 14 * clamp((q[1] - y) / 200),
          k: 0.6 * (1 - clamp((q[1] - y) / 220)),
        }
      : undefined,
  };
}

function balls(t: number, m: IntroMeta): Thing[] {
  const out: Thing[] = [];
  for (const [i, hops] of BALLS.entries()) {
    const at = hops.findIndex(([a, b]) => t >= a && t < b);
    if (at >= 0) {
      out.push(hopping(t, nth(hops, at), i === WINNER && at === 1, m));
      continue;
    }
    const s = t - PLIP;
    if (i === WINNER && s >= 0 && s < 0.16)
      out.push({
        ball: "pong",
        x: CUP[0],
        y: CUP[1] + 60 * s + 900 * s * s,
        z: depth(m, CUP[1]) - 4,
        r: R * (1 - s),
        hole: CUP,
      });
  }
  return out;
}

/** The splash it makes is the one on the card. */
function splash(t: number, m: IntroMeta): Thing[] {
  if (!m.fx || (t >= 0 && t < PLIP)) return [];
  const [x, y] = middle(m.fx);
  const grow = t < 0 ? 1 : clamp((t - PLIP) / 0.1);
  const sy = t < 0 || t > PLIP + 0.5 ? 1 : outCubic(grow) * (1 + 0.12 * Math.sin(grow * Math.PI));
  return [
    {
      prop: "fx",
      x,
      y: y + ((1 - sy) * m.fx[3]) / 2,
      z: depth(m, CUP[1]) - 6,
      sy,
      light: 0.8 * hit(t, PLIP, 0.1),
    },
  ];
}

function sound(k: Kit) {
  BALLS.forEach((hops, i) =>
    hops.forEach(([, end, , q], j) => {
      if (i === WINNER && j === 1) return;
      const onCup = q[1] < 430;
      const v = nth([0.8, 0.5, 0.3], j);
      const pan = (q[0] - 340) / 260;
      k.tone(end, onCup ? 1130 : 820, onCup ? 1080 : 760, 0.045, v, { wet: 0.45, pan });
      k.tone(end, onCup ? 2600 : 1900, onCup ? 2480 : 1800, 0.018, v * 0.4, { wet: 0.4, pan });
      k.hiss(end, 0.012, v * 0.8, 3600, 2400, { q: 0.6, wet: 0.3, pan });
    }),
  );
  k.hiss(1.42, 0.06, 0.18, 500, 1300, { attack: 0.6, q: 1.6, wet: 0.4 }); // everybody holds their breath
  k.tone(PLIP, 340, 1150, 0.08, 0.6, { wet: 0.55 });
  k.tone(PLIP + 0.07, 560, 1600, 0.05, 0.28, { wet: 0.55 });
  k.hiss(PLIP, 0.3, 0.6, 2600, 800, { q: 0.6, wet: 0.5 });
  whoosh(k, T.flick - 0.02, 0.3, 0.34, 1300);
  k.tone(T.name[0], 820, 760, 0.05, 0.5, { wet: 0.4 });
}

export const rain: Make = (m) => {
  const home = middle(nth(m.props, 0));
  const line = middle(nth(m.props, 1));
  return {
    open: {
      beats: BALLS.map(([first]) => first[1]),
      plip: PLIP,
      blur: 1,
      thuds: [[PLIP, 0.3]],
      camera: push([330, 452, 1.22, [430, 430, 860]], [282, 424, 1.78, [250, 400, 820]], 2.1),
      pool: (t) => ({
        x: mix(322, 268, smooth(ramp(t, 1.2, PLIP))),
        y: mix(486, 440, smooth(ramp(t, 1.2, PLIP))),
        r: 128,
        shape: 1.3,
      }),
      glow: { at: [CUP[0], CUP[1], 34, 14], color: [1, 0.68, 0.3] },
      sound,
    },
    things(t) {
      const out = [...(t >= 0 && t < T.boom[0] ? balls(t, m) : []), ...splash(t, m)];
      const k = ramp(t, T.flick, T.name[0]);
      if (k <= 0 && t >= 0) return out;
      const z = 96;
      if (k >= 1 || t < 0) out.push({ prop: 1, x: line[0], y: line[1], z: z - 4 });
      out.push({
        prop: 0,
        x: mix(268, home[0], k),
        y: mix(212, home[1], k * k),
        z,
        scale: mix(0.7, 1, k) * (1 + 0.14 * hit(t, T.name[0], 0.06) * +(t >= T.name[0])),
      });
      return out;
    },
    bits: (t, _f, put) =>
      drops(t, PLIP, put, {
        x: CUP[0],
        y: CUP[1] - 6,
        z: 10,
        n: 26,
        power: 340,
        color: [0.96, 0.68, 0.3],
        seed: 77,
      }),
  };
};
