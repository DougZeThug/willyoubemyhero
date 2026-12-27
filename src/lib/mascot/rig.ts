import {
  cradleFill,
  cradleLine,
  crownGold,
  crownInk,
  crownLight,
  crownLine,
  crownPale,
  fistFill,
  fistLine,
  gripFill,
  gripLine,
  headFace,
  headLine,
  headRim,
  holdFill,
  holdLine,
  palmFill,
  palmLine,
  shutterFill,
  shutterLine,
} from "./art";
import {
  PIVOT,
  widthFor,
  type BodyPose,
  type CameraPose,
  type CardPose,
  type CrownPose,
  type EyePose,
  type Glove,
  type HandPose,
  type HeadPose,
  type MouthPose,
  type PaperPose,
  type Pose,
} from "./pose";
import {
  blend,
  lay,
  parse,
  pointAt,
  sample,
  through,
  type Ctx,
  type Outline,
  type Point,
} from "./shapes";
import { clamp01, ramp } from "./timing";

/*
 * Draws one pose. Nothing here knows about time: the same pose is the same picture, which
 * is what makes the films checkable frame by frame.
 */

const INK = "oklch(0.113 0.022 282.3)";
const CREAM = "oklch(0.948 0.05 85.7)";
/** The two spotlights, and what they make where they meet. */
const PORTRAIT = {
  cyan: "oklch(0.893 0.152 196.3)",
  blue: "oklch(0.592 0.217 276.5)",
  violet: "oklch(0.609 0.302 314.4)",
};
const FIGURE = {
  ...PORTRAIT,
  cyan: "oklch(0.851 0.146 207.5)",
  violet: "oklch(0.598 0.279 325.5)",
};
const { cyan: CYAN, violet: VIOLET } = FIGURE;
const GOLD = "oklch(0.826 0.169 83.4)";
const GOLD_LIGHT = "oklch(0.898 0.147 96.3)";
const GOLD_PALE = "oklch(0.969 0.077 103.7)";
const NEWSPRINT = "oklch(0.888 0.043 229.5)";
const LENS = "oklch(0.473 0.194 317.9)";
const LENS_LIGHT = "oklch(0.608 0.201 319.1)";
const GLINT = "oklch(0.993 0.012 96.4)";
const CARD_VIOLET = "oklch(0.426 0.188 322.4)";
const CARD_BLUE = "oklch(0.52 0.19 262)";

const HEAD_LINE = parse(headLine);
const HEAD_RIM = parse(headRim);
const HEAD_FACE = parse(headFace);
const CROWN: readonly (readonly [Outline[], string])[] = [
  [parse(crownLine), INK],
  [parse(crownGold), GOLD],
  [parse(crownLight), GOLD_LIGHT],
  [parse(crownPale), GOLD_PALE],
  [parse(crownInk), INK],
];
const GLOVES: Record<Glove, { line: Outline[]; fill: Outline[] }> = {
  palm: { line: parse(palmLine), fill: parse(palmFill) },
  fist: { line: parse(fistLine), fill: parse(fistFill) },
  grip: { line: parse(gripLine), fill: parse(gripFill) },
  shutter: { line: parse(shutterLine), fill: parse(shutterFill) },
  cradle: { line: parse(cradleLine), fill: parse(cradleFill) },
  hold: { line: parse(holdLine), fill: parse(holdFill) },
};

function paint(ctx: Ctx, outlines: readonly Outline[], fill: string | CanvasGradient): void {
  lay(ctx, outlines);
  ctx.fillStyle = fill;
  ctx.fill("evenodd");
}

/* --- head ------------------------------------------------------------- */

/** The middle of the round part of his head; the tufts start outside it. */
const ROUND: Point = [500, 597];
const ROUND_R = 335;

/** The tufts swing about the head, the tips most and the roots not at all. */
function tufts(hair: number) {
  if (Math.abs(hair) < 1e-4) return undefined;
  return (x: number, y: number): Point => {
    const dx = x - ROUND[0];
    const dy = y - ROUND[1];
    const out = Math.max(0, Math.hypot(dx, dy) - ROUND_R) / 130;
    if (out === 0 || x > 540) return [x, y];
    const a = hair * Math.min(1.4, out * out * (3 - Math.min(2, out)) * 0.5);
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [ROUND[0] + dx * c - dy * s, ROUND[1] + dx * s + dy * c];
  };
}

