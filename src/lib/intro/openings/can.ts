// A can held up in the dark: three taps on the lid, then it is cracked open.
import { T, clamp, hit, mix, outCubic, rnd } from "../timeline";
import type { Make, V3 } from "../types";
import { drops, middle, push } from "./shared";

const TAPS = [0.42, 0.72, 1.02] as const;
const CRACK = 1.72;
const LIP = { x: 254, y: 92 };
const FOAM: V3 = [0.98, 0.66, 0.2];

export const can: Make = (m) => ({
  enter: (near) => [0, 18 * (1 - near), mix(-560, 40, near)],
  open: {
    beats: [...TAPS, CRACK],
    plip: 2.3,
    blur: 1,
    withPlayer: () => [0, 0, 0],
    thuds: [[CRACK, 0.55]],
    camera: push([272, 158, 1.7, [360, 260, 900]], [262, 140, 2.25, [280, 200, 860]], 1.9),
    pool: () => ({ x: 254, y: 138, r: 74, shape: 0.82, k: 1.02 }),
    glow: { at: [LIP.x, LIP.y, 40, 20], color: [1, 0.7, 0.3] },
    sound(k) {
      TAPS.forEach((at, i) => {
        for (const [j, f] of [2280, 3710, 5450].entries())
          k.tone(at, f + i * 60, f * 0.99, 0.1 - j * 0.025, 0.34 / (1 + j * 0.7), { wet: 0.4 });
        k.tone(at, 310, 240, 0.04, 0.4, { wet: 0.2 });
      });
      k.tone(CRACK - 0.2, 3100, 2700, 0.03, 0.3, { wet: 0.3 });
      k.hiss(CRACK - 0.2, 0.02, 0.4, 3800, 3000, { q: 1, wet: 0.2 });
      k.hiss(CRACK, 0.05, 1.5, 3000, 5200, { q: 0.4, wet: 0.4 });
      k.tone(CRACK, 1500, 260, 0.06, 0.9, { wet: 0.4, heavy: true });
      k.hiss(CRACK + 0.03, 0.62, 0.72, 6200, 4300, { q: 0.5, attack: 0.02, wet: 0.35 });
      k.hiss(CRACK + 0.1, 0.5, 0.2, 9000, 7000, { q: 0.8, attack: 0.1, wet: 0.3 });
      k.hiss(T.name[0], 0.5, 0.5, 5600, 3600, { q: 0.5, wet: 0.4 });
    },
  },
  things(t, f) {
    if (!m.fx) return [];
    // it goes off a second time under the first name
    const at = t < T.boom[0] ? CRACK : T.name[0];
    if (t < at) return [];
    const [x, y] = middle(m.fx);
    const k = outCubic(clamp((t - at) / 0.1));
    return [
      {
        prop: "fx",
        x: mix(LIP.x, x, k),
        y: mix(LIP.y, y, k),
        z: 90 + f.player.at[2],
        scale: k * (1 + 0.25 * hit(t, at, 0.06)),
        light: 0.9 * hit(t, at, 0.2) + 0.25 * +(t < T.boom[0]) * f.lights,
        behind: true,
      },
    ];
  },
  bits(t, _f, put) {
    for (const at of [CRACK, T.name[0]]) {
      drops(t, at, put, {
        x: LIP.x,
        y: LIP.y,
        z: 95,
        n: 46,
        power: 420,
        color: FOAM,
        spread: 2.5,
        seed: at * 7,
        size: 1.7,
        life: 0.85,
      });
      const s = t - at;
      if (s <= 0 || s >= 0.6) continue;
      for (let i = 0; i < 7; i++)
        put({
          x: LIP.x + (rnd(i * 3) - 0.5) * 60 * s * 3,
          y: LIP.y - 10 - 90 * s * (0.4 + rnd(i)),
          z: 92,
          size: 16 + 60 * s,
          color: [0.95, 0.86, 0.66],
          alpha: 0.2 * (1 - s / 0.6),
          kind: 0,
        });
    }
  },
});
