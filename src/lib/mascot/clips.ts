import {
  EYE,
  SMILE,
  seated,
  type CardPose,
  type CrownPose,
  type EyePose,
  type HandPose,
  type HeadPose,
  type MouthPose,
  type Pose,
} from "./pose";
import type { Point } from "./shapes";
import { FLASH_AT, type ClipName } from "./stages";
import {
  BOUNCE,
  clamp01,
  DART,
  knock,
  landings,
  LID,
  LOOSE,
  MOVE,
  ramp,
  SNAP,
  SOFT,
  swell,
  toss,
  track,
} from "./timing";

/*
 * What he does. Each clip is a pose for every moment, from the pose it finds him in to the
 * pose it leaves him in; both ends are the artwork, or something as still as it.
 *
 * The order of things inside one is the old one: he gets ready, he does it, and whatever
 * hangs on him arrives late. The eyes go first, because that is what makes the rest his idea.
 */

export interface Clip {
  /** Seconds until he is still again. */
  length: number;
  pose: (t: number) => Pose;
}

/* --- his portrait, in the header --------------------------------------- */

const portrait = (over: Partial<HeadPose> = {}): HeadPose => ({
  x: 500,
  y: 900,
  turn: 0,
  scale: 1,
  stretch: 1,
  faceX: 0,
  faceY: 0,
  hair: 0,
  ...over,
});

const face = (
  left: Partial<EyePose>,
  right: Partial<EyePose> = left,
  mouth: Partial<MouthPose> = {},
) => ({
  left: { ...EYE, ...left },
  right: { ...EYE, ...right },
  mouth: { ...SMILE, ...mouth },
});

/** Shut and open again. Opening is the slower half, as it is in people. */
const blinkAt = (t: number, at: number) =>
  track(t, 0, [
    [at, 1, LID],
    [at + 0.1, 0, DART],
  ]);

const blinkPose = (t: number, times: readonly [number, ...number[]]): Pose => {
  const lid = times.reduce((sum, at) => sum + blinkAt(t, at), 0);
  const head = portrait({ stretch: 1 - 0.012 * lid });
  const nod = { lid, y: 5 * lid };
  return {
    figure: false,
    head,
    // The crown is loose enough to feel it.
    crown: seated(head, { lift: knock(t, times[0] + 0.1, 7, LOOSE) }),
    ...face(nod),
    hands: [],
    cheer: 0,
  };
};

const blink: Clip = { length: 1.3, pose: (t) => blinkPose(t, [0]) };
const doubleBlink: Clip = { length: 1.5, pose: (t) => blinkPose(t, [0, 0.24]) };

/** Seconds from the hand setting off to the push, and to its going home. */
const PUSH = 0.42;
const DONE = 0.68;

/**
 * The hand that comes up from behind him to see to the crown: out from behind his head, up
 * to the crown's edge, a push, and home. It is behind him until it is clear of his head and
 * again from when it lets go, so the change from one to the other is nowhere to be seen.
 */
function helper(t: number, at: number): HandPose {
  const place = (home: number, touch: number, push: number) =>
    track(t, home, [
      [at, touch, MOVE],
      [at + PUSH, push, SNAP],
      [at + DONE, home, SOFT],
    ]);
  const x = place(600, 968, 940);
  const y = place(770, 628, 590);
  const shoulder: Point = [600, 790];
  return {
    glove: "shutter",
    x,
    y,
    turn: place(1.1, 0.42, 0.26),
    scale: 1.02,
    mirror: true,
    shoulder,
    // Always the same share of slack, or an arm with nowhere to go would thrash about.
    arm: Math.hypot(x - shoulder[0], y - shoulder[1]) * 1.32,
    bend: 1,
    rim: 1,
    light: "violet",
    front: t > at + 0.26 && t < at + DONE,
    armFront: false,
  };
}