function drawHead(ctx: Ctx, pose: Pose): void {
  const { head } = pose;
  ctx.save();
  ctx.translate(head.x, head.y);
  ctx.rotate(head.turn);
  ctx.scale(head.scale * widthFor(head.stretch), head.scale * head.stretch);
  ctx.translate(-PIVOT[0], -PIVOT[1]);

  const bend = tufts(head.hair);
  lay(ctx, HEAD_LINE, bend);
  ctx.fillStyle = INK;
  ctx.fill();
  if (pose.figure) {
    ctx.lineJoin = "round";
    ctx.lineWidth = 14;
    ctx.strokeStyle = INK;
    ctx.stroke();
  }
  // They meet in a short slanted blend, as in the artwork.
  const { cyan, blue, violet } = pose.figure ? FIGURE : PORTRAIT;
  const light = ctx.createLinearGradient(426, 525.7, 510, 514.3);
  light.addColorStop(0, cyan);
  light.addColorStop(0.5, blue);
  light.addColorStop(1, violet);
  lay(ctx, HEAD_RIM, bend);
  ctx.fillStyle = light;
  ctx.fill();
  if (pose.body) openNeck(ctx, pose.body.neckWidth / head.scale);
  lay(ctx, HEAD_FACE, bend);
  ctx.fillStyle = INK;
  ctx.fill();

  ctx.translate(head.faceX, head.faceY);
  drawEye(ctx, LEFT, pose.left);
  drawEye(ctx, RIGHT, pose.right);
  drawMouth(ctx, pose.mouth);
  ctx.restore();
}

/** With a body under it the light runs off his cheeks and down his sides, not under the chin. */
function openNeck(ctx: Ctx, half: number): void {
  const w = half - 27;
  ctx.beginPath();
  ctx.moveTo(PIVOT[0] - w - 26, 838);
  ctx.quadraticCurveTo(PIVOT[0] - w + 4, 880, PIVOT[0] - w - 8, 924);
  ctx.lineTo(PIVOT[0] + w + 8, 924);
  ctx.quadraticCurveTo(PIVOT[0] + w - 4, 880, PIVOT[0] + w + 26, 838);
  ctx.closePath();
  ctx.fillStyle = INK;
  ctx.fill();
}

interface Curve {
  mid: number;
  tilt: number;
  bow: number;
}

interface EyeArt {
  x: number;
  y: number;
  rx: number;
  ry: number;
  turn: number;
  /** How far across the pupil sits in the artwork's glance, in half widths. */
  glance: number;
  pupil: Point;
  /** Where the slice in the pupil starts, back from its middle. */
  slice: number;
  /** The bottom of the right eye is pushed in by his smile, even at rest. */
  under: Curve;
  /** Where the upper lid comes down to, following whatever is under it. */
  shut: Curve;
}

const LEFT: EyeArt = {
  x: 394.8,
  y: 598,
  rx: 100.7,
  ry: 127,
  turn: -0.165,
  glance: 1.06,
  pupil: [86, 113],
  slice: 30,
  under: { mid: 1.5, tilt: 0, bow: 0 },
  shut: { mid: 0.82, tilt: 0, bow: 0.42 },
};
const RIGHT: EyeArt = {
  x: 605,
  y: 521.5,
  rx: 87.6,
  ry: 125,
  turn: -0.046,
  glance: 1.28,
  pupil: [88, 117.6],
  slice: 40,
  under: { mid: 0.742, tilt: -0.377, bow: -0.17 },
  shut: { mid: 0.56, tilt: -0.34, bow: 0.02 },
};

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

const mixCurve = (a: Curve, b: Curve, t: number): Curve => ({
  mid: mix(a.mid, b.mid, t),
  tilt: mix(a.tilt, b.tilt, t),
  bow: mix(a.bow, b.bow, t),
});

/** Fills everything on one side of a curve `v = mid + tilt u - bow u²` across the eye. */
function cover(ctx: Ctx, { mid, tilt, bow }: Curve, edge: number): void {
  const c = 1.35;
  const end = (u: number) => mid + tilt * u - bow * c * c;
  ctx.beginPath();
  ctx.moveTo(-c, end(-c));
  ctx.quadraticCurveTo(0, mid + bow * c * c, c, end(c));
  ctx.lineTo(c, edge);
  ctx.lineTo(-c, edge);
  ctx.closePath();
  ctx.fill();
}

