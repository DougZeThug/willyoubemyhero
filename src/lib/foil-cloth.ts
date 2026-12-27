// The pack as a piece of foil: two sheets of points held together by links.
//
// Lengths are in pack widths, so the pack is 1 wide and 1.5 tall, centred on the
// origin with z toward the viewer. Nothing here knows about pixels, the DOM or
// WebGL, which is what lets a test pull on it and measure what happens.
//
// Every random number comes from the pack's own seed: two people opening the same
// pack side by side see the same rip.

import { seededRng } from "./format";
import { TEAR } from "./pack";

/** The printed foil is 2:3. The cards in it are 5:7: a packet is taller than what it holds. */
export const PACK_ASPECT = 1.5;
const COLS = 22;
const BODY_ROWS = 26;
const STRIP_ROWS = 6;
/** How far the strip and the body overlap past the tear line, for the ragged cut to live in. */
export const TEAR_OVERLAP = 0.022;
/** The pack is solved this many times a second, whatever the screen does. */
const STEP_S = 1 / 120;
const PASSES = 5;

export type Vec = { x: number; y: number; z: number };

export type FoilPoint = Vec & {
  /** Where it was a step ago: its speed, in effect. */
  was: Vec;
  /** Where it sits on a sealed pack that nobody is touching. */
  home: Vec;
  /** Where on the printed art it is, 0..1 from the top left. */
  u: number;
  v: number;
  /** A number of its own, 0..1, so no two points fall alike. */
  luck: number;
};

/** One sheet of foil. `side` is which way its printed face looks. */
export type FoilSheet = { part: "body" | "strip"; side: 1 | -1; rows: FoilPoint[][] };

type Link = { a: FoilPoint; b: FoilPoint; rest: number; stiff: number; crush: number };

const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
const smooth = (t: number) => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const apart = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** How far one sheet stands off the middle of the pack: air, and the cards pressing through it. */
function puff(u: number, v: number): number {
  const air = smooth((0.5 - Math.abs(u - 0.5)) / 0.3) * smooth((v - 0.05) / 0.2) * smooth((0.95 - v) / 0.2); // prettier-ignore
  const cards = smooth((0.4 - Math.abs(u - 0.5)) / 0.045) * smooth((v - 0.17) / 0.045) * smooth((0.92 - v) / 0.04); // prettier-ignore
  return 0.026 * air + 0.017 * cards;
}

function buildSheet(
  part: FoilSheet["part"],
  side: 1 | -1,
  rows: number,
  from: number,
  to: number,
  rng: () => number,
): FoilSheet {
  return {
    part,
    side,
    rows: Array.from({ length: rows }, (_, r) =>
      Array.from({ length: COLS }, (_unused, c) => {
        const u = c / (COLS - 1);
        const v = mix(from, to, r / (rows - 1));
        const home = { x: u - 0.5, y: (0.5 - v) * PACK_ASPECT, z: side * puff(u, v) };
        return { ...home, was: { ...home }, home, u, v, luck: rng() };
      }),
    ),
  };
}

/** Neighbours, diagonals, and neighbours-but-one: stretch, shear and bend. */
function linkSheet(sheet: FoilSheet, bend: number): Link[] {
  const links: Link[] = [];
  const join = (a: FoilPoint | undefined, b: FoilPoint | undefined, stiff: number) => {
    if (a && b) links.push({ a, b, rest: apart(a, b), stiff, crush: a.luck * b.luck });
  };
  sheet.rows.forEach((row, r) =>
    row.forEach((p, c) => {
      join(p, row[c + 1], 1);
      join(p, sheet.rows[r + 1]?.[c], 1);
      join(p, sheet.rows[r + 1]?.[c + 1], 0.6);
      join(row[c + 1], sheet.rows[r + 1]?.[c], 0.6);
      join(p, row[c + 2], bend);
      join(p, sheet.rows[r + 2]?.[c], bend);
    }),
  );
  return links;
}

/** The pull that a hand, a camera and gravity can put on the pack from outside. */
export type FoilPose = { turnX: number; turnY: number; x: number; y: number };

