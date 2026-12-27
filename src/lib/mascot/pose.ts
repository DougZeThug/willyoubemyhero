/**
 * Everything about the mascot that can move, as plain numbers.
 *
 * Two spaces. Things on his face are in the 1000 unit square of the head artwork, so the
 * rest pose is the artwork. Everything else, from where the head sits to the hands and the
 * newspaper, is in the 1024 unit square his full poses were drawn in.
 */

import type { Point } from "./shapes";

export interface EyePose {
  /** Where he looks: 1 is the sideways glance of the artwork, 0 straight out, -1 the other way. */
  look: number;
  lift: number;
  /** The eye itself moved on his face, as it is when he turns towards us. */
  x: number;
  y: number;
  /** Upper lid: 0 open, 1 shut. `lidTilt` leans it, `lidBow` sags its middle. */
  lid: number;
  lidTilt: number;
  lidBow: number;
  /** Lower lid pushed up by a smile, until the eye is the arch of a laugh at 1. */
  squeeze: number;
  /** The whole eye, for surprise and for a squash. */
  size: number;
  /** The pupil, and the slice out of it. A small one with no slice is him being up to something. */
  pupil: number;
  slice: number;
  /** The brow line: how much of it there is, how high above the lid, how tilted. */
  brow: number;
  browLift: number;
  browTilt: number;
}

export interface HeadPose {
  x: number;
  y: number;
  turn: number;
  scale: number;
  /** Squash (below 1) and stretch (above 1), from the chin. Width follows by itself. */
  stretch: number;
  /** The face sliding round the head: looking further to the side, or up and down. */
  faceX: number;
  faceY: number;
  /** The tufts trailing behind a move, in radians. */
  hair: number;
}

export interface CrownPose {
  x: number;
  y: number;
  turn: number;
  scale: number;
  stretch: number;
  /** How much of its dark underside shows: only when it is off his head. */
  open: number;
}

export interface MouthPose {
  smile: number;
  laugh: number;
  grin: number;
  flat: number;
  oh: number;
  /** The little crease at the corner. */
  cheek: number;
  /** All of it: 0 when he keeps it to himself. */
  size: number;
}

export type Glove = "palm" | "fist" | "grip" | "shutter" | "cradle" | "hold";

export interface HandPose {
  glove: Glove;
  x: number;
  y: number;
  turn: number;
  scale: number;
  /** The artwork has one hand of each kind; this is its mirror image. */
  mirror: boolean;
  /** Where the arm leaves the body, how long it is, and which way it bends when it has slack. */
  shoulder: Point;
  arm: number;
  /** As thick as a shoulder, for the pose that is drawn from closer up. */
  girth?: number;
  bend: -1 | 1;
  /** Which side of the arm catches the light, 0 for neither, and which light it is. */
  rim: -1 | 0 | 1;
  light: "cyan" | "violet";
  /** In front of his face, or behind his head: the hand, and the arm it hangs on. */
  front: boolean;
  armFront: boolean;
}

export interface BodyPose {
  /** Where the neck meets the head, and where the figure is cut off. */
  neck: Point;
  foot: Point;
  /** Half the width at each end. */
  neckWidth: number;
  footWidth: number;
  /** Lit down both sides. Not where his arms are in front of them. */
  lit?: boolean;
}

export interface PaperPose {
  x: number;
  y: number;
  turn: number;
  /** Tipped away from us, 1 for upright. */
  tip: number;
  /** The outer edges coming together. */
  fold: number;
}

export interface CardPose {
  /** Its middle. */
  x: number;
  y: number;
  turn: number;
  scale: number;
  /** Turned about its own height: 1 face on, 0 edge on, and the same card from -1. */
  flip: number;
  /** What is printed on it, so two of them can be told apart. */
  print: "star" | "plain" | "crown";
  /** 0 to 1 as a light passes over it, 0 or 1 when there is none. */
  gleam: number;
}

export interface CameraPose {
  x: number;
  y: number;
  turn: number;
  scale: number;
  /** 0 to 1 through the flash, 0 again when there is none. */
  flash: number;
}

export interface Pose {
  head: HeadPose;
  crown: CrownPose;
  left: EyePose;
  right: EyePose;
  mouth: MouthPose;
  body?: BodyPose;
  hands: readonly HandPose[];
  paper?: PaperPose;
  /** Back to front. */
  cards?: readonly CardPose[];
  camera?: CameraPose;
  /** His full figures are drawn with a heavier line and a pinker light than his portrait. */
  figure: boolean;
  /** Short strokes of excitement round his head, 0 to 1 through their life. */
  cheer: number;
}

/** The eye of the artwork: wide open and looking off to the side. */
export const EYE: EyePose = {
  look: 1,
  lift: 0,
  x: 0,
  y: 0,
  lid: 0,
  lidTilt: 0,
  lidBow: 0,
  squeeze: 0,
  size: 1,
  pupil: 1,
  slice: 1,
  brow: 0,
  browLift: 0,
  browTilt: 0,
};

export const SMILE: MouthPose = { smile: 1, laugh: 0, grin: 0, flat: 0, oh: 0, cheek: 1, size: 1 };

const DEG = Math.PI / 180;

/** Under his chin: what the head turns about and is squashed against. */
export const PIVOT: Point = [500, 900];
/** The middle of the crown's base in the artwork, and how far it leans there. */
const CROWN_AT: Point = [679, 371];
const CROWN_LEAN = 33 * DEG;

/** A point of the head artwork, wherever the head is now. */
export function onHead(head: HeadPose, x: number, y: number): [number, number] {
  const sy = head.scale * head.stretch;
  const sx = head.scale * widthFor(head.stretch);
  const dx = (x - PIVOT[0]) * sx;
  const dy = (y - PIVOT[1]) * sy;
  const c = Math.cos(head.turn);
  const s = Math.sin(head.turn);
  return [head.x + dx * c - dy * s, head.y + dx * s + dy * c];
}

/** What is squashed has to go somewhere: about the same amount of him at all times. */
export const widthFor = (stretch: number) => 1 / Math.pow(stretch, 0.75);

/**
 * The crown on his head, `lift` off it along its own axis and `slide` along its base.
 * It follows the head for as long as it is on it; a thrown one is given its own way.
 */
export function seated(
  head: HeadPose,
  {
    lift = 0,
    slide = 0,
    turn = 0,
    scale = 1,
    stretch = 1,
  }: Partial<{ lift: number; slide: number; turn: number; scale: number; stretch: number }> = {},
): CrownPose {
  const c = Math.cos(CROWN_LEAN);
  const s = Math.sin(CROWN_LEAN);
  const [x, y] = onHead(
    head,
    CROWN_AT[0] + slide * c + lift * s,
    CROWN_AT[1] + slide * s - lift * c,
  );
  return {
    x,
    y,
    turn: head.turn + CROWN_LEAN + turn,
    scale: head.scale * scale,
    stretch,
    open: 0,
  };
}