function drawEye(ctx: Ctx, art: EyeArt, eye: EyePose): void {
  const { rx, ry } = art;
  const side = Math.abs(eye.look);
  ctx.save();
  ctx.translate(art.x + eye.x, art.y + eye.y);
  ctx.scale(eye.size, eye.size);
  ctx.rotate(art.turn);

  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = CREAM;
  ctx.fill();

  // The pupil and the lids are the colour of his face, so they may spill over the edge of
  // the eye but not onto its neighbour.
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(0, 0, rx + 5, ry + 5, 0, 0, Math.PI * 2);
  ctx.clip();
  const px = rx * art.glance * eye.look;
  const py = ry * (-0.15 * side + 0.5 * eye.lift);
  // Nothing to see it with once the lids are down, and it would cut the line they leave.
  const seen = (1 - ramp(eye.lid, 0.6, 0.9)) * (1 - ramp(eye.squeeze, 0.35, 0.8));
  const small = mix(0.64, 1, Math.pow(clamp01(side), 1.4)) * seen * eye.pupil;
  ctx.beginPath();
  ctx.ellipse(px, py, art.pupil[0] * small, art.pupil[1] * small, -0.41 * eye.look, 0, Math.PI * 2);
  ctx.fillStyle = INK;
  ctx.fill();
  if (eye.slice > 0.01) sliceInto(ctx, art, eye, [px, py], small);

  ctx.scale(rx, ry);
  ctx.fillStyle = INK;
  drawLids(ctx, art, eye);
  ctx.restore();

  if (eye.brow > 0.01) drawBrow(ctx, art, eye);
  ctx.restore();
}