export type FoilPack = {
  sheets: FoilSheet[];
  /** 0 sealed, 1 parted from edge to edge. */
  readonly front: number;
  readonly dropped: boolean;
  pose: FoilPose;
  /** Move the tear to `front`. It only ever goes forward, unless `heal` says the foil sprang shut. */
  tearTo: (front: number, heal?: boolean) => void;
  /** Where the hand is, as an offset from where a hand ripping this pack would be. Null lets go. */
  pull: (offset: Vec | null) => void;
  /** The strip leaves the hand at this speed. */
  throwStrip: (speed: Vec) => void;
  /** How far the mouth has bowed open, 0..1. */
  open: number;
  /** Nothing holds the wrapper up any more. */
  drop: () => void;
  /** Whether anything still moves on its own. */
  readonly restless: boolean;
  step: (dt: number) => void;
};

/**
 * Where the loose end of the strip is held, once the tear has got to `front`.
 *
 * Not under the finger: the finger may be anywhere on the pack, and foil torn by a
 * hand somewhere else still has to look torn by a hand. The end starts flat along
 * the seam and is lifted up, over and toward the viewer as the rip goes on.
 */
export function stripEnd(front: number): Vec {
  const lift = smooth(front * 1.15);
  const dir = { x: mix(-1, -0.2, lift), y: mix(0.05, 0.66, lift), z: mix(0.3, 0.8, lift) };
  const long = Math.hypot(dir.x, dir.y, dir.z);
  // Slightly slack, so the strip bows between the hand and the seam.
  const reach = (front * 0.86) / long;
  return {
    x: front - 0.5 + dir.x * reach,
    y: (0.5 - TEAR.stripH / 2) * PACK_ASPECT + dir.y * reach,
    z: dir.z * reach,
  };
}

const GRAVITY = 8.5;

