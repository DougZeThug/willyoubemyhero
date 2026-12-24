// A ball hits a cup, runs round and round its rim, and drops in.
import { clamp, hit, mix, nth, outCubic, ramp, rnd } from "../timeline";
import type { Make, Rect, Thing } from "../types";
import { TAU, drops, middle, push, thrown } from "./shared";

/** The mouth of the cup: its middle and its radii. */
const CUP: Rect = [270, 472, 41, 9.5];
const Z = 34;
const PLIP = 2.12;
/** Onto the rim, and off it. */
const ON = 0.92;
const OFF = 2.0;
/** How far round it has got, `k` of the way through. */
const round = (k: number) => Math.PI + TAU * 2.62 * k ** 1.22;

function ball(t: number): Thing {
  const r = 14.5;
  const [cx, cy] = CUP;
  if (t < 0.5) {
    const s = 0.5 - t;
    return { ball: "pong", x: 306 + s * 46, y: 459 - s * 560 - 750 * s ** 2, z: Z, r };
  }
  if (t < ON) {
    const [x, y] = thrown(t, 0.5, ON, [306, 459], [233, 462], 1250);
    return { ball: "pong", x, y, z: Z, r };
  }
  if (t < OFF) {
    const k = ramp(t, ON, OFF);
    const a = round(k);
    const wide = 1 - 0.42 * k * k;
    return {
      ball: "pong",
      x: cx + Math.cos(a) * 37 * wide,
      y: cy - 9 + 11 * k * k + Math.sin(a) * 9 * wide,
      z: Z,
      r: r * (1 + 0.05 * Math.sin(a)),
      hole: Math.sin(a) > 0.2 && k > 0.55 ? CUP : undefined,
    };
  }
  const s = t - OFF;
  return {
    ball: "pong",
    x: cx - 14 + s * 20,
    y: cy + 2 + 40 * s + 900 * s * s,
    z: Z,
    r: r * (1 - s),
    hole: CUP,
  };
}

export const rim: Make = (m) => {
  const home = middle(nth(m.props, 0));
  return {
    open: {
      beats: [0.5, ON, 1.55],
      plip: PLIP,
      blur: 1,
      camera: push([312, 420, 1.3, [220, 420, 820]], [292, 446, 1.75, [400, 400, 820]], 2.2),
      pool: () => ({ x: 286, y: 478, r: 100 }),
      glow: { at: [CUP[0], CUP[1], 46, 16], color: [0.75, 0.7, 1] },
      sound(k) {
        const click = (at: number, v: number, f: number, pan = 0) => {
          k.tone(at, f, f * 0.96, 0.05, v, { wet: 0.45, pan });
          k.tone(at, f * 2.3, f * 2.2, 0.02, v * 0.4, { wet: 0.4, pan });
          k.hiss(at, 0.012, v * 0.7, 3400, 2300, { q: 0.6, wet: 0.3, pan });
        };
        click(0.5, 0.8, 1120, 0.2);
        click(ON, 0.7, 1040, -0.2);
        for (let i = 0; i < 44; i++) {
          const u = i / 44;
          click(
            mix(ON + 0.02, OFF, u),
            0.1 + 0.12 * rnd(i) + 0.05 * u,
            760 + 330 * u + 70 * rnd(i * 3),
            Math.cos(round(u)) * 0.5,
          );
        }
        k.hiss(ON, 0.2, 0.2, 700, 1400, { attack: OFF - ON - 0.1, q: 3, wet: 0.3 });
        k.tone(PLIP, 340, 1150, 0.08, 0.5, { wet: 0.55 });
        k.tone(PLIP + 0.07, 560, 1600, 0.05, 0.24, { wet: 0.55 });
        k.hiss(PLIP, 0.3, 0.55, 2600, 800, { q: 0.6, wet: 0.5 });
      },
    },
    things(t, f) {
      const out: Thing[] = [];
      if (t >= 0 && t < PLIP + 0.14) out.push(ball(t));
      // the splash it makes is the one on the card
      if (m.fx && t >= PLIP) {
        const [x, y] = middle(m.fx);
        const grow = clamp((t - PLIP) / 0.09);
        const sy = t < PLIP + 0.5 ? outCubic(grow) * (1 + 0.12 * Math.sin(grow * Math.PI)) : 1;
        out.push({
          prop: "fx",
          x,
          y: y + ((1 - sy) * m.fx[3]) / 2,
          z: Z - 4,
          sy,
          light: 0.8 * hit(t, PLIP, 0.1),
        });
      }
      if (f.flick > 0) {
        const k = 1 - f.flick;
        out.push({
          prop: 0,
          x: home[0] + 6 * k,
          y: home[1] - 90 * k,
          z: 90 + f.player.at[2],
          asPrinted: true,
        });
      }
      return out;
    },
    bits: (t, _f, put) =>
      drops(t, PLIP, put, {
        x: 252,
        y: 462,
        z: 40,
        n: 22,
        power: 330,
        color: [0.86, 0.84, 0.92],
        seed: 9,
      }),
  };
};
