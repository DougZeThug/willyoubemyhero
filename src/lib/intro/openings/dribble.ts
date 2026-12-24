// Three bounces on the floor of the court, and the ball is taken up out of the picture.
import { bounce, whoosh } from "../noises";
import { T, clamp, inOut, mix, ramp, smooth } from "../timeline";
import type { Make, P } from "../types";
import { dust, onGround, thrown } from "./shared";

const BEATS = [0.42, 0.92, 1.36] as const;
const PLIP = 2.2;
const FLOOR = 590;
const R = 27;
const SPOTS = [
  [344, FLOOR],
  [366, FLOOR],
  [380, FLOOR],
] as const satisfies readonly P[];

/** Where the ball touches down, or would. */
function under(t: number): P {
  if (t < BEATS[0]) {
    const s = BEATS[0] - t;
    return [SPOTS[0][0] - s * 40, FLOOR - s * 700 - 1100 * s ** 2 * 0.3];
  }
  if (t < BEATS[1]) return thrown(t, BEATS[0], BEATS[1], SPOTS[0], SPOTS[1], 3300);
  if (t < BEATS[2]) return thrown(t, BEATS[1], BEATS[2], SPOTS[1], SPOTS[2], 3500);
  const s = t - BEATS[2];
  return [SPOTS[2][0] - 30 * s, FLOOR - 700 * s + 330 * s ** 2];
}

export const dribble: Make = (m) => {
  const z = onGround(m, FLOOR) + 12;
  return {
    enter: (near) => [
      0,
      84 * (1 - near) - 26 * Math.sin(near * Math.PI) * near,
      mix(-560, 40, near),
    ],
    open: {
      beats: BEATS,
      plip: PLIP,
      blur: 0.25,
      thuds: BEATS.map((at, i) => [at, 0.3 + i * 0.12]),
      camera: (t) => ({
        fx: mix(388, 372, smooth(ramp(t, 0, 2))),
        fy: mix(520, 505, smooth(ramp(t, 0, 1.3))) - 215 * inOut(ramp(t, 1.4, 2.16)),
        zoom: mix(1.12, 1.32, smooth(ramp(t, 0, 2))),
        eye: [mix(260, 430, smooth(ramp(t, 0, 2.1))), 480, 900],
      }),
      pool: (t) => ({ x: 366, y: 588 - 190 * smooth(ramp(t, 1.42, 2.1)), r: 128 }),
      sound(k) {
        BEATS.forEach((at, i) => bounce(k, at, 0.85 + i * 0.08));
        for (const at of [0.66, 1.13]) k.hiss(at, 0.035, 0.3, 900, 500, { q: 0.7, wet: 0.3 });
        whoosh(k, 1.5, 0.66, 0.26, 600);
        k.hiss(PLIP, 0.045, 0.85, 1500, 700, { q: 0.5, wet: 0.5 }); // both hands
        k.tone(PLIP, 240, 130, 0.07, 0.6, { wet: 0.4 });
        k.tone(T.flick - 0.16, 2100, 2700, 0.12, 0.14, { attack: 0.02, wet: 0.5 });
      },
    },
    things(t) {
      if (t < 0 || t > PLIP + 0.3) return [];
      const [x, y] = under(t);
      const h = clamp((FLOOR - y) / 200);
      const flat = BEATS.some((at) => Math.abs(t - at) < 0.022);
      return [
        {
          ball: "basket",
          x,
          y: y - R * (flat ? 0.84 : 1),
          z,
          r: R,
          turn: t * 5,
          dir: flat ? [0, 1] : [0, 0],
          sy: flat ? 0.84 : 1,
          shadow: {
            x: x + h * 14,
            y: FLOOR + 3,
            z,
            size: 17 * (1 + h * 0.7),
            k: 0.8 * (1 - h * 0.8),
          },
        },
      ];
    },
    bits(t, _f, put) {
      BEATS.forEach((at, i) =>
        dust(t, at, put, {
          x: 344 + i * 18,
          y: FLOOR,
          z,
          color: [0.4, 0.44, 0.5],
          power: 0.7,
          seed: i * 11,
        }),
      );
    },
  };
};
