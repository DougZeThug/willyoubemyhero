// Numbers that move, as a film's file writes them down, and the checks they have to pass.
import { list, need, number } from "./checks";
import { clamp, mix, nth } from "./timeline";

export type V3 = [number, number, number];

/** A number, or one that moves: time, value, time, value, with straight lines between them. */
export type Track = number | number[];

/** What a track says at `t`: its first value before it begins, its last after it ends. */
export function trackAt(track: Track, t: number): number {
  if (typeof track === "number") return track;
  let low = 0;
  let high = track.length / 2 - 1;
  if (!(t > nth(track, 0))) return nth(track, 1);
  if (t >= nth(track, high * 2)) return nth(track, high * 2 + 1);
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (nth(track, mid * 2) <= t) low = mid;
    else high = mid;
  }
  const from = nth(track, low * 2);
  const to = nth(track, high * 2);
  return mix(nth(track, low * 2 + 1), nth(track, high * 2 + 1), clamp((t - from) / (to - from)));
}

export const FAR = 8192;
/** No film has a moment later than this. */
export const LAST = 12;
/** A track of more numbers than this is not one that anybody wrote. */
const MOST_NUMBERS = 3000;

export const some = (v: unknown, most: number, what: string) => {
  const all = list(v, what);
  need(all.length <= most, what);
  return all;
};
export const at = (v: unknown, what: string) => number(v, -1, LAST, what);

export function track(v: unknown, what: string): Track {
  if (typeof v === "number") return number(v, -FAR, FAR, what);
  const all = some(v, MOST_NUMBERS, what).map((n) => number(n, -FAR, FAR, what));
  need(all.length >= 2 && all.length % 2 === 0, what);
  for (let i = 2; i < all.length; i += 2) need((all[i] ?? 0) >= (all[i - 2] ?? 0), what);
  return all;
}
export const moving = (what: string) => (v: unknown) => track(v, what);

export function numbers(v: unknown, count: number, what: string, low = -FAR, high = FAR) {
  const all = list(v, what).map((n) => number(n, low, high, what));
  need(all.length === count, what);
  return all;
}
export function two(v: unknown, what: string, low = -FAR, high = FAR): [number, number] {
  const [a = 0, b = 0] = numbers(v, 2, what, low, high);
  return [a, b];
}
export function three(v: unknown, what: string, low = -FAR, high = FAR): V3 {
  const [a = 0, b = 0, c = 0] = numbers(v, 3, what, low, high);
  return [a, b, c];
}
export const colour = (v: unknown, what: string) => three(v, what, 0, 8);
