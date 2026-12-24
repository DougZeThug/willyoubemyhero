// One cup flip, very slowly: time all but stops at the top, then it lands standing.
import { clack, thunk, whoosh } from "../noises";
import { T, hit, mix, nth, ramp, rnd } from "../timeline";
import type { Make, P } from "../types";
import { TAU, middle, push, struck, thrown } from "./shared";

/** On its head, for a cup the card shows tipped over. */
const OVER = -2.49;
const BEATS = [0.42, 0.98, 1.54] as const;
const PLIP = 2.12;
const SPOT: P = [318, 424];
/** From its foot to its middle. */
const TALL = 40;
const Z = 24;

function path(t: number): [number, number] {
  // quick off the hand, then time all but stops at the top
  const k = ramp(t, 0.3, PLIP);
  const u = k < 0.22 ? k * 1.75 : k < 0.8 ? 0.385 + (k - 0.22) * 0.4 : 0.617 + (k - 0.8) * 1.915;
  return thrown(u, 0, 1, [352, 520], [SPOT[0], SPOT[1] - TALL], 960);
}
const turn = (t: number) => OVER - (1 - ramp(t, 0.3, PLIP)) * (TAU + 2.6);

export const slowFlip: Make = (m) => {
  const home = middle(nth(m.props, 0));
  return {
    open: {
      beats: BEATS,
      plip: PLIP,
      blur: 1,
      thuds: [[PLIP, 0.8]],
      camera: push([330, 392, 1.3, [450, 420, 860]], [318, 372, 1.72, [300, 380, 820]], 2.1),
      pool: () => ({ x: 318, y: 386, r: 122, shape: 1.05 }),
      sound(k) {
        whoosh(k, 0.26, 0.34, 0.4, 1100);
        // a heartbeat
        BEATS.forEach((at) => {
          k.tone(at, 72, 40, 0.24, 1, { wet: 0.25, heavy: true });
          k.tone(at + 0.17, 62, 36, 0.26, 0.75, { wet: 0.25, heavy: true });
        });
        for (let i = 0; i < 9; i++)
          k.hiss(0.5 + i * 0.17, 0.09, 0.09, 420 + 60 * (i % 2), 260, {
            attack: 0.07,
            q: 1.4,
            wet: 0.5,
            pan: i % 2 ? 0.3 : -0.3,
          });
        k.hiss(0.5, 0.05, 0.16, 180, 900, { attack: 1.5, q: 1.4, wet: 0.3 });
        thunk(k, PLIP, 1.25);
        clack(k, PLIP, 0.6, 400);
        whoosh(k, T.name[0] - 0.36, 0.36, 0.4, 1200);
        clack(k, T.name[0], 0.85, 500);
      },
    },
    things(t) {
      if (t < 0.3) return [];
      if (t < T.boom[0]) {
        const [x, y] = path(t);
        const k = ramp(t, 1.6, PLIP);
        return [
          {
            prop: 0,
            x,
            y: y + 2.5 * hit(t, PLIP, 0.03) * +(t >= PLIP),
            z: Z,
            turn: turn(t),
            shadow: { x: SPOT[0] + 5, y: SPOT[1] + 1, z: Z, size: 24 + 18 * (1 - k), k: 0.75 * k },
          },
        ];
      }
      const k = ramp(t, T.name[0] - 0.36, T.name[0]);
      if (k <= 0) return [];
      return [
        ...struck(t, m, T.name[0], Z - 4),
        {
          prop: 0,
          x: mix(380, home[0], k),
          y: mix(500, home[1], k) - 190 * Math.sin(k * Math.PI) * (1 - 0.3 * k),
          z: Z,
          turn: 8 * (1 - k),
          scale: 1 + 0.12 * hit(t, T.name[0], 0.05) * +(t >= T.name[0]),
        },
      ];
    },
    bits(t, f, put) {
      if (t <= 0.4 || t >= PLIP + 0.1) return;
      // drops it threw off, hanging in the air with it
      for (let i = 0; i < 18; i++) {
        const born = 0.36 + 0.5 * rnd(i * 2.9);
        const s = t - born;
        if (s < 0) continue;
        const [x, y] = path(born);
        const a = rnd(i * 7.3) * TAU;
        const d = 1 - Math.exp(-2.4 * s);
        put({
          x: x + Math.cos(a) * 58 * d * (0.4 + rnd(i)),
          y: y + Math.sin(a) * 40 * d + 20 * s * s,
          z: Z + 10,
          size: 1.3 + 2 * rnd(i * 1.3),
          color: [0.95, 0.72, 0.28],
          alpha: 0.95 * f.lights,
          kind: 3,
        });
      }
    },
  };
};