/** The slice out of the pupil, pointing back into the white of the eye. */
function sliceInto(ctx: Ctx, art: EyeArt, eye: EyePose, [px, py]: Point, small: number): void {
  const side = Math.abs(eye.look);
  const cut = mix(1.62, 2.72, eye.look);
  const wide = 0.39 * eye.slice;
  const tip: Point = [px - art.slice * eye.look, py - 8 * side];
  ctx.beginPath();
  ctx.moveTo(tip[0], tip[1]);
  for (const a of [cut - wide, cut, cut + wide]) {
    ctx.lineTo(tip[0] + Math.cos(a) * 105 * small, tip[1] + Math.sin(a) * 105 * small);
  }
  ctx.closePath();
  ctx.save();
  ctx.clip();
  ctx.beginPath();
  ctx.ellipse(0, 0, art.rx, art.ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = CREAM;
  ctx.fill();
  ctx.restore();
}

const OPEN: Curve = { mid: -1.15, tilt: 0, bow: 0 };
/** The arch of a laughing eye, seen from below. */
const ARCH: Curve = { mid: -0.42, tilt: -0.28, bow: -0.76 };

/** The upper lid on its way down. It stays straight until the last moment, then bows. */
function upperLid(art: EyeArt, eye: EyePose): Curve {
  const bend = ramp(eye.lid, 0.72, 1);
  return {
    mid: mix(OPEN.mid, art.shut.mid, eye.lid),
    tilt: mix(eye.lidTilt, art.shut.tilt, bend),
    bow: mix(eye.lidBow, art.shut.bow, bend),
  };
}

function drawLids(ctx: Ctx, art: EyeArt, eye: EyePose): void {
  if (eye.lid > 0.001) cover(ctx, upperLid(art, eye), -2);
  const lower = mixCurve(art.under, ARCH, eye.squeeze);
  if (lower.mid < 1.4) cover(ctx, lower, 2);
}

function drawBrow(ctx: Ctx, art: EyeArt, eye: EyePose): void {
  const { rx, ry } = art;
  // At rest it lies along the lid; raised, it is a short arch of its own over the eye.
  const raised = clamp01(eye.browLift / 20);
  const half = rx * mix(1.12, 0.66, raised) * eye.brow;
  const over = 20 * raised;
  const lid = Math.max(-1.02, upperLid(art, eye).mid);
  const at = mix(lid, -1.02, raised) * ry - 23 - eye.browLift;
  const tilt = (eye.lidTilt * ry) / rx + eye.browTilt;
  const arch = eye.browLift * 0.5;
  ctx.beginPath();
  ctx.moveTo(over - half, at - tilt * half + arch);
  ctx.quadraticCurveTo(over, at - arch, over + half, at + tilt * half + arch);
  ctx.strokeStyle = CREAM;
  ctx.lineWidth = 17 * clamp01(eye.brow * 1.5);
  ctx.lineCap = "round";
  ctx.stroke();
}

/** Mouths as four curves each: along the bottom lip to the far corner, and back over the top. */
const MOUTHS: Record<Exclude<keyof MouthPose, "cheek" | "size">, Outline> = {
  smile: [
    484, 765, 502, 782, 533, 792, 565, 788.5, 622, 782, 660, 742, 667, 667, 650, 700, 617, 730, 575,
    749, 545, 762, 512, 768, 484, 765,
  ],
  laugh: [
    452, 648, 478, 716, 524, 812, 590, 809, 652, 806, 676, 674, 664, 572, 636, 610, 600, 632, 560,
    642, 526, 650, 488, 654, 452, 648,
  ],
  grin: [
    440, 728, 470, 786, 518, 818, 570, 812, 644, 803, 694, 738, 696, 640, 670, 688, 632, 716, 585,
    731, 540, 745, 484, 746, 440, 728,
  ],
  flat: [
    508, 744, 530, 754, 552, 756, 576, 752, 604, 747, 630, 737, 650, 722, 630, 727, 604, 731, 574,
    736, 552, 740, 530, 744, 508, 744,
  ],
  oh: [
    548, 728, 550, 752, 566, 766, 584, 764, 602, 761, 613, 742, 610, 720, 608, 700, 594, 688, 576,
    692, 558, 696, 547, 710, 548, 728,
  ],
};
const CHEEK: Outline = [
  621.5, 669.6, 632, 654, 646, 643.5, 663, 643.5, 684, 644, 700, 660, 700.5, 685, 693, 672, 680,
  663, 663, 661.5, 648, 660, 633, 663, 621.5, 669.6,
];

function drawMouth(ctx: Ctx, mouth: MouthPose): void {
  const { cheek, size, ...shapes } = mouth;
  const parts = (Object.keys(MOUTHS) as (keyof typeof MOUTHS)[])
    .filter((k) => shapes[k] > 0.001)
    .map((k) => [MOUTHS[k], shapes[k]] as const);
  if (parts.length === 0 || size < 0.02) return;
  const lips = blend(parts);
  ctx.save();
  ctx.translate(575, 730);
  ctx.scale(size, size);
  ctx.translate(-575, -730);
  ctx.fillStyle = CREAM;
  lay(ctx, [lips]);
  ctx.fill();
  // The crease rides on the corner of the mouth, wherever the mouth has taken it.
  ctx.translate(...pointAt(lips, 12));
  ctx.scale(cheek, cheek);
  ctx.translate(-667, -667);
  if (cheek > 0.02) {
    lay(ctx, [CHEEK]);
    ctx.fill();
  }
  ctx.restore();
}

/* --- crown ------------------------------------------------------------ */

function drawCrown(ctx: Ctx, crown: CrownPose): void {
  ctx.save();
  ctx.translate(crown.x, crown.y);
  ctx.rotate(crown.turn);
  ctx.scale(crown.scale * widthFor(crown.stretch), crown.scale * crown.stretch);
  if (crown.open > 0.01) {
    ctx.beginPath();
    ctx.ellipse(0, -2, 164, 62 * crown.open, 0, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
  }
  for (const [outlines, colour] of CROWN) paint(ctx, outlines, colour);
  ctx.restore();
}

/* --- body and arms ---------------------------------------------------- */

function drawBody(ctx: Ctx, { neck, foot, neckWidth, footWidth, lit = true }: BodyPose): void {
  const edge = (side: -1 | 1, inset: number) => {
    const nx = neck[0] + side * (neckWidth - inset);
    const fx = foot[0] + side * (footWidth - inset);
    const h = foot[1] - neck[1];
    ctx.bezierCurveTo(
      nx + side * h * 0.2,
      neck[1] + h * 0.26,
      fx - side * h * 0.02,
      neck[1] + h * 0.6,
      fx,
      foot[1],
    );
  };
  ctx.beginPath();
  ctx.moveTo(neck[0] - neckWidth, neck[1]);
  edge(-1, 0);
  ctx.lineTo(foot[0] + footWidth, foot[1]);
  ctx.lineTo(neck[0] + neckWidth, neck[1]);
  ctx.closePath();
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(neck[0] + neckWidth, neck[1]);
  edge(1, 0);
  ctx.lineTo(neck[0], foot[1]);
  ctx.lineTo(neck[0], neck[1]);
  ctx.closePath();
  ctx.fill();
  if (!lit) return;
  ctx.lineWidth = 19;
  ctx.lineCap = "butt";
  for (const side of [-1, 1] as const) {
    ctx.beginPath();
    ctx.moveTo(neck[0] + side * (neckWidth - 20), neck[1]);
    edge(side, 20);
    ctx.strokeStyle = side < 0 ? CYAN : VIOLET;
    ctx.stroke();
  }
}

const ARM = 74;

/**
 * How far an arm of a given length has to bow out to reach something nearer than that. The
 * plain answer has a corner where the arm goes tight, which reads as a twitch, so it is
 * rounded off there.
 */
function slack(arm: number, reach: number): number {
  const h = (arm * arm - reach * reach) / 4;
  return Math.sqrt((h + Math.sqrt(h * h + 1e6)) / 2);
}

function drawArm(ctx: Ctx, hand: HandPose): void {
  const [sx, sy] = hand.shoulder;
  const dx = hand.x - sx;
  const dy = hand.y - sy;
  const reach = Math.hypot(dx, dy) || 1;
  // One bend, a rubber hose with no bones in it. The handles are set so that the middle of
  // the curve is exactly the elbow.
  const out = (hand.bend * slack(hand.arm, reach) * 4) / 3;
  const ox = (-dy / reach) * out;
  const oy = (dx / reach) * out;
  const line = sample(
    hand.shoulder,
    [sx + dx * 0.2 + ox, sy + dy * 0.2 + oy],
    [sx + dx * 0.8 + ox, sy + dy * 0.8 + oy],
    [hand.x, hand.y],
    18,
  );
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  through(
    ctx,
    line.map((p) => [p.x, p.y]),
  );
  const girth = hand.girth ?? ARM;
  ctx.lineWidth = girth;
  ctx.strokeStyle = INK;
  ctx.stroke();
  if (hand.rim === 0) return;
  if (girth > ARM) {
    lightAlong(ctx, line, hand, girth / 2 - 13);
    return;
  }
  const inset = hand.rim * (ARM / 2 - 13);
  through(
    ctx,
    line.slice(1, -1).map((p) => [p.x + p.nx * inset, p.y + p.ny * inset]),
  );
  ctx.lineWidth = 9;
  ctx.strokeStyle = FIGURE[hand.light];
  ctx.stroke();
}

/** The light down a thick arm: as wide as on his body, and running out before it gets to the hand. */
function lightAlong(ctx: Ctx, line: ReturnType<typeof sample>, hand: HandPose, edge: number): void {
  const last = line.length - 1;
  const at = (depth: (share: number) => number): Point[] =>
    line.map((p, i) => {
      const inset = hand.rim * (edge - depth(i / last));
      return [p.x + p.nx * inset, p.y + p.ny * inset];
    });
  ctx.beginPath();
  for (const [x, y] of at(() => 0)) ctx.lineTo(x, y);
  for (const [x, y] of at((share) => 21 * (1 - ramp(share, 0.45, 1))).reverse()) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fillStyle = FIGURE[hand.light];
  ctx.fill();
}

function drawGlove(ctx: Ctx, hand: HandPose): void {
  const glove = GLOVES[hand.glove];
  ctx.save();
  ctx.translate(hand.x, hand.y);
  ctx.rotate(hand.turn);
  ctx.scale(hand.mirror ? -hand.scale : hand.scale, hand.scale);
  paint(ctx, glove.line, INK);
  paint(ctx, glove.fill, CREAM);
  ctx.restore();
}

/* --- props ------------------------------------------------------------ */

/** A star by its points: `inner` is how deep the notches go. */
function star(ctx: Ctx, points: number, outer: number, inner: number, turn: number): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 ? inner : outer;
    const a = turn + (i * Math.PI) / points;
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
}

const PAGE = { w: 336, top: [-97, -52, 0], foot: [287, 262, 335] } as const;

/** A point on a page: `u` from the outer edge to the fold, `v` from the top to the foot. */
function onPage(side: -1 | 1, fold: number, u: number, v: number): Point {
  const curve = ([a, b, c]: readonly [number, number, number]) => {
    const q = 2 * b - (a + c) / 2;
    return (1 - u) * (1 - u) * a + 2 * u * (1 - u) * q + u * u * c;
  };
  const reach = PAGE.w * (1 - fold) - 80 * v;
  return [side * reach * (1 - u), curve(PAGE.top) + (curve(PAGE.foot) - curve(PAGE.top)) * v];
}

function rule(ctx: Ctx, side: -1 | 1, fold: number, v: number, from: number, to: number): void {
  const a = onPage(side, fold, from, v);
  const m = onPage(side, fold, (from + to) / 2, v);
  const b = onPage(side, fold, to, v);
  ctx.moveTo(a[0], a[1]);
  ctx.quadraticCurveTo(2 * m[0] - (a[0] + b[0]) / 2, 2 * m[1] - (a[1] + b[1]) / 2, b[0], b[1]);
}

function drawPaper(ctx: Ctx, { x, y, turn, tip, fold }: PaperPose): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.scale(1, tip);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const side of [-1, 1] as const) {
    const edge = (v: number, from: number, to: number) => {
      const m = onPage(side, fold, 0.5, v);
      const a = onPage(side, fold, from, v);
      const b = onPage(side, fold, to, v);
      ctx.quadraticCurveTo(2 * m[0] - (a[0] + b[0]) / 2, 2 * m[1] - (a[1] + b[1]) / 2, b[0], b[1]);
    };
    ctx.moveTo(...onPage(side, fold, 0, 0));
    edge(0, 0, 1);
    ctx.lineTo(...onPage(side, fold, 1, 1));
    edge(1, 1, 0);
    ctx.closePath();
  }
  ctx.strokeStyle = INK;
  ctx.lineWidth = 26;
  ctx.stroke();
  ctx.fillStyle = NEWSPRINT;
  ctx.fill();

  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(0, 14);
  ctx.lineTo(0, 318);
  for (const [v, from, to] of [
    [0.13, 0.16, 0.86],
    [0.27, 0.18, 0.86],
    [0.41, 0.4, 0.86],
    [0.54, 0.4, 0.86],
    [0.67, 0.38, 0.86],
    [0.8, 0.36, 0.86],
    [0.92, 0.24, 0.86],
  ] as const) {
    rule(ctx, -1, fold, v, from, to);
  }
  for (const [v, from, to] of [
    [0.08, 0.1, 0.94],
    [0.24, 0.56, 0.88],
    [0.35, 0.56, 0.88],
    [0.46, 0.56, 0.88],
    [0.57, 0.44, 0.88],
    [0.68, 0.44, 0.88],
    [0.8, 0.42, 0.88],
    [0.92, 0.3, 0.88],
  ] as const) {
    rule(ctx, 1, fold, v, from, to);
  }
  ctx.stroke();
  const at = onPage(1, fold, 0.3, 0.33);
  ctx.translate(at[0], at[1]);
  star(ctx, 5, 46, 19, -Math.PI / 2 + 0.06);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.restore();
}