export function createFoilPack(seed: string): FoilPack {
  const rng = seededRng(`${seed}:foil`);
  const cut = TEAR.stripH;
  const body = ([1, -1] as const).map((side) =>
    buildSheet("body", side, BODY_ROWS, cut - TEAR_OVERLAP, 1, rng),
  );
  const strip = ([1, -1] as const).map((side) =>
    buildSheet("strip", side, STRIP_ROWS, 0, cut + TEAR_OVERLAP, rng),
  );
  const sheets = [...body, ...strip];
  const links = [...body.flatMap((s) => linkSheet(s, 0.12)), ...strip.flatMap((s) => linkSheet(s, 0.3))]; // prettier-ignore

  // The two sheets are one pouch: welded down both sides and along the crimped end.
  for (const [a, b, welded] of [
    [body[0], body[1], BODY_ROWS - 1],
    [strip[0], strip[1], 0],
  ] as const) {
    a?.rows.forEach((row, r) =>
      row.forEach((p, c) => {
        const twin = b?.rows[r]?.[c];
        if (!twin) return;
        const seam = c === 0 || c === COLS - 1 || r === welded;
        // Across the middle, a loose tie: it stops the sheets passing through each other.
        links.push({ a: p, b: twin, rest: apart(p, twin), stiff: seam ? 1 : 0.05, crush: 0 });
      }),
    );
  }

  const bodyPoints = body.flatMap((s) => s.rows.flat());
  const stripPoints = strip.flatMap((s) => s.rows.flat());
  const looseEnd = strip.flatMap((s) => s.rows.flatMap((row) => row.slice(0, 2)));

  let front = 0;
  let hand: Vec | null = null;
  let thrown = false;
  let droppedFor = -1;
  let left = 0;
  let open = 0;
  let calm = 0;

  const pack: FoilPack = {
    sheets,
    pose: { turnX: 0, turnY: 0, x: 0, y: 0 },
    get front() {
      return front;
    },
    get dropped() {
      return droppedFor >= 0;
    },
    get open() {
      return open;
    },
    set open(value) {
      open = clamp01(value);
    },
    get restless() {
      return calm < 40;
    },
    tearTo(next, heal = false) {
      if (heal || next > front) front = clamp01(next);
      calm = 0;
    },
    pull(offset) {
      hand = offset;
      calm = 0;
    },
    throwStrip(speed) {
      thrown = true;
      for (const p of stripPoints) {
        // The end in the hand leaves fastest, which is what sends it off spinning.
        const lead = 1.15 - 0.5 * p.u;
        p.was.x -= speed.x * lead * STEP_S;
        p.was.y -= speed.y * lead * STEP_S;
        p.was.z -= speed.z * lead * STEP_S;
      }
    },
    drop() {
      if (droppedFor >= 0) return;
      droppedFor = 0;
      for (const p of bodyPoints) {
        // One side lets go before the other, so it turns as it falls.
        p.was.y -= (0.5 + 0.9 * (p.u - 0.5)) * STEP_S;
        p.was.z -= (0.5 + 1.1 * (0.5 - p.v)) * STEP_S;
      }
    },
    step(dt) {
      left = Math.min(left + dt, STEP_S * 6);
      while (left >= STEP_S) {
        left -= STEP_S;
        tick();
      }
    },
  };

  /** Where a point of the body wants to be: its home, under the pose, with the mouth bowed. */
  function wanted(p: FoilPoint, side: number): Vec {
    const { turnY, x, y } = pack.pose;
    // Open, the pack tips toward you, so you look down into it.
    const turnX = pack.pose.turnX + 0.2 * open;
    const across = 4 * p.u * (1 - p.u);
    const mouth = open * across * Math.exp(-Math.max(0, p.v - cut) / 0.16);
    // The foil stands up a little where it is being torn.
    const strain = front > 0 && front < 1 ? 0.03 * Math.exp(-(((p.u - front) / 0.09) ** 2)) * Math.exp(-(p.v - cut) / 0.1) : 0; // prettier-ignore
    const hx = p.home.x * (1 - 0.05 * mouth);
    const hy = p.home.y - 0.05 * mouth * (side > 0 ? 1 : -0.3);
    const hz = p.home.z + mouth * (side > 0 ? 0.13 : -0.05) + strain;
    // Small angles, so the shear stands in for the rotation.
    return { x: hx + hz * turnY + x, y: hy - hz * turnX + y, z: hz - hx * turnY + hy * turnX };
  }

  function coast(p: FoilPoint, drag: number, fall: number) {
    const vx = (p.x - p.was.x) * drag;
    const vy = (p.y - p.was.y) * drag;
    const vz = (p.z - p.was.z) * drag;
    p.was.x = p.x;
    p.was.y = p.y;
    p.was.z = p.z;
    p.x += vx;
    p.y += vy - fall * STEP_S * STEP_S;
    p.z += vz;
  }

  function hold(p: FoilPoint, to: Vec, grip: number) {
    p.x += (to.x - p.x) * grip;
    p.y += (to.y - p.y) * grip;
    p.z += (to.z - p.z) * grip;
  }

  function moveBody() {
    if (droppedFor < 0) {
      for (const sheet of body) {
        for (const p of sheet.rows.flat()) {
          coast(p, 0.8, 0);
          hold(p, wanted(p, sheet.side), 0.3);
        }
      }
      return;
    }
    droppedFor += STEP_S;
    for (const p of bodyPoints) {
      coast(p, 0.996, GRAVITY);
      // Crushed as it goes: each point is nudged its own way while the foil shrinks.
      if (droppedFor < 0.3) p.z += (p.luck - 0.5) * 0.0045;
    }
  }

  function moveStrip() {
    const end = stripEnd(front);
    for (const sheet of strip) {
      for (const p of sheet.rows.flat()) {
        if (thrown) {
          // Thin foil barely falls: the air takes most of what gravity gives it.
          coast(p, 0.985 + 0.006 * p.luck, GRAVITY * 0.62);
        } else if (p.u >= front) {
          coast(p, 0.8, 0);
          hold(p, wanted(p, sheet.side), 0.3);
        } else {
          coast(p, 0.93, 0);
        }
      }
    }
    if (thrown || !hand || front < 0.02) return;
    const twist = smooth(front);
    for (const p of looseEnd) {
      const down = p.v * PACK_ASPECT - (cut * PACK_ASPECT) / 2;
      const along = p.u;
      hold(
        p,
        {
          x: end.x + hand.x + along * 0.7 - down * 0.25 * twist,
          y: end.y + hand.y - down * mix(1, 0.72, twist),
          z: end.z + hand.z - down * 0.6 * twist + p.home.z,
        },
        0.35 * smooth(front / 0.12),
      );
    }
  }

  function solve() {
    const crumple = droppedFor < 0 ? 0 : smooth(droppedFor / 0.4) * 0.55;
    for (const link of links) {
      const { a, b } = link;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const long = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
      const rest = link.rest * (1 - crumple * link.crush);
      const push = ((long - rest) / long) * 0.5 * link.stiff;
      a.x += dx * push;
      a.y += dy * push;
      a.z += dz * push;
      b.x -= dx * push;
      b.y -= dy * push;
      b.z -= dz * push;
    }
  }

  function tick() {
    moveBody();
    moveStrip();
    // A sealed pack nobody touches is already where its links want it.
    if (front === 0 && !hand && droppedFor < 0 && calm > 40) return;
    calm += 1;
    for (let i = 0; i < PASSES; i++) solve();
  }

  return pack;
}
