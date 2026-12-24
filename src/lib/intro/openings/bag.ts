// A bag lands short on the board, slides up it, teeters on the lip and drops through.
import { whoosh } from "../noises";
import { T, hit, mix, nth, outCubic, ramp, smooth } from "../timeline";
import type { Make, P, Rect, Thing } from "../types";
import { middle, onTable, push, thrown } from "./shared";

const SLAP = 0.72;
const STOP = 1.3;
const PLIP = 2.0;
const HOLE: Rect = [493, 478.5, 18, 9.8];
/** Where it lands, where it stops, and the hole. */
const LANDS: P = [430, 548];
const RESTS: P = [474, 500];
const DROPS: P = [493, 480];

type Lie = { x: number; y: number; s: number; turn: number; sy: number };

function lie(t: number): Lie {
  if (t < SLAP) {
    const k = ramp(t, 0.24, SLAP);
    const [x, y] = thrown(t, 0.24, SLAP, [250, 660], LANDS, 1500);
    return { x, y, s: mix(1.2, 0.5, k), turn: 0.5 - (1 - k) * 5, sy: mix(1, 0.82, k) };
  }
  if (t < 1.7) {
    const k = outCubic(ramp(t, SLAP, STOP));
    return {
      x: mix(LANDS[0], RESTS[0], k),
      y: mix(LANDS[1], RESTS[1], k),
      s: mix(0.5, 0.38, k),
      turn: 0.5 - 0.35 * k + 0.05 * Math.sin((t - STOP) * 26) * +(t > STOP) * ramp(t, 1.4, 1.72),
      sy: 0.82 - 0.2 * hit(t, SLAP, 0.05),
    };
  }
  // over the front lip first, then down behind it
  const k = ramp(t, 1.7, 1.9);
  const s0 = Math.max(0, t - 1.9);
  return {
    x: mix(RESTS[0], DROPS[0], smooth(k)),
    y: mix(RESTS[1], DROPS[1] - 2, k * (0.4 + 0.6 * k)) + 2600 * s0 * s0,
    s: mix(0.38, 0.25, k) * (1 - s0),
    turn: 0.15 + 0.5 * k,
    sy: 0.82,
  };
}

function shadow(t: number, { x, y, s }: Lie, z: number): Thing["shadow"] {
  if (t >= 1.86) return undefined;
  // on its way down the shadow waits on the board for it
  if (t < SLAP) {
    const near = ramp(t, 0.4, SLAP);
    return { x: mix(330, 432, near), y: 566, z, size: 62 * s, k: 0.5 * near };
  }
  return { x: x + 3, y: y + 17 * s * 2, z, size: 62 * s, k: 0.7 };
}

export const bag: Make = (m) => {
  const home = middle(nth(m.props, 0));
  return {
    open: {
      beats: [SLAP, STOP, 1.72],
      plip: PLIP,
      blur: 1,
      thuds: [[SLAP, 0.8]],
      camera: push([420, 500, 1.15, [260, 470, 820]], [462, 486, 1.6, [500, 420, 800]], 2.0),
      pool: (t) => ({
        x: mix(430, 478, smooth(ramp(t, SLAP, STOP))),
        y: mix(545, 500, smooth(ramp(t, SLAP, STOP))),
        r: 104,
        shape: 1.5,
      }),
      sound(k) {
        whoosh(k, 0.3, 0.42, 0.45, 700);
        k.tone(SLAP, 150, 70, 0.17, 1, { wet: 0.4, heavy: true });
        k.hiss(SLAP, 0.07, 0.95, 1100, 420, { q: 0.5, wet: 0.45 });
        k.hiss(SLAP + 0.02, 0.38, 0.42, 1700, 520, { attack: 0.08, q: 0.9, wet: 0.25 });
        // it thinks about it
        for (let i = 0; i < 9; i++)
          k.tone(1.42 + i * 0.035 * (1 + i * 0.1), 210 + 20 * (i % 2), 190, 0.03, 0.08, {
            wet: 0.3,
          });
        k.hiss(1.74, 0.12, 0.3, 900, 500, { attack: 0.1, q: 1, wet: 0.2 });
        k.tone(PLIP, 118, 58, 0.34, 1, { wet: 0.6, heavy: true });
        k.hiss(PLIP, 0.09, 0.6, 700, 260, { q: 0.6, wet: 0.6 });
        whoosh(k, T.flick - 0.1, 0.42, 0.6, 700);
        k.hiss(T.name[0], 0.08, 0.7, 1000, 400, { q: 0.5, wet: 0.4 });
      },
    },
    things(t) {
      if (t < 0.24) return [];
      if (t < T.boom[0]) {
        const at = lie(t);
        const { x, y, s, turn, sy } = at;
        const z = onTable(m, Math.min(y, 552)) + 8;
        const hole = t > 1.9 ? HOLE : undefined;
        return [{ prop: 0, x, y, z, scale: s, turn, sy, hole, shadow: shadow(t, at, z) }];
      }
      const k = ramp(t, T.flick - 0.08, T.name[0]);
      if (k <= 0) return [];
      const e = k * k;
      const big = 1 + 0.2 * hit(t, T.name[0], 0.07) * +(t >= T.name[0]);
      const out: Thing[] = [];
      if (m.fx) {
        const [x, y] = middle(m.fx);
        out.push({ prop: "fx", x, y, z: 100, alpha: ramp(k, 0.6, 1) });
      }
      out.push({
        prop: 0,
        x: mix(290, home[0], e),
        y: mix(330, home[1], e) - 30 * Math.sin(k * Math.PI),
        z: 118,
        scale: mix(0.22, 1, e) * big,
        turn: 2.6 * (1 - e),
      });
      return out;
    },
  };
};
