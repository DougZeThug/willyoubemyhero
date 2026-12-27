import type { IntroLook, IntroMeta, Rect, V3 } from "./intro-file";
import type { Show } from "./show-script";
import type { Kit } from "./sound";
import type { Frame } from "./timeline";

export type { Rect, V3 };

/** A place on the card, x then y. */
export type P = readonly [number, number];

/** Something small that moves: a piece of the card, or a ball drawn on the spot. */
export type Thing = {
  prop?: number | "fx";
  ball?: "pong" | "basket";
  /** Where its middle is. */
  x: number;
  y: number;
  z: number;
  r?: number;
  turn?: number;
  scale?: number;
  sx?: number;
  sy?: number;
  alpha?: number;
  /** Its own light, on top of the scene's. -1 on a ball: only the air it leaves behind. */
  light?: number;
  /** 0 while the player it lies in front of is still a shape in the dark. */
  shade?: number;
  /** Which way it is moving, per frame. */
  dir?: [number, number];
  /** Middle and radii of what it drops into. */
  hole?: Rect;
  /** Drawn only above this height. */
  cut?: number;
  shadow?: { x: number; y: number; z: number; size: number; k: number };
  /** Behind the player. */
  behind?: boolean;
  /** Goes with the player, however far off they are. */
  held?: boolean;
  /** Untouched by the lights. */
  asPrinted?: boolean;
  /** Shows only up to `k` along `way`, or round its middle when there is no way. */
  wipe?: { way: [number, number]; k: number; soft: number };
  /** Soft places in the picture, moved against the rest of it. */
  bend?: Bend[];
};

/** `by` moves its middle; `sway` runs through it as a wave, `phase` in radians. */
export type Bend = {
  at: [number, number];
  reach: [number, number, number, number];
  core: number;
  by: [number, number];
  sway: [number, number];
  way: [number, number];
  phase: number;
};

export type Pool = { x: number; y: number; r: number; shape?: number; k?: number };
/** One more light, of its own colour. `edge` 1 is soft; higher draws a sharper circle. */
export type Spot = Required<Pool> & { color: V3; edge: number };
export type Shot = { fx: number; fy: number; zoom: number; eye: V3 };

/** Everything up to the floodlights. */
export type Opening = {
  /** Each one brings up more of the string lights. */
  beats: readonly number[];
  /** The last sound; the light goes with it. */
  plip: number;
  thuds?: readonly (readonly [number, number])[];
  blur?: number | ((t: number) => number);
  /** The colour of the pool of light. */
  warm?: V3;
  /** The player is there in the dark already, this far from home. */
  withPlayer?: (t: number) => V3;
  camera: (t: number) => Shot;
  pool: (t: number) => Pool;
  glow?: { at: Rect; color: V3 };
  /** A clock on the scoreboard: its text, and its top left, top right and bottom left corners. */
  digits?: { text: (t: number) => string; quad: readonly [P, P, P] };
  sound: (kit: Kit) => void;
};

/** One speck, in the card's pixels; the stage carries it through the camera. */
export type Speck = {
  x: number;
  y: number;
  z: number;
  size: number;
  color: V3;
  alpha: number;
  kind: number;
  angle?: number;
  stretch?: number;
  /** Behind the player. */
  behind?: boolean;
};
export type Put = (s: Speck) => void;

/** What one opening decides: how it begins, and what moves from first frame to last. */
export type Act = {
  open: Opening;
  /** How far from home the player is while they walk in. */
  enter?: (near: number, walk: number) => V3;
  /** Up to four, for the whole film. */
  spots?: (t: number) => Spot[];
  things: (t: number, f: Frame) => Thing[];
  bits?: (t: number, f: Frame, put: Put) => void;
};
export type Make = (m: IntroMeta) => Act;

/** One film, ready to be asked for any of its moments. `show` is a second half of its own. */
export type Scene = { act: Act; look: IntroLook; meta: IntroMeta; show?: Show };
