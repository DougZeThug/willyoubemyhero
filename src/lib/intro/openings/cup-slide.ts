// A cup slid down the bar, tapped twice into place and flipped out of the light.
import { clack, whoosh } from "../noises";
import { T, hit, mix, nth, outCubic, ramp, rnd, smooth } from "../timeline";
import type { Make, P, Thing } from "../types";
import { drops, middle, struck } from "./shared";

/** Upright, for a cup the card shows tipped over. */
const UP = -0.64;
/** From its foot to its middle. */
const TALL = 41;
const TAPS = [1.52, 1.82] as const;
const PLIP = 2.14;

/** Where its foot stands. */
function spot(t: number): P {
  const k = outCubic(ramp(t, 0.28, 1.28));
  const x =
    mix(600, 356, k) -
    11 * outCubic(ramp(t, TAPS[0], TAPS[0] + 0.09)) -
    11 * outCubic(ramp(t, TAPS[1], TAPS[1] + 0.09));
  return [x, mix(431, 449, (600 - x) / 266)];
}

function sliding(t: number, z: number): Thing[] {
  if (t < 0.28) return [];
  const s = Math.max(0, t - PLIP);
  const [x, y] = spot(t);
  const lean =
    0.07 * (hit(t, TAPS[0], 0.07) - hit(t, TAPS[1], 0.07)) -
    0.05 * (1 - ramp(t, 0.28, 1.28)) * +(t < 1.28);
  return [
    {
      prop: 0,
      x: x + s * 60,
      y: y - TALL - 760 * s + 500 * s * s,
      z,
      turn: UP + lean + s * 11,
      shadow: { x: x + 5, y, z, size: 30, k: 0.75 * (1 - ramp(s, 0, 0.12)) },
    },
  ];
}

export const cupSlide: Make = (m) => {
  const home = middle(nth(m.props, 0));
  return {
    open: {
      beats: [0.45, ...TAPS],
      plip: PLIP,
      blur: 1,
      camera: (t) => ({
        fx: mix(470, 372, smooth(ramp(t, 0.1, 1.35))),
        fy: 428,
        zoom: mix(1.15, 1.42, smooth(ramp(t, 0, 2.1))),
        eye: [mix(540, 330, smooth(ramp(t, 0, 2))), 430, 820],
      }),
      pool: (t) => ({ x: mix(spot(t)[0], 380, 0.4), y: 452, r: 108 }),
      sound(k) {
        k.hiss(0.26, 0.72, 0.5, 1500, 420, { attack: 0.24, q: 1.1, wet: 0.35, pan: 0.35 });
        k.hiss(0.26, 0.7, 0.34, 330, 150, { attack: 0.2, type: "lowpass", wet: 0.2 });
        for (let i = 0; i < 12; i++)
          k.tone(
            0.34 + i * i * 0.0068 + i * 0.012,
            520 + 90 * rnd(i),
            430,
            0.03,
            0.11 * (1 - i / 14),
            { wet: 0.4 },
          );
        TAPS.forEach((at) => clack(k, at, 0.62, 560));
        whoosh(k, PLIP - 0.02, 0.4, 0.62, 1300);
        clack(k, PLIP, 0.5, 820);
        whoosh(k, T.name[0] - 0.36, 0.36, 0.4, 1500);
        clack(k, T.name[0], 0.9, 540);
      },
    },
    things(t) {
      const z = 58;
      if (t < 0) return [];
      if (t < T.boom[0]) return sliding(t, z);
      // and it comes back down as the first name lands
      const k = ramp(t, T.name[0] - 0.34, T.name[0]);
      if (k <= 0) return [];
      return [
        ...struck(t, m, T.name[0], z - 6),
        {
          prop: 0,
          x: mix(500, home[0], k),
          y: home[1] - 210 * (1 - k * k),
          z,
          turn: 7.2 * (1 - k),
          scale: mix(1.5, 1, k) * (1 + 0.1 * hit(t, T.name[0], 0.05) * +(t >= T.name[0])),
        },
      ];
    },
    bits: (t, _f, put) =>
      drops(t, T.name[0], put, {
        x: 440,
        y: 372,
        z: 70,
        n: 22,
        power: 380,
        color: [0.62, 0.16, 0.24],
        spread: 2.6,
        seed: 5,
      }),
  };
};
