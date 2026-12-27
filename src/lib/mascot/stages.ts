/**
 * Where he can appear, and what he does there. The one part of him the page itself has to
 * know: the drawing is the worker's business (mascot.worker.ts) and is only ever loaded there.
 */

/** The part of his space that is on show. The picture it stands in for is `0 0 size size`. */
export interface Stage {
  size: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Nothing shows below this: what he stands behind. */
  floor?: number;
}

/** Each with room round the picture for a crown in the air and a hand that reaches out. */
export const STAGES = {
  portrait: { size: 1000, x: -140, y: -180, w: 1380, h: 1300 },
  figure: { size: 1024, x: -110, y: -330, w: 1244, h: 1300, floor: 918 },
  reader: { size: 1024, x: -90, y: -130, w: 1204, h: 1300 },
  corner: { size: 1024, x: -90, y: -170, w: 1204, h: 1110, floor: 940 },
  dealer: { size: 1024, x: -90, y: -130, w: 1204, h: 1240 },
} as const satisfies Record<string, Stage>;
export type StageName = keyof typeof STAGES;

export type ClipName =
  | "blink"
  | "doubleBlink"
  | "tidy"
  | "greet"
  | "celebrate"
  | "shrug"
  | "peek"
  | "snap"
  | "fan"
  | "swap"
  | "streak";

/** Seconds into the paparazzi's visit that the flash goes, for the click that goes with it. */
export const FLASH_AT = 0.33;