/** The crown slips, he notices, a hand puts it right. */
const tidy: Clip = {
  length: 2.7,
  pose: (t) => {
    const slip = track(t, 0, [
      [0.05, 1, { f: 1.8, z: 0.55 }],
      [1.16, -0.12, SNAP],
      [1.34, 0, BOUNCE],
    ]);
    const up = track(t, 0, [
      [0.38, 1, DART],
      [1.5, 0, DART],
    ]);
    const lid = blinkAt(t, 0.3) + blinkAt(t, 1.46);
    const head = portrait({
      turn: track(t, 0, [
        [0.4, -0.035, SOFT],
        [1.18, 0.02, SNAP],
        [1.4, 0, MOVE],
      ]),
      stretch: 1 - 0.012 * lid + knock(t, 1.2, -0.02, BOUNCE),
      hair: track(t, 0, [
        [0.44, 0.03, SOFT],
        [1.24, 0, LOOSE],
      ]),
    });
    return {
      figure: false,
      head,
      crown: seated(head, { slide: 30 * slip, turn: 0.13 * slip, lift: 9 * swell(t, 1.12, 1.5) }),
      ...face(
        { lid, look: 1 - 0.25 * up, lift: -0.72 * up, brow: up, browLift: 16 * up },
        { lid, look: 1 - 0.25 * up, lift: -0.72 * up },
      ),
      hands: [helper(t, 0.74)],
      cheer: 0,
    };
  },
};

/** Tapped: the crown goes straight, and he looks right at whoever did it and grins. */
const greet: Clip = {
  length: 3,
  pose: (t) => {
    const facing = track(t, 0, [
      [0.12, 1, MOVE],
      [1.86, 0, MOVE],
    ]);
    const look = track(t, 1, [
      [0.02, 0, DART],
      [1.76, 1, DART],
    ]);
    const straight = track(t, 0, [
      [0.5, 1, SNAP],
      [1.96, 0, { f: 2.4, z: 0.6 }],
    ]);
    const grin = track(t, 0, [
      [0.6, 1, { f: 3.2, z: 0.62 }],
      [1.9, 0, MOVE],
    ]);
    const wink = track(t, 0, [
      [1.2, 1, LID],
      [1.42, 0, DART],
    ]);
    const lid = blinkAt(t, 0) + blinkAt(t, 1.78);
    const head = portrait({
      faceX: -44 * facing,
      faceY: 8 * facing,
      turn: track(t, 0, [
        [0, 0.03, SNAP],
        [0.16, -0.045, MOVE],
        [0.56, 0.03, SNAP],
        [1.9, 0, MOVE],
      ]),
      stretch:
        1 -
        0.012 * lid +
        track(t, 0, [
          [0, -0.035, SNAP],
          [0.12, 0.02, BOUNCE],
          [0.5, 0, BOUNCE],
        ]),
      hair: track(t, 0, [
        [0.06, -0.05, MOVE],
        [0.26, 0.06, MOVE],
        [0.66, 0, LOOSE],
      ]),
    });
    return {
      figure: false,
      head,
      crown: seated(head, {
        turn: -0.2 * straight,
        slide: -16 * straight,
        lift: 16 * swell(t, 0.46, 0.86) + knock(t, 0, 8, LOOSE),
      }),
      ...face(
        {
          lid: clamp01(lid + 0.17 * facing),
          look,
          squeeze: 0.16 * grin,
          size: 1 + 0.05 * facing,
          brow: grin,
          browLift: 20 * grin,
        },
        {
          lid: clamp01(lid + 0.17 * facing + wink),
          look,
          size: 1 + 0.05 * facing,
          y: 26 * facing,
        },
        { smile: 1 - clamp01(grin), grin: clamp01(grin), cheek: 1 },
      ),
      hands: [helper(t, 0.08)],
      cheer: 0,
    };
  },
};

/* --- his full figure ---------------------------------------------------- */

/** The crown on his figures leans further than on the portrait, and sits further along. */
const WORN = { scale: 1.03, turn: 0.1, slide: 14 };

const standing = (x: number, y: number, scale: number, over: Partial<HeadPose> = {}): HeadPose => ({
  ...portrait(),
  x: x + 500 * scale,
  y: y + 900 * scale,
  scale,
  ...over,
});

const mirrorX = (middle: number, x: number) => 2 * middle - x;

/** Two hands that do the same thing, the second a moment later: nobody is that symmetrical. */
function pair(
  middle: number,
  of: (side: 0 | 1) => Omit<HandPose, "mirror" | "bend" | "rim" | "light">,
) {
  return ([0, 1] as const).map((side): HandPose => {
    const hand = of(side);
    if (side === 0) return { ...hand, mirror: false, bend: -1, rim: -1, light: "cyan" };
    return {
      ...hand,
      x: mirrorX(middle, hand.x),
      turn: -hand.turn,
      shoulder: [mirrorX(middle, hand.shoulder[0]), hand.shoulder[1]],
      mirror: true,
      bend: 1,
      rim: 1,
      light: "violet",
    };
  });
}

