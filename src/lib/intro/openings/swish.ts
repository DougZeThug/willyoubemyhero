// Two bounces in the dark and a long shot: nothing but net.
import { bounce, whoosh } from "../noises";
import { hit, mix, nth, ramp } from "../timeline";
import type { Make, P, Thing } from "../types";
import { middle, push, thrown } from "./shared";

const Z = -620;
const SHOT = 1.02;
const PLIP = 1.98;
const RIM: P = [271, 98];

export const swish: Make = (m) => {
  const net = middle(nth(m.props, 0));
  return {
    enter: (near) => [-26 * (1 - near), 170 * (1 - near), mix(-560, 40, near)], // up, not forward
    open: {
      beats: [0.38, 0.8, PLIP],
      plip: PLIP + 0.16,
      blur: 0.12,
      thuds: [
        [0.38, 0.25],
        [0.8, 0.35],
      ],
      camera: push([342, 190, 1.12, [420, 330, 1000]], [300, 138, 1.62, [330, 250, 1000]], 2.0),
      pool: () => ({ x: 276, y: 118, r: 118, shape: 0.95 }),
      sound(k) {
        bounce(k, 0.38, 0.8);
        bounce(k, 0.8, 0.95);
        k.tone(SHOT - 0.03, 2350, 2900, 0.09, 0.12, { attack: 0.02, wet: 0.5 }); // a shoe on the court
        whoosh(k, SHOT, 0.8, 0.16, 500);
        k.hiss(PLIP, 0.13, 1, 4200, 2300, { q: 0.7, attack: 0.02, wet: 0.5, pan: -0.1 });
        k.hiss(PLIP + 0.09, 0.2, 0.62, 2600, 1200, { q: 0.8, attack: 0.03, wet: 0.5, pan: -0.1 });
        k.tone(PLIP + 0.03, 96, 60, 0.16, 0.4, { wet: 0.4, heavy: true });
      },
    },
    things(t) {
      const out: Thing[] = [];
      if (t >= SHOT && t < PLIP + 0.4) {
        const k = ramp(t, SHOT, PLIP);
        const s = t - PLIP;
        const [x, y] =
          s < 0
            ? thrown(t, SHOT, PLIP, [505, 330], RIM, 1150)
            : [RIM[0] - 2, RIM[1] + 170 * s + 700 * s * s];
        out.push({
          ball: "basket",
          x,
          y,
          z: Z,
          r: mix(36, 21, k ** 0.6),
          turn: -t * 9,
          behind: true,
        });
      }
      out.push({
        prop: 0,
        x: net[0],
        y: net[1],
        z: Z,
        behind: true,
        sx: 1 - 0.12 * hit(t, PLIP + 0.1, 0.12) * +(t > PLIP + 0.02),
        sy: 1 + 0.12 * Math.sin((t - PLIP) * 22) * hit(t, PLIP, 0.16) * +(t >= PLIP),
      });
      return out;
    },
  };
};
