/**
 * The mascot's sense of time.
 *
 * Every number that moves is a spring chasing a list of targets, solved in closed form
 * rather than stepped. Two things follow from that. A frame is a pure function of the
 * clock, so a phone that drops one lands on exactly the right next one instead of running
 * late. And nothing ever starts, stops or turns with a jerk: position and speed are both
 * continuous, however the targets overlap.
 */

/** Springs by what they are for. `f` is swings a second, `z` how soon the swinging dies. */
export interface Spring {
  f: number;
  z: number;
}

export const SNAP: Spring = { f: 5.2, z: 0.78 };
export const MOVE: Spring = { f: 3.4, z: 0.82 };
export const SOFT: Spring = { f: 2.1, z: 0.95 };
export const BOUNCE: Spring = { f: 3.6, z: 0.42 };
export const LOOSE: Spring = { f: 2.5, z: 0.32 };
/** No swing at all: lids and eyes, which would look drunk with one. */
export const LID: Spring = { f: 9, z: 1 };
export const DART: Spring = { f: 6.5, z: 1 };

const TAU = Math.PI * 2;

/** How far a spring has come, `t` seconds after being told to go from 0 to 1. */
export function springStep(t: number, { f, z }: Spring): number {
  if (t <= 0) return 0;
  const w = TAU * f;
  if (z >= 1) return 1 - Math.exp(-w * t) * (1 + w * t);
  const wd = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
}

/** One target: from `at` seconds on, head for `to`. */
export type Step = readonly [at: number, to: number, spring?: Spring];

/** Where a value is at `t`: it starts at `from` and chases each target in turn. */
export function track(
  t: number,
  from: number,
  steps: readonly Step[],
  spring: Spring = MOVE,
): number {
  let value = from;
  let target = from;
  for (const [at, to, own] of steps) {
    value += (to - target) * springStep(t - at, own ?? spring);
    target = to;
  }
  return value;
}

/** A knock at `at`: leaves zero at full speed, peaks near `size`, rings and dies. */
export function knock(t: number, at: number, size: number, { f, z }: Spring): number {
  const s = t - at;
  if (s <= 0) return 0;
  const w = TAU * f;
  const wd = w * Math.sqrt(Math.max(1e-6, 1 - z * z));
  // The first crest of the ringing, so `size` means what it says whatever the spring.
  const crest = Math.atan2(wd, z * w) / wd;
  const peak = Math.exp(-z * w * crest) * Math.sin(wd * crest);
  return (size * Math.exp(-z * w * s) * Math.sin(wd * s)) / peak;
}

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** 0 to 1 between two moments, easing at both ends with no corner in the speed. */
export function ramp(t: number, from: number, to: number): number {
  const x = clamp01((t - from) / (to - from));
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/** Up and back down again between two moments, smooth at the ends and at the top. */
export function swell(t: number, from: number, to: number): number {
  const x = clamp01((t - from) / (to - from));
  return 0.5 - 0.5 * Math.cos(TAU * x);
}

/**
 * Something thrown up and caught: `height` at the top, back to zero at `land`, then hops
 * that lose height each time. The corner in the speed at each landing is the point: it is
 * the only thing here allowed to stop dead, because it hits something.
 */
export function toss(
  t: number,
  thrown: number,
  land: number,
  height: number,
  hops: readonly number[],
): number {
  if (t <= thrown) return 0;
  let start = thrown;
  let end = land;
  let top = height;
  for (let i = 0; ; i += 1) {
    if (t < end) {
      const x = (t - start) / (end - start);
      return 4 * top * x * (1 - x);
    }
    const share = hops[i];
    if (share === undefined) return 0;
    // Gravity does not change between hops, so a lower one is a shorter one.
    const span = (end - start) * Math.sqrt(share);
    top *= share;
    start = end;
    end = start + span;
  }
}

/** When each landing of the same throw happens, for whatever it lands on to feel it. */
export function landings(thrown: number, land: number, hops: readonly number[]): number[] {
  const out = [land];
  let span = land - thrown;
  let at = land;
  for (const share of hops) {
    span *= Math.sqrt(share);
    at += span;
    out.push(at);
  }
  return out;
}