/** New cards: up from behind the paper, fists in the air, and the crown keeps going. */
const celebrate: Clip = {
  length: 3.2,
  pose: (t) => {
    const thrown = 0.2;
    const land = 0.94;
    const hops = [0.13, 0.02];
    const [first = land, second = land] = landings(thrown, land, hops);
    const hit = knock(t, first, 1, { f: 3.4, z: 0.4 }) + knock(t, second, 0.3, { f: 4, z: 0.45 });
    const rise = track(t, 640, [
      [0, -86, { f: 2.7, z: 0.78 }],
      [0.36, 0, { f: 2.9, z: 0.5 }],
    ]);
    const late = track(t, 640, [
      [0.03, -86, { f: 2.1, z: 0.62 }],
      [0.4, 0, { f: 2.3, z: 0.42 }],
    ]);
    const head = standing(146, 140, 0.707, {
      stretch:
        1 +
        track(t, 0.1, [
          [0.16, -0.05, MOVE],
          [0.42, 0, BOUNCE],
        ]) -
        0.075 * hit,
      turn: track(t, -0.06, [
        [0.1, 0.05, SOFT],
        [0.5, -0.035, SOFT],
        [1, 0, SOFT],
      ]),
      hair: (late - rise) * 0.0011 - 0.05 * hit,
    });
    head.y += rise + 12 * hit;
    const seat = seated(head, WORN);
    const air = toss(t, thrown, land, 250, hops);
    const aloft = clamp01(air / 40);
    const eyes = {
      look: 0,
      squeeze: track(t, 0.25, [[0.08, 1, SNAP]]),
    };
    const pump = track(t, 0, [
      [0.62, 1, MOVE],
      [0.8, 0, MOVE],
      [1.02, 0.8, MOVE],
      [1.2, 0, BOUNCE],
    ]);
    return {
      figure: true,
      head,
      crown: {
        ...seat,
        x: seat.x - 60 * swell(t, thrown, land),
        y: seat.y - air,
        turn: seat.turn - 0.46 * swell(t, thrown, land) + 0.1 * swell(t, first, second),
        open: aloft,
        stretch: 1 - 0.1 * hit,
      },
      ...face(eyes, eyes, {
        smile: 0,
        laugh: 1,
        cheek: 0,
        size: 1 + 0.06 * swell(t, 0.1, 0.7) - 0.05 * hit,
      }),
      hands: pair(477, (side) => {
        const wait = side * 0.045;
        const lift = track(t, 300, [
          [0.1 + wait, -34, { f: 2.8, z: 0.6 }],
          [0.5 + wait, 0, SOFT],
        ]);
        return {
          glove: "fist",
          // The crown comes down on this side of him, so this hand keeps out of its way.
          x: (side ? 96 : 172) + 0.36 * lift + 8 * pump,
          y: (side ? 548 : 572) + rise * 0.72 + lift + 40 * pump,
          turn: 0.0016 * lift - 0.07 * pump,
          scale: 1,
          shoulder: [368, 806 + rise * 0.55],
          arm: 330,
          front: side === 0,
          armFront: false,
        };
      }),
      body: {
        neck: [head.x + 20, head.y - 24],
        foot: [510, 930],
        neckWidth: 92 * (1 - rise * 0.0006),
        footWidth: 172,
      },
      cheer: clamp01((t - 0.3) / 0.75),
    };
  },
};