function box(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Half the size of a card's cream edge, and of the colour inside it. */
const CARD = { w: 93, h: 126, inset: 21 } as const;
const PRINTS = {
  star: CARD_VIOLET,
  plain: CARD_VIOLET,
  crown: CARD_BLUE,
} as const;

function drawCard(ctx: Ctx, card: CardPose): void {
  const { w, h, inset } = CARD;
  ctx.save();
  ctx.translate(card.x, card.y);
  ctx.rotate(card.turn);
  // Never quite edge on: a card is a thin thing, not nothing.
  ctx.scale(card.scale * Math.max(0.05, Math.abs(card.flip)), card.scale);
  ctx.fillStyle = INK;
  box(ctx, -w - 14, -h - 14, (w + 14) * 2, (h + 14) * 2, 26);
  ctx.fill();
  ctx.fillStyle = CREAM;
  box(ctx, -w, -h, w * 2, h * 2, 14);
  ctx.fill();
  ctx.fillStyle = INK;
  box(ctx, -w + inset - 8, -h + inset - 8, (w - inset + 8) * 2, (h - inset + 8) * 2, 8);
  ctx.fill();
  ctx.fillStyle = PRINTS[card.print];
  box(ctx, -w + inset, -h + inset, (w - inset) * 2, (h - inset) * 2, 4);
  ctx.fill();
  if (card.print === "star") glint(ctx, 1 + 0.16 * Math.sin(Math.PI * clamp01(card.gleam)));
  if (card.print === "crown") smallCrown(ctx);
  if (card.gleam > 0 && card.gleam < 1) sweep(ctx, card.gleam);
  ctx.restore();
}

/** The four pointed star on his own cards. */
function glint(ctx: Ctx, size: number): void {
  ctx.save();
  ctx.scale(size, size);
  ctx.beginPath();
  ctx.moveTo(0, -84);
  ctx.quadraticCurveTo(2, 4, 57, 0);
  ctx.quadraticCurveTo(2, -4, 0, 84);
  ctx.quadraticCurveTo(-2, -4, -57, 0);
  ctx.quadraticCurveTo(-2, 4, 0, -84);
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.lineWidth = 15;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.fillStyle = CREAM;
  ctx.fill();
  ctx.restore();
}

/** His crown, stamped flat. */
function smallCrown(ctx: Ctx): void {
  const [outline] = CROWN;
  if (!outline) return;
  ctx.save();
  ctx.translate(0, 34);
  ctx.scale(0.3, 0.3);
  lay(ctx, outline[0]);
  ctx.lineJoin = "round";
  ctx.lineWidth = 44;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.fillStyle = CREAM;
  ctx.fill();
  ctx.restore();
}

/** A band of light going over the face of a card. */
function sweep(ctx: Ctx, t: number): void {
  const { w, h } = CARD;
  ctx.save();
  box(ctx, -w, -h, w * 2, h * 2, 14);
  ctx.clip();
  ctx.translate(mix(-w - 90, w + 90, t), 0);
  ctx.transform(1, 0, -0.45, 1, 0, 0);
  ctx.fillStyle = "oklch(0.993 0.012 96.4 / 55%)";
  ctx.fillRect(-26, -h, 34, h * 2);
  ctx.fillRect(18, -h, 12, h * 2);
  ctx.restore();
}

function disc(ctx: Ctx, x: number, y: number, r: number, fill: string): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawCamera(ctx: Ctx, camera: CameraPose): void {
  ctx.save();
  ctx.translate(camera.x, camera.y);
  ctx.rotate(camera.turn);
  ctx.scale(camera.scale, camera.scale);
  ctx.fillStyle = INK;
  box(ctx, -170, -134, 344, 266, 30);
  ctx.fill();
  box(ctx, -16, -178, 154, 64, 16);
  ctx.fill();
  ctx.fillStyle = CREAM;
  // Hot shoe, top plate, and the bright edge round the leather.
  box(ctx, 8, -166, 106, 16, 5);
  ctx.fill();
  box(ctx, -8, -144, 138, 13, 5);
  ctx.fill();
  box(ctx, -154, -120, 314, 50, 12);
  ctx.fill();
  box(ctx, -154, -58, 18, 174, 6);
  ctx.fill();
  box(ctx, -154, 98, 314, 18, 6);
  ctx.fill();
  box(ctx, 142, -58, 18, 174, 6);
  ctx.fill();
  ctx.fillStyle = INK;
  box(ctx, 104, -110, 42, 28, 5);
  ctx.fill();
  disc(ctx, 125, -96, 6, GLINT);
  drawLens(ctx);
  ctx.restore();
  if (camera.flash > 0 && camera.flash < 1) drawFlash(ctx, camera);
}

function drawLens(ctx: Ctx): void {
  disc(ctx, 14, 4, 106, INK);
  disc(ctx, 14, 4, 92, CREAM);
  disc(ctx, 14, 4, 78, INK);
  disc(ctx, 14, 4, 62, LENS);
  ctx.lineCap = "round";
  ctx.lineWidth = 11;
  ctx.strokeStyle = LENS_LIGHT;
  ctx.beginPath();
  ctx.arc(14, 4, 50, 0.5, 2.7);
  ctx.stroke();
  disc(ctx, 18, 8, 34, INK);
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.arc(18, 8, 25, 0.2, 1.7);
  ctx.stroke();
  disc(ctx, -12, -22, 15, GLINT);
  disc(ctx, 40, 36, 7, GLINT);
}

/** An inked burst with a gold edge, and strokes thrown off it. It grows, thins and is gone. */
function drawFlash(ctx: Ctx, camera: CameraPose): void {
  const t = camera.flash;
  const grow = 1 - Math.pow(1 - clamp01(t / 0.3), 3);
  const fade = ramp(t, 0.35, 1);
  const s = Math.sin(camera.turn);
  const c = Math.cos(camera.turn);
  const lift = 176 * camera.scale;
  ctx.save();
  ctx.translate(
    camera.x + 60 * camera.scale * c + lift * s,
    camera.y + 60 * camera.scale * s - lift * c,
  );
  ctx.scale(camera.scale, camera.scale);
  const size = grow * (1 - fade);
  if (size > 0.01) {
    ctx.lineJoin = "round";
    for (const [grown, colour] of [
      [16, INK],
      [0, GOLD],
      [-26, GLINT],
    ] as const) {
      star(ctx, 8, (196 + grown) * size, (74 + grown * 0.6) * size, 0.2 + t * 0.35);
      ctx.fillStyle = colour;
      ctx.fill();
    }
  }
  ctx.lineCap = "round";
  for (let i = 0; i < 7; i += 1) {
    const a = -Math.PI * 1.13 + (i / 6) * Math.PI * 1.26;
    const from = 170 + 120 * ramp(t, 0.12, 0.95);
    const to = 170 + 135 * ramp(t, 0, 0.6);
    if (to - from < 2) continue;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * from, Math.sin(a) * from);
    ctx.lineTo(Math.cos(a) * to, Math.sin(a) * to);
    ctx.lineWidth = 26;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.lineWidth = 13;
    ctx.strokeStyle = GOLD_LIGHT;
    ctx.stroke();
  }
  ctx.restore();
}

