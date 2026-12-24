// The foil opening, as data: how a finger tears it, when each part happens, and
// where the cards go. No DOM and no WebGL here, so a test can run it by hand.
//
// It says the same thing pack-ceremony.ts says for the CSS pack, which is still
// what plays without WebGL2 and what a skipped foil falls back to.

import type { SfxCue } from "./card-sfx";
import type { FoilPack, Vec } from "./foil-cloth";
import { seededRng } from "./format";
import { TEAR } from "./pack";
import { packJitter } from "./pack-ceremony";
import { nth } from "./utils";

/** How a finger tears the foil. */
export const FOIL_TEAR = {
  /** Travel that is ignored, in pixels: a thumb landing is not a thumb pulling. */
  slop: 10,
  /** Let go short of this and the foil springs shut. Past it, the tear stays. */
  keeps: 0.15,
  /** The stroke that opens the pack has to travel this far itself, in pack widths. */
  stroke: 0.1,
  /** Where the tear waits when there is nothing to deal yet. */
  refused: 0.55,
} as const;

/**
 * Where the tear is, given one stroke of the finger.
 *
 * A stroke carries on from wherever the last one left it, and never closes what
 * is already open. It stops just short of opening the pack until this stroke has
 * done some pulling of its own, so a tap on a half-torn pack cannot open it.
 */
export function strokeFront(args: {
  /** Where the tear was when the finger landed. */
  from: number;
  startX: number;
  x: number;
  width: number;
}): { front: number; commits: boolean } {
  const { from, startX, x, width } = args;
  if (!(width > 0)) return { front: from, commits: false };
  const pulled = Math.max(0, x - startX - FOIL_TEAR.slop) / width;
  const front = Math.min(1, from + pulled / TEAR.span);
  if (front < TEAR.threshold) return { front, commits: false };
  if (pulled < FOIL_TEAR.stroke) return { front: TEAR.threshold - 0.01, commits: false };
  return { front, commits: true };
}

/**
 * Which pack this is: whose, and with which picture on it.
 *
 * Without the signature on the picture's address, which is replaced every so often
 * for the same picture.
 */
export function packKey(seed: string, art: string | null): string {
  return `${seed} ${art?.split("?")[0] ?? ""}`;
}

/** Milliseconds from the moment the pack is dealt. */
export const FOIL_AT = {
  /** The strip is off, from edge to edge. */
  parted: 260,
  /** The cards start up out of the mouth. */
  rise: 430,
  /** The wrapper is let go of. */
  shed: 1080,
  /** The cards spread, face down, all alike. */
  fan: 1290,
  /** They square up into a deck. */
  gather: 2600,
  /** The stand has the screen. */
  done: 3120,
} as const;

/** Which sound goes with which moment. The same sounds the CSS pack makes. */
const CUES: readonly { at: number; cue: SfxCue }[] = [
  { at: 0, cue: "tearRip" },
  { at: FOIL_AT.parted, cue: "packOpen" },
  { at: FOIL_AT.rise, cue: "packBurst" },
  { at: FOIL_AT.gather, cue: "deckGather" },
];

/** A card in the air. Offsets and width in pack widths, y down like the page. */
export type FlyingCard = { x: number; y: number; w: number; rotate: number };

const FAN_X = 0.36;
const FAN_TILT = 11;

/** Where a card is heading at `ms`. Card 0 is the front one: the stand shows it first. */
export function cardGoal(i: number, n: number, ms: number): FlyingCard {
  const off = i - (n - 1) / 2;
  if (ms < FOIL_AT.rise) return { x: 0, y: 0.065, w: 0.75, rotate: 0 };
  if (ms < FOIL_AT.fan) return { x: off * 0.035, y: -0.36 - i * 0.075, w: 0.75, rotate: off * 2.6 };
  if (ms < FOIL_AT.gather) {
    const step = n > 1 ? Math.min(FAN_X, (FAN_X * 2) / (n - 1)) : 0;
    const across = n > 1 ? (2 * off) / (n - 1) : 0;
    return {
      x: off * step,
      y: -0.08 - (1 - across * across) * 0.075,
      w: 0.62,
      rotate: n > 1 ? off * Math.min(FAN_TILT, (FAN_TILT * 2) / (n - 1)) : 0,
    };
  }
  return { x: i * 0.013, y: i * 0.02, w: 0.84 * (1 - i * 0.015), rotate: i * 1.1 };
}

/** Which card is on top. The fan is topped by its middle card, a stack by its first. */
export function cardLayer(i: number, n: number, ms: number): number {
  const fanned = ms >= FOIL_AT.fan && ms < FOIL_AT.gather;
  return Math.round((n - (fanned ? Math.abs(i - (n - 1) / 2) : i)) * 10);
}

/** What the director drives. foil-pack.ts's stage, or a stand-in in a test. */
export type FoilActor = {
  cloth: Pick<FoilPack, "front" | "tearTo" | "pull" | "pose"> & { open: number };
  glow: number;
  throwStrip: (speed: Vec) => void;
  drop: () => void;
};

export type FoilDirector = {
  readonly cards: readonly FlyingCard[];
  /** Milliseconds since the pack was dealt, or null while it is sealed. */
  readonly at: number | null;
  /** The finger, or null when it has let go. `x` and `y` are its offset from where the strip is, in pack widths. */
  hold: (hand: Vec | null, front: number) => void;
  /** Dealt: play the rest. `pace` is how fast the tear was travelling, in packs a second. */
  commit: (pace: number) => void;
  /** Nothing to deal: the tear waits, and the next stroke tries again. */
  refuse: () => void;
  advance: (dt: number) => void;
};

