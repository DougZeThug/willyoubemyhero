import type { ClipName } from "./stages";

/**
 * What he does in the masthead when nobody has asked him to do anything, from a number between
 * nought and one. Mostly he blinks. The crown is seen to about once in ten.
 */
export function idleAct(chance: number): ClipName {
  if (chance < 0.7) return "blink";
  return chance < 0.9 ? "doubleBlink" : "tidy";
}

const SOONEST_MS = 6_000;
const LATEST_MS = 16_000;

/** How long he keeps still between two of them. Never the same twice, or it is a loop. */
export function betweenActs(chance: number): number {
  return SOONEST_MS + (LATEST_MS - SOONEST_MS) * chance;
}