/** One more of the same: what can you do. The rest pose is the artwork, palms up. */
const shrug: Clip = {
  length: 3,
  pose: (t) => {
    const rise = track(t, 660, [[0, 0, { f: 2.4, z: 0.72 }]]);
    // Down to get ready, up around the ears, and a slow settle into what the picture shows.
    const heave = track(t, 0, [
      [0.36, -0.42, MOVE],
      [0.54, 1, { f: 2.8, z: 0.6 }],
      [1.72, 0, SOFT],
    ]);
    const late = track(t, 0, [
      [0.4, -0.42, SOFT],
      [0.6, 1, { f: 2, z: 0.45 }],
      [1.78, 0, SOFT],
    ]);
    const out = track(t, 0, [[0.52, 1, { f: 3, z: 0.62 }]]);
    const aside = track(t, 0, [
      [0.62, 1, DART],
      [1.86, 0, DART],
    ]);
    const lid = blinkAt(t, 0.5) + blinkAt(t, 1.8);
    const head = standing(113, 24, 0.812, {
      turn: -0.075 * heave,
      stretch: 1 + 0.028 * heave + track(t, 0.07, [[0.14, 0, BOUNCE]]),
      hair: 0.08 * (late - heave) + track(t, 0.16, [[0.12, 0, LOOSE]]),
      faceX: -34 * aside,
    });
    head.x -= 14 * heave;
    head.y += rise - 16 * heave;
    return {
      figure: true,
      head,
      crown: seated(head, {
        ...WORN,
        lift: 26 * (heave - late) + knock(t, 0.16, 22, LOOSE),
        turn: WORN.turn + 0.06 * (late - heave),
      }),
      ...face(
        {
          lid: clamp01(lid + 0.42 * aside),
          look: 1 - aside,
          brow: aside,
          browLift: 30 * aside,
          browTilt: -0.08 * aside,
        },
        { lid: clamp01(lid + 0.42 * aside), look: 1 - aside, y: 20 * aside },
      ),
      hands: pair(523, (side) => {
        const wait = 0.03 * side;
        const arrive = track(t, 0, [[0.5 + wait, 1, { f: 3.1, z: 0.58 }]]);
        return {
          glove: "palm",
          x: 338 + 96 * (1 - arrive) - 16 * heave,
          y: 822 + 170 * (1 - out) - 30 * heave,
          turn: -0.75 * (1 - arrive) + 0.07 * late,
          scale: 1,
          shoulder: [418, 790 + rise - 34 * heave],
          arm: 205,
          front: true,
          armFront: false,
        };
      }),
      body: {
        neck: [head.x + 9, head.y - 26],
        foot: [516, 930],
        neckWidth: 81 + 10 * heave,
        footWidth: 128,
      },
      cheer: 0,
    };
  },
};

/** Nothing here: he looks over the top of his paper, both ways, and goes back to it. */
const peek: Clip = {
  length: 4,
  pose: (t) => {
    const down = track(t, 0, [
      [0, -0.07, MOVE],
      [0.16, 1, { f: 2.3, z: 0.72 }],
      [2.5, 0, { f: 2.2, z: 0.78 }],
    ]);
    const late = track(t, 0, [
      [0.05, -0.07, MOVE],
      [0.21, 1, { f: 1.9, z: 0.5 }],
      [2.55, 0, { f: 1.9, z: 0.5 }],
    ]);
    const awake = track(t, 0, [
      [0.2, 1, SNAP],
      [2.32, 0, MOVE],
    ]);
    // Right, left, then at you, in case it was you.
    const gaze = track(t, 0.62, [
      [0.42, 1, DART],
      [0.96, -1, DART],
      [1.56, 0, DART],
      [2.42, 0.62, DART],
    ]);
    const nose = track(t, 0, [
      [0.48, 0.5, SOFT],
      [1.02, -1, { f: 2.4, z: 0.85 }],
      [1.62, -0.5, SOFT],
      [2.44, 0, SOFT],
    ]);
    const doubt = track(t, 0, [
      [1.6, 1, SNAP],
      [2.3, 0, MOVE],
    ]);
    const lid = blinkAt(t, 0.9) + blinkAt(t, 2.36) * 0.4;
    const head = standing(111, -38, 0.803, {
      stretch: 1 + 0.03 * down,
      faceX: 62 * nose,
      faceY: -10 * down,
      turn: 0.05 * nose,
      hair: 0.06 * (late - down) - 0.02 * nose,
    });
    head.y -= 26 * down;
    head.x += 10 * nose;
    const half = 0.757 * (1 - awake);
    const y = 646 + 148 * down;
    const tilt = 0.035 * (late - down);
    const paper = {
      x: 502,
      y,
      turn: tilt,
      tip: 1 - 0.13 * down,
      fold: 0.03 * down + 0.09 * (late - down),
    };
    return {
      figure: true,
      head,
      crown: seated(head, { ...WORN, lift: 22 * (down - late), turn: WORN.turn - 0.03 * nose }),
      ...face(
        {
          lid: clamp01(half + lid + 0.3 * doubt),
          look: gaze,
          lift: 0.12 * (1 - awake),
          brow: clamp01(1 - awake + doubt),
          browLift: 26 * doubt,
        },
        {
          lid: clamp01(half + lid + 0.3 * doubt),
          look: gaze,
          lift: 0.12 * (1 - awake),
          x: 23 * (1 - awake),
          y: mix(42, 14, awake),
          brow: clamp01(1 - awake),
        },
        {
          smile: 0,
          flat: 1 - 0.75 * swell(t, 0.3, 1.5),
          oh: 0.75 * swell(t, 0.3, 1.5),
          cheek: 0,
          size: ramp(t, 0.1, 0.36) * (1 - ramp(t, 2.46, 2.66)),
        },
      ),
      hands: pair(502, (side) => ({
        glove: "grip",
        x: 222 + 8 * down + 280 * paper.fold,
        y: y + (147 + side * 6) * paper.tip + (side ? 280 : -280) * tilt,
        turn: -0.1 * down,
        scale: 1,
        shoulder: [330, 880 + 60 * down],
        arm: 170,
        front: true,
        armFront: false,
      })),
      paper,
      body: {
        neck: [head.x, head.y - 30],
        foot: [512, 890],
        neckWidth: 81,
        footWidth: 150,
      },
      cheer: 0,
    };
  },
};