type Moving = FlyingCard & { v: FlyingCard };
const AXES = ["x", "y", "w", "rotate"] as const;

export function createFoilDirector(args: {
  actor: FoilActor;
  seed: string;
  count: number;
  onCue: (cue: SfxCue) => void;
  onDone: () => void;
}): FoilDirector {
  const { actor, seed, count, onCue, onDone } = args;
  const { cloth } = actor;
  const jitter = packJitter(seed, count);
  const rng = seededRng(`${seed}:throw`);
  const aside = rng() * 0.3 - 0.3;
  const cards: Moving[] = Array.from({ length: count }, (_, i) => ({
    ...cardGoal(i, count, 0),
    v: { x: 0, y: 0, w: 0, rotate: 0 },
  }));
  let at: number | null = null;
  let healing = false;
  let from = 0;
  let speed = 2;
  let thrown = false;
  let shed = false;
  let done = false;
  let cued = 0;
  /** The pack being tugged by the hand, and springing back when it lets go. */
  const tug = { x: 0, y: 0, vx: 0, vy: 0, toX: 0, toY: 0 };

  function spring(card: Moving, i: number, ms: number, dt: number) {
    // Each card sets off after the one in front of it, so they are three cards.
    const goal = cardGoal(i, count, Math.max(0, ms - i * (ms < FOIL_AT.gather ? 70 : 25)));
    const own = nth(jitter, i);
    const gathering = ms >= FOIL_AT.gather;
    const k = (gathering ? 260 : ms >= FOIL_AT.fan ? 120 : 150) * own.stiffness;
    const c = (gathering ? 30 : ms >= FOIL_AT.fan ? 17 : 19) * own.damping;
    const lean = i === 0 && gathering ? 0 : own.rotate;
    const breath = ms >= FOIL_AT.fan && !gathering ? Math.sin(ms / 420 + i * 1.7) * 0.008 * own.breath : 0; // prettier-ignore
    for (const axis of AXES) {
      const to = goal[axis] + (axis === "rotate" ? lean : axis === "y" ? breath : 0);
      card.v[axis] += (k * (to - card[axis]) - c * card.v[axis]) * dt;
      card[axis] += card.v[axis] * dt;
    }
  }

  function play(ms: number) {
    while (cued < CUES.length && nth(CUES, cued).at <= ms) onCue(nth(CUES, cued++).cue);
    if (!thrown) {
      // Slow to start and quickest at the end, which is how foil lets go.
      const t = Math.min(1, ms / FOIL_AT.parted);
      cloth.tearTo(from + (1 - from) * t * (0.45 + 0.55 * t));
      if (t >= 1) {
        thrown = true;
        actor.throwStrip({ x: aside + speed * 0.03, y: 1.45 + speed * 0.12, z: 0.95 });
        cloth.pull(null);
        tug.toX = 0;
        tug.toY = 0;
        tug.vy -= 0.25;
      }
    }
    actor.glow = ms < FOIL_AT.parted ? 0.35 : 1;
    const parting = Math.min(1, Math.max(0, ms - FOIL_AT.parted * 0.7) / 320);
    cloth.open = 1 - (1 - parting) ** 3;
    if (!shed && ms >= FOIL_AT.shed) {
      shed = true;
      actor.drop();
    }
    if (!done && ms >= FOIL_AT.done) {
      done = true;
      onDone();
    }
  }

  function hold(hand: Vec | null, front: number) {
    if (at != null) return;
    cloth.pull(hand ?? { x: 0, y: 0, z: 0 });
    healing = !hand && front < FOIL_TEAR.keeps;
    if (hand) cloth.tearTo(front);
    actor.glow = front > 0.02 ? 0.12 + front * 0.3 : 0;
    tug.toX = hand ? 0.02 * front : 0;
    tug.toY = hand ? 0.012 * front : 0;
  }

  return {
    cards,
    get at() {
      return at;
    },
    hold,
    commit(pace) {
      if (at != null) return;
      at = 0;
      healing = false;
      from = cloth.front;
      speed = Math.min(4, Math.max(1, pace));
      if (from === 0) cloth.pull({ x: 0, y: 0, z: 0 });
      play(0);
    },
    refuse() {
      // The finger's own end is not heard after this, so it lets go here.
      hold(null, FOIL_TEAR.refused);
      cloth.tearTo(FOIL_TEAR.refused, true);
    },
    advance(dt) {
      if (healing) {
        const next = cloth.front - dt * 0.9;
        cloth.tearTo(Math.max(0, next), true);
        if (next <= 0) {
          healing = false;
          actor.glow = 0;
          cloth.pull(null);
        }
      }
      if (at != null) {
        at += dt * 1000;
        play(at);
      }
      // The springs and the foil take small steps whatever the frame rate is.
      let left = Math.min(dt, 0.05);
      while (left > 0) {
        const h = Math.min(left, 1 / 120);
        left -= h;
        tug.vx += (220 * (tug.toX - tug.x) - 14 * tug.vx) * h;
        tug.vy += (220 * (tug.toY - tug.y) - 14 * tug.vy) * h;
        tug.x += tug.vx * h;
        tug.y += tug.vy * h;
        if (at != null) cards.forEach((card, i) => spring(card, i, at ?? 0, h));
      }
      cloth.pose.x = tug.x;
      cloth.pose.y = tug.y;
    },
  };
}
