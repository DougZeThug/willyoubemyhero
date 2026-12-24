// Noises that more than one opening makes, each a few strokes of the same two tools.
import type { Kit } from "./sound";

export const drum = (k: Kit, at: number, v: number, f = 115) => {
  k.tone(at, f, f * 0.4, 0.26, 0.6 * v, { wet: 0.3, glide: 0.12, heavy: true });
  k.hiss(at, 0.06, 0.24 * v, 420, 180, { type: "lowpass", wet: 0.4 });
};

export const clack = (k: Kit, at: number, v: number, f = 620) => {
  for (const [i, m] of [1, 1.72, 2.61, 3.9].entries())
    k.tone(at, f * m, f * m * 0.93, 0.09 - i * 0.016, (0.42 * v) / (1 + i * 0.5), { wet: 0.4 });
  k.hiss(at, 0.03, 0.55 * v, 2600, 1300, { q: 0.6, wet: 0.35 });
  k.tone(at, 180, 95, 0.07, 0.45 * v, { wet: 0.2, heavy: true });
};

export const thunk = (k: Kit, at: number, v = 1) => {
  k.tone(at, 210, 88, 0.16, 0.95 * v, { wet: 0.4, heavy: true });
  k.tone(at, 640, 520, 0.05, 0.5 * v, { wet: 0.4 });
  k.hiss(at, 0.04, 0.7 * v, 1500, 700, { q: 0.6, wet: 0.5 });
};

export const whoosh = (k: Kit, at: number, dur: number, v: number, f = 900) =>
  k.hiss(at, dur * 0.55, v, f * 0.5, f * 2, { attack: dur * 0.45, q: 0.9, wet: 0.3 });

export const bounce = (k: Kit, at: number, v: number) => {
  k.tone(at, 132, 58, 0.2, 0.95 * v, { wet: 0.35, glide: 0.09, heavy: true });
  k.tone(at, 410, 330, 0.09, 0.22 * v, { wet: 0.5 });
  k.tone(at, 905, 850, 0.06, 0.08 * v, { wet: 0.6 });
  k.hiss(at, 0.025, 0.4 * v, 1800, 900, { q: 0.6, wet: 0.3 });
};
