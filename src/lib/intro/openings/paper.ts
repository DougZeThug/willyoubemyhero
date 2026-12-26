// Three stat sheets, crumpled one after another and thrown at the mug in front of them.
import { whoosh } from "../noises";
import { T, clamp, mix, nth, ramp, rnd, smooth } from "../timeline";
import type { Make, P, Thing } from "../types";
import { middle, push, thrown } from "./shared";

const LAND = [0.98, 1.52, 2.08] as const;
const FROM: readonly P[] = [
  [236, 262],
  [262, 230],
  [250, 250],
];

export const paper: Make = (m) => ({
  enter: () => [0, 0, 0],
  open: {
    beats: LAND,
    plip: 2.08,
    blur: 1,
    withPlayer: () => [0, 0, 0],
    camera: push([318, 398, 1.2, [250, 380, 860]], [372, 416, 1.5, [470, 400, 820]], 2.2),
    pool: (t) => ({
      x: mix(262, 362, smooth(ramp(t, 0.5, 1.5))),
      y: mix(352, 426, smooth(ramp(t, 0.5, 1.5))),
      r: 92,
      shape: 1.35,
    }),
    sound(k) {
      for (let i = 0; i < 9; i++)
        k.hiss(
          0.16 + i * 0.062 + rnd(i) * 0.02,
          0.05,
          0.3 + 0.2 * rnd(i * 3),
          3300 + 900 * (i % 2),
          2500,
          { q: 1.6, attack: 0.012, wet: 0.12, pan: -0.35 },
        );
      LAND.forEach((at, i) => {
        for (let j = 0; j < 26; j++)
          k.hiss(
            at - 0.44 + rnd(j * 1.7 + i) * 0.27,
            0.012 + 0.02 * rnd(j),
            0.1 + 0.34 * rnd(j * 2.3 + i),
            2200 + 4200 * rnd(j * 4.1),
            1700,
            { q: 1.4, wet: 0.2, pan: -0.3 + i * 0.1 },
          );
        k.hiss(at, 0.05, 0.6, 1500, 600, { q: 0.6, wet: 0.35, pan: i * 0.1 });
        k.tone(at, 165, 82, 0.1, 0.7, { wet: 0.3, heavy: true });
        k.hiss(at + 0.15, 0.03, 0.25, 1900, 900, { q: 0.7, wet: 0.3 });
      });
      // the last one knocks the mug
      for (const [i, f] of [1890, 2840, 4210].entries())
        k.tone(LAND[2] + 0.15, f, f * 0.995, 0.5 - i * 0.12, 0.2 / (1 + i * 0.5), {
          wet: 0.7,
          pan: 0.3,
        });
      whoosh(k, T.flick - 0.05, 0.34, 0.3, 1500);
    },
  },
  things(t, f) {
    const out: Thing[] = [];
    m.props.forEach((r, i) => {
      const home = middle(r);
      const at = nth(LAND, i);
      const first: P = [home[0] - 24, home[1] + 5];
      const z = 85;
      if (t < at - 0.36) return;
      const [x, y] =
        t < at
          ? thrown(t, at - 0.36, at, nth(FROM, i), first, 1500)
          : t < at + 0.17
            ? thrown(t, at, at + 0.17, first, home, 1700)
            : home;
      const left = Math.max(0, at + 0.17 - t);
      out.push({
        prop: i,
        x,
        y,
        z,
        turn: -left * 11,
        shade: f.opening ? 1 : smooth(clamp(f.key * 3.2)),
        shadow: t < at + 0.17 ? { x: x + 5, y: home[1] + 13, z, size: 15, k: 0.6 } : undefined,
      });
    });
    // and one for the front row, off the desk and under his chin
    const k = ramp(t, T.flick - 0.06, T.name[0] + 0.12);
    if (k > 0 && k < 1)
      out.push({
        prop: 0,
        x: mix(300, 610, k),
        y: mix(430, 350, k) - 70 * Math.sin(k * Math.PI),
        z: 120,
        scale: mix(0.5, 5.5, k * k),
        turn: k * 9,
        light: 0.5,
      });
    return out;
  },
  bits(t, f, put) {
    // loose sheets come down over the name
    for (let i = 0; i < 16; i++) {
      const s = t - T.name[0] - rnd(i * 2.2) * 0.12;
      if (s < 0 || f.closing > 0.9) continue;
      put({
        x: 200 + 340 * rnd(i * 3.7) + Math.sin(s * 3 + i) * 16,
        y: 60 + 170 * rnd(i * 5.9) + 78 * s,
        z: 130,
        size: 7 + 5 * rnd(i),
        color: [0.86, 0.82, 0.74],
        alpha: 0.9 * (1 - ramp(s, 1.2, 2)) * (1 - f.closing),
        kind: 6,
        angle: Math.sin(s * 2.4 + i * 2) * 1.2,
        stretch: 0.45 + 0.9 * Math.abs(Math.sin(s * 4 + i)),
        behind: true,
      });
    }
  },
});