function mix(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

/** Up in the corner, one picture, and gone. Eight tenths of a second for all of it. */
const snap: Clip = {
  length: 0.92,
  pose: (t) => {
    const rise = track(t, 970, [
      [0, 0, { f: 3.6, z: 0.72 }],
      [0.6, -26, { f: 5, z: 0.9 }],
      [0.68, 990, { f: 3.1, z: 1 }],
    ]);
    const kick =
      knock(t, FLASH_AT, 1, { f: 4.6, z: 0.45 }) + knock(t, 0.12, -0.35, { f: 4, z: 0.6 });
    const aim = track(t, 1, [
      [0.07, 0, { f: 4.4, z: 0.72 }],
      [0.5, 0.92, { f: 4.4, z: 0.78 }],
    ]);
    const pleased = track(t, 0, [[0.46, 1, SNAP]]);
    const head = standing(136, 22, 0.828, {
      stretch: 1 - 0.045 * kick + track(t, 0.12, [[0.06, 0, { f: 4, z: 0.5 }]]),
      turn: -0.05 * kick + 0.05 * (1 - aim) - 0.03,
      hair: 0.1 * kick + track(t, 0.2, [[0.06, 0, LOOSE]]),
      faceX: -30 * pleased,
    });
    head.y += rise + 8 * kick;
    const camera = {
      x: 392 + 60 * aim,
      y: 612 + 214 * aim + rise + 16 * kick,
      turn: 0.12 * aim - 0.09 * kick,
      scale: 1,
      flash: clamp01((t - FLASH_AT) / 0.25),
    };
    const hold = (dx: number, dy: number): Point => {
      const c = Math.cos(camera.turn);
      const s = Math.sin(camera.turn);
      return [camera.x + dx * c - dy * s, camera.y + dx * s + dy * c];
    };
    const right = hold(-242, 43);
    const left = hold(208, 178);
    return {
      figure: true,
      head,
      crown: seated(head, {
        ...WORN,
        lift: 26 * Math.max(0, kick) + track(t, 60, [[0.05, 0, LOOSE]]),
      }),
      ...face(
        { look: 1 - pleased, lid: clamp01(blinkAt(t, 0.02)), squeeze: 0 },
        {
          look: 1 - pleased,
          lid: clamp01(0.3 * swell(t, 0.2, 0.5) + track(t, 0, [[0.52, 1, LID]])),
          y: 20 * pleased,
        },
        { smile: 1 - clamp01(pleased), grin: clamp01(pleased) },
      ),
      hands: [
        {
          glove: "shutter",
          x: right[0],
          y: right[1],
          turn: camera.turn,
          scale: 1,
          mirror: false,
          shoulder: [360, 790 + rise],
          arm: 340,
          bend: -1,
          rim: -1,
          light: "cyan",
          front: true,
          armFront: false,
        },
        {
          glove: "cradle",
          x: left[0],
          y: left[1],
          turn: camera.turn,
          scale: 1,
          mirror: false,
          shoulder: [665, 755 + rise],
          arm: 340,
          bend: -1,
          rim: -1,
          light: "violet",
          front: true,
          armFront: false,
        },
      ],
      camera,
      body: {
        neck: [head.x + 5, head.y - 26],
        foot: [530, 960],
        neckWidth: 86,
        footWidth: 160,
      },
      cheer: 0,
    };
  },
};

/** Where the cards in his hand would meet, a hand's length below them, and how far apart they are. */
const FAN: Point = [489, 1040];
const FAN_REACH = 324;
const FAN_STEP = 0.36;

/** One card of a hand, `lean` steps round from the middle. */
function dealt(lean: number, over: Partial<CardPose> = {}): CardPose {
  const turn = FAN_STEP * lean;
  // The outer ones stick out a little, or their corners would show under his thumbs.
  const reach = FAN_REACH + 26 * Math.max(0, Math.abs(lean) - 1);
  return {
    x: FAN[0] + reach * Math.sin(turn),
    y: FAN[1] - reach * Math.cos(turn),
    turn,
    scale: 1,
    flip: 1,
    print: "star",
    gleam: 0,
    ...over,
  };
}

/** The collector: squares up his cards, throws them open, and lifts an eyebrow at you. */
const fan: Clip = {
  length: 3.3,
  pose: (t) => {
    const open = (late: number) =>
      track(t, 1, [
        [0.1 + late, 0.05, MOVE],
        [0.66 + late, 2, { f: 3, z: 0.52 }],
        [2.24 + late, 1, SOFT],
      ]);
    const left = open(0);
    const right = open(0.05);
    // What is behind the two that show: they only come out from there when the hand is thrown open.
    const near = (wide: number) => (wide < 1 ? wide : 1 + 0.06 * (wide - 1));
    const wide = (left + right) / 2 - 1;
    const down = track(t, 0, [
      [0.04, 1, DART],
      [0.7, 0, DART],
    ]);
    const you = track(t, 0, [
      [0.78, 1, DART],
      [2.32, 0, DART],
    ]);
    const doubt = track(t, 0, [
      [0.98, 1, { f: 4, z: 0.62 }],
      [2.2, 0, MOVE],
    ]);
    const nod = track(t, 0, [
      [0.06, 1, MOVE],
      [0.64, -0.7, { f: 3, z: 0.6 }],
      [2.24, 0, SOFT],
    ]);
    const late = track(t, 0, [
      [0.1, 1, SOFT],
      [0.7, -0.7, { f: 2.3, z: 0.42 }],
      [2.28, 0, SOFT],
    ]);
    const lid = blinkAt(t, 0.72) + blinkAt(t, 2.28);
    const head = standing(116, -30, 0.795, {
      turn: -0.014 + 0.02 * nod - 0.035 * doubt,
      stretch: 1 - 0.022 * nod,
      faceX: -29 * you,
      faceY: -40 + 44 * you + 16 * down,
      hair: -0.015 + 0.05 * (nod - late),
    });
    head.y += 9 * nod;
    return {
      figure: true,
      head,
      crown: seated(head, {
        scale: 1.11,
        slide: 6,
        lift: 18 * (nod - late) - 3,
        turn: 0.085 + 0.03 * (nod - late),
      }),
      ...face(
        {
          x: -32 * (1 - you),
          y: -7 * (1 - you),
          lid: clamp01(0.52 + 0.48 * lid + 0.08 * down - 0.12 * you),
          lidTilt: 0.11,
          look: 0.72 * (1 - you) - 0.35 * down,
          lift: 0.75 * down,
          pupil: 0.62 + 0.38 * you,
          slice: you,
        },
        {
          x: -26 * (1 - you),
          y: 14 - 8 * you,
          lid: clamp01(0.39 + 0.61 * lid + 0.1 * down - 0.36 * doubt),
          lidTilt: -0.57 * (1 - you),
          look: 0.8 * (1 - you) - 0.35 * down,
          lift: 0.75 * down,
          pupil: 0.62 + 0.38 * you,
          slice: you,
          size: 1 + 0.05 * doubt,
          brow: clamp01(doubt),
          browLift: 20 * doubt,
          browTilt: 0.16 * doubt,
        },
        { cheek: 1 + 0.2 * doubt },
      ),
      cards: [
        dealt(-left, { print: "crown" }),
        dealt(right, { print: "crown" }),
        dealt(-near(left), { print: "plain" }),
        dealt(near(right), { print: "plain" }),
        dealt(0, {
          y: FAN[1] - FAN_REACH - 6 * wide,
          gleam: clamp01((t - 0.92) / 0.62),
        }),
      ],
      hands: pair(489, (side) => {
        const apart = (side ? right : left) - 1;
        return {
          glove: "hold",
          x: 262 - 20 * apart,
          y: 872 + 6 * Math.abs(apart),
          turn: -0.1 * apart,
          scale: 1,
          shoulder: [300, 784],
          arm: 130,
          girth: 172,
          front: true,
          armFront: true,
        };
        // These arms hang down, so what is outside is on their other side.
      }).map((hand) => ({ ...hand, bend: hand.mirror ? -1 : 1, rim: hand.mirror ? -1 : 1 })),
      body: {
        neck: [489, head.y - 40],
        foot: [489, 912],
        neckWidth: 130,
        footWidth: 190,
        lit: false,
      },
      cheer: 0,
    };
  },
};

/** A deal: one card over his head, one under his chin, both caught, and a nod. */
const swap: Clip = {
  length: 2.6,
  pose: (t) => {
    const thrown = 0.56;
    const caught = 1.14;
    const rise = track(t, 900, [
      [0, 0, { f: 2.9, z: 0.72 }],
      [2.16, 940, { f: 2.7, z: 1 }],
    ]);
    const share = clamp01((t - thrown) / (caught - thrown));
    // Down to get ready, up to let go, and down again under what they catch.
    const heave = track(t, 0, [
      [0.3, 46, MOVE],
      [0.48, -64, { f: 4.4, z: 0.7 }],
      [0.74, 0, SOFT],
    ]);
    const weight = knock(t, caught, 38, { f: 3, z: 0.42 });
    const nods = swell(t, 1.32, 1.7) + 0.6 * swell(t, 1.68, 2.02) - 0.3 * swell(t, 1.18, 1.4);
    const pleased = track(t, 0, [[1.26, 1, SNAP]]);
    const watching = track(t, 0, [
      [0.5, 1, DART],
      [1.12, 0, DART],
    ]);
    // His eyes stay on the one in the air, and end up on what he got.
    const across = watching * (2 * share - 1);
    const lid = blinkAt(t, 0.22);
    const head = standing(512 - 352, 120, 0.7, {
      stretch: 1 - 0.05 * nods - 0.0007 * weight + track(t, 0.1, [[0.1, 0, BOUNCE]]),
      faceX: 22 * across,
      faceY: 50 * nods - 34 * watching,
      turn: 0.045 * across,
      hair: track(t, 0.2, [[0.08, 0, LOOSE]]) - 0.07 * nods + 0.0012 * weight,
    });
    head.y += rise + 24 * nods + 0.35 * weight;
    const eyes: Partial<EyePose> = {
      look: 0.9 * across,
      lift: -0.9 * watching,
      lid,
      squeeze: clamp01(pleased),
      size: 1 + 0.05 * watching,
    };
    const held = (side: 0 | 1): Point => [
      side ? 1024 - 150 : 150,
      826 + rise + heave + weight * (side ? 1 : 0.8),
    ];
    /** From one hand to the other, rising `height` on the way. */
    const flight = (from: 0 | 1, height: number, over: (share: number) => Partial<CardPose>) => {
      const a = held(from);
      const b = held(from ? 0 : 1);
      const inward = (side: 0 | 1) => (side ? -84 : 84);
      const lean = from ? 0.16 : -0.16;
      const card: CardPose = {
        x: mix(a[0] + inward(from), b[0] + inward(from ? 0 : 1), share),
        y: mix(a[1], b[1], share) - 142 - 4 * height * share * (1 - share),
        turn: mix(lean, -lean, share),
        scale: 0.94,
        flip: 1,
        print: from ? "crown" : "star",
        gleam: 0,
      };
      return { ...card, ...over(share) };
    };
    return {
      figure: true,
      head,
      crown: seated(head, {
        ...WORN,
        lift: 22 * swell(t, 1.46, 1.76) + track(t, 50, [[0.1, 0, LOOSE]]) + 0.3 * weight,
        turn: WORN.turn + 0.05 * nods,
      }),
      ...face(eyes, eyes, { smile: 1, cheek: 1 + 0.25 * pleased }),
      cards: [
        flight(1, -34, (s) => ({ flip: Math.cos(Math.PI * 2 * s) })),
        flight(0, 610, (s) => ({ turn: mix(-0.16, 0.16, s) + Math.PI * 2 * s })),
      ],
      hands: pair(512, (side) => {
        const [x, y] = held(side);
        return {
          glove: "hold",
          x: side ? 1024 - x : x,
          y,
          turn: 0.003 * heave - 0.06,
          scale: 0.94,
          shoulder: [420, 806 + rise],
          arm: 336,
          front: true,
          armFront: false,
        };
      }),
      body: {
        neck: [head.x, head.y - 26],
        foot: [512, 960 + Math.max(0, rise)],
        neckWidth: 80,
        footWidth: 146,
      },
      cheer: 0,
    };
  },
};

/** The crown turned by `angle` about its own middle rather than its rim. */
function tumbled(crown: CrownPose, angle: number): CrownPose {
  const reach = 104 * crown.scale;
  const turn = crown.turn + angle;
  return {
    ...crown,
    x: crown.x + reach * (Math.sin(crown.turn) - Math.sin(turn)),
    y: crown.y - reach * (Math.cos(crown.turn) - Math.cos(turn)),
    turn,
  };
}

/** Another day on the run: up, the crown off his head and once round, and back on it. */
const streak: Clip = {
  length: 1.6,
  pose: (t) => {
    const thrown = 0.2;
    const land = 0.86;
    const hops = [0.09];
    const hit = knock(t, land, 1, { f: 3.6, z: 0.42 });
    const rise = track(t, 800, [
      [0, -70, { f: 3.2, z: 0.76 }],
      [0.34, 0, { f: 3, z: 0.55 }],
      [1.2, 900, { f: 3, z: 1 }],
    ]);
    const late = track(t, 800, [
      [0.03, -70, { f: 2.5, z: 0.6 }],
      [0.38, 0, { f: 2.4, z: 0.42 }],
      [1.23, 900, { f: 3, z: 1 }],
    ]);
    const up = track(t, 0, [
      [0.18, 1, DART],
      [0.8, 0, DART],
    ]);
    const joy = track(t, 0, [[0.84, 1, SNAP]]);
    const head = standing(146, 140, 0.72, {
      stretch: 1 + track(t, 0.1, [[0.14, 0, BOUNCE]]) - 0.075 * hit,
      turn: -0.05 * up + 0.03 * joy,
      faceX: 24 * up,
      faceY: -34 * up,
      hair: (late - rise) * 0.0011 - 0.05 * hit,
    });
    head.y += rise + 12 * hit;
    const seat = seated(head, WORN);
    const air = toss(t, thrown, land, 236, hops);
    return {
      figure: true,
      head,
      crown: {
        ...tumbled({ ...seat, y: seat.y - air }, Math.PI * 2 * ramp(t, thrown, land - 0.02)),
        open: clamp01(air / 40),
        stretch: 1 - 0.1 * hit,
      },
      ...face(
        { look: 0.5 * up, lift: -0.9 * up, squeeze: clamp01(joy), size: 1 + 0.06 * up },
        { look: 0.5 * up, lift: -0.9 * up, squeeze: clamp01(joy), size: 1 + 0.06 * up },
        { smile: 0, laugh: joy, oh: clamp01(1 - joy), cheek: 0 },
      ),
      hands: pair(486, (side) => {
        const wait = side * 0.04;
        const lift = track(t, 300, [
          [0.08 + wait, -30, { f: 3, z: 0.6 }],
          [0.4 + wait, 0, SOFT],
        ]);
        const pump = track(t, 0, [
          [0.72 + wait, 1, MOVE],
          [0.88 + wait, 0, BOUNCE],
        ]);
        return {
          glove: "fist",
          x: (side ? 110 : 160) + 0.3 * lift + 8 * pump,
          y: 566 + rise * 0.74 + lift + 44 * pump,
          turn: 0.0016 * lift - 0.07 * pump,
          scale: 1,
          shoulder: [376, 806 + rise * 0.6],
          arm: 330,
          front: side === 0,
          armFront: false,
        };
      }),
      body: {
        neck: [head.x + 10, head.y - 24],
        foot: [510, 930 + Math.max(0, rise)],
        neckWidth: 92,
        footWidth: 172,
      },
      cheer: clamp01((t - 0.82) / 0.6),
    };
  },
};

export const CLIPS: Record<ClipName, Clip> = {
  blink,
  doubleBlink,
  tidy,
  greet,
  celebrate,
  shrug,
  peek,
  snap,
  fan,
  swap,
  streak,
};