/** The dashes round a cheering head: thrown outwards, thick end last. */
const DASHES: readonly (readonly [number, number, number])[] = [
  [-2.62, 330, 92],
  [-2.36, 350, 108],
  [-2.12, 372, 104],
  [-0.72, 372, 104],
  [-0.46, 356, 84],
];

function drawCheer(ctx: Ctx, head: HeadPose, t: number): void {
  if (t <= 0 || t >= 1) return;
  const [cx, cy] = [head.x + 10, head.y - 330 * head.scale];
  for (const [a, from, length] of DASHES) {
    const near = from + 70 * ramp(t, 0.15, 1);
    const far = from + (length + 60) * (1 - Math.pow(1 - clamp01(t / 0.6), 3));
    if (far - near < 3) continue;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const wide = 13 * (1 - ramp(t, 0.5, 1));
    ctx.beginPath();
    ctx.moveTo(cx + c * near, cy + s * near);
    ctx.lineTo(cx + c * far - s * wide, cy + s * far + c * wide);
    ctx.lineTo(cx + c * far + s * wide, cy + s * far - c * wide);
    ctx.closePath();
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.min(8, wide);
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.fillStyle = GOLD_LIGHT;
    ctx.fill();
  }
}

/* --- all of him ------------------------------------------------------- */

export function drawMascot(ctx: Ctx, pose: Pose): void {
  drawCheer(ctx, pose.head, pose.cheer);
  for (const hand of pose.hands) if (!hand.armFront) drawArm(ctx, hand);
  if (pose.body) drawBody(ctx, pose.body);
  for (const hand of pose.hands) if (!hand.front) drawGlove(ctx, hand);
  drawHead(ctx, pose);
  drawCrown(ctx, pose.crown);
  for (const hand of pose.hands) if (hand.armFront) drawArm(ctx, hand);
  if (pose.paper) drawPaper(ctx, pose.paper);
  for (const card of pose.cards ?? []) drawCard(ctx, card);
  if (pose.camera) drawCamera(ctx, pose.camera);
  for (const hand of pose.hands) if (hand.front) drawGlove(ctx, hand);
}
