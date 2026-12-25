// Three goes at flipping a cup on the table's edge: two fall off, the third stands.
import { clack, thunk, whoosh } from "../noises";
import { T, clamp, hit, lastPassed, mix, nth, outCubic, ramp, rnd, smooth } from "../timeline";
import type { Make, P, Thing } from "../types";
import { TAU, middle, onTable, push, struck, thrown } from "./shared";

/** Upright, for a cup the card shows tipped over. */
const UP = 0.7;
/** On its head. */
const STUCK = UP + Math.PI;
/** From its foot to its middle. */
const TALL = 47;
const SPOT: P = [428, 532];
const TRIES = [
  { go: 0.26, land: 0.68 },
  { go: 0.92, land: 1.36 },
  { go: 1.58, land: 2.12 },
] as const;

/** One go, from the hand to standing there or going over the edge. */
function attempt(t: number, z: number): (Omit<Thing, "turn"> & { turn: number }) | null {
  const i = Math.max(
    0,
    lastPassed(
      TRIES.map((q) => q.go),
      t,
    ),
  );
  const q = nth(TRIES, i);
  if (t < q.go) return null;
  const k = ramp(t, q.go, q.land);
  const s = Math.max(0, t - q.land);
  const good = i === 2;
  const [x, y] = thrown(
    Math.min(t, q.land),
    q.go,
    q.land,
    [330 + i * 8, 600],
    [SPOT[0], SPOT[1] - (good ? TALL : 32)],
    2100,
  );
  const end = UP + Math.PI + (good ? 0 : i ? 0.62 : -1.35);
  const a = end - (1 - k) * (TAU + Math.PI) * (i === 1 ? 1.2 : 1);
  const shade = { x: x + 5, y: SPOT[1], z, size: 32, k: 0.75 * k };
  if (good) return { x, y: y + 2 * hit(t, q.land, 0.03) * +(s > 0), z, turn: a, shadow: shade };
  // over it goes, and off the end
  const fall = i ? 1 : -1;
  const roll = outCubic(clamp(s / 0.5));
  return {
    x: x + fall * 95 * s * (1 + s * 3),
    y:
      y -
      16 * Math.abs(Math.sin(s * 16)) * (1 - roll) +
      8 * roll +
      420 * Math.max(0, s - 0.16) ** 2,
    z,
    turn: a + fall * 2.6 * s * 2,
    shadow: { ...shade, x: x + fall * 95 * s, k: 0.7 * (1 - ramp(s, 0, 0.2)) },
    alpha: 1 - ramp(s, 0.18, 0.25),
  };
}

export const flips: Make = (m) => {
  const home = middle(nth(m.props, 0));
  const z = onTable(m, SPOT[1]) + 6;
  // the second piece is the same cup seen from its other end
  const show = (cup: Omit<Thing, "turn"> & { turn: number }): Thing => ({
    prop: Math.cos(cup.turn - UP) < -0.05 ? 1 : 0,
    ...cup,
  });
  return {
    open: {
      beats: TRIES.map((q) => q.land),
      plip: 2.12,
      blur: 1,
      thuds: [
        [0.68, 0.2],
        [1.36, 0.2],
        [2.12, 0.7],
      ],
      camera: push([420, 478, 1.25, [330, 440, 820]], [432, 494, 1.6, [470, 420, 800]], 2.1),
      pool: () => ({ x: 430, y: 520, r: 112, shape: 1.35 }),
      sound(k) {
        TRIES.forEach((q, i) => whoosh(k, q.go, 0.3, 0.2 + i * 0.05, 1200));
        const spill = (at: number, n: number) => {
          for (let i = 0; i < n; i++)
            clack(
              k,
              at + i * 0.075 * (1 - i * 0.07),
              0.62 / (1 + i * 0.55),
              560 + 80 * rnd(i + at),
            );
        };
        spill(0.68, 4);
        spill(1.36, 5);
        thunk(k, 2.12, 1.1);
        clack(k, 2.12, 0.5, 430);
        whoosh(k, T.name[0] - 0.36, 0.36, 0.4, 1300);
        clack(k, T.name[0], 0.8, 480);
      },
    },
    things(t, f) {
      if (t < 0) return [];
      if (t < T.boom[0]) {
        const cup = attempt(t, z);
        return cup ? [show(cup)] : [];
      }
      // It stays where it stuck, on its head in front of them, until the name sends it up again.
      const k = ramp(t, T.name[0] - 0.36, T.name[0]);
      if (k <= 0)
        return [
          show({
            x: SPOT[0],
            y: SPOT[1] - TALL,
            z,
            turn: STUCK,
            shade: smooth(clamp(f.key * 3.2)),
            shadow: { x: SPOT[0] + 5, y: SPOT[1], z, size: 32, k: 0.75 },
          }),
        ];
      return [
        ...struck(t, m, T.name[0], z - 4),
        show({
          x: mix(SPOT[0], home[0], k),
          y: mix(SPOT[1] - TALL, home[1], k) - 120 * Math.sin(k * Math.PI) * (1 - 0.3 * k),
          z,
          turn: mix(STUCK - TAU, 0, k),
          scale: 1 + 0.12 * hit(t, T.name[0], 0.05) * +(t >= T.name[0]),
        }),
      ];
    },
  };
};
