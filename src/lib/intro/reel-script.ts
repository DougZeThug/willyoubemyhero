// An opening written down rather than programmed: where everything is at which moment, what glows,
// what flies and what is heard. It travels in the film's own file, so a card nobody has found yet
// is not described anywhere in the app.
import { list, maybe, need, number, object, text, yes } from "./checks";
import { FAR, LAST, at, colour, moving, numbers, some, three, track, two } from "./tracks";
import type { Track, V3 } from "./tracks";

export type { Track } from "./tracks";

export type ReelPool = {
  x: Track;
  y: Track;
  /** How far it reaches. */
  r: Track;
  /** How much flatter than round. */
  shape: Track;
  k: Track;
};
/** A light of its own colour. `edge` 1 is soft; higher draws a sharper circle. */
export type ReelSpot = ReelPool & { color: V3; edge: number };

/**
 * A soft place in a picture: what lies in its middle is moved this far, less and less towards its
 * edge, and past that nothing is. A cheek, an eyelid, the ends of a fringe. All in card pixels.
 */
export type ReelBend = {
  at: [number, number];
  /** How far it reaches to the left, up, to the right and down. */
  reach: [number, number, number, number];
  /** The share of that which goes along whole. */
  core: number;
  x: Track;
  y: Track;
  /** A wave running through it: how far at most, how much of that, and radians in time and by pixel. */
  sway?: { by: [number, number]; k: Track; phase: Track; way: [number, number] };
};

export type ReelThing = {
  /** A loose piece by its place in the file, or a ball drawn on the spot. */
  prop: number | "fx" | "pong" | "basket";
  /** From when to when it is there at all. */
  show: [number, number];
  x: Track;
  y: Track;
  z: Track;
  scale?: Track;
  turn?: Track;
  sx?: Track;
  sy?: Track;
  alpha?: Track;
  light?: Track;
  /** A ball's radius. */
  r?: number;
  behind?: boolean;
  held?: boolean;
  /** Its own colours whatever the light does: drawn shots come with their light in them. */
  printed?: boolean;
  shade?: number;
  /** From when on it is swallowed by an opening: middle and radii. */
  hole?: { from: number; at: [number, number, number, number] };
  shadow?: { x: Track; y: Track; z: Track; size: Track; k: Track };
  /** Shows only up to `k` along this way over it, or round its middle when there is no way. */
  wipe?: { way: [number, number]; k: Track; soft: number };
  bend?: ReelBend[];
};

/** Specks thrown out together or one after another; each is worked out from its own birth. */
export type ReelSpray = {
  at: number;
  /** Over how long they come. 0: all at once. */
  over: number;
  n: number;
  seed: number;
  /** Where they come from, asked at each one's birth. */
  x: Track;
  y: Track;
  z: number;
  /** How far round that place. */
  area: [number, number];
  /** Which way, in radians from straight up, and how far to either side. */
  aim: number;
  fan: number;
  power: number;
  /** The slowest one's share of that. */
  even: number;
  g: number;
  drag: number;
  life: number;
  /** At its birth and at its end. */
  size: [number, number];
  colors: V3[];
  alpha: number;
  /** Which share of its life it takes to come, and to go. */
  fade: [number, number];
  kind: number;
  /** How long it is drawn; below 0 it follows its speed. */
  stretch: number;
  spin: number;
  /** Behind the player, so that nothing crosses a face. */
  behind?: boolean;
};

type Heard = {
  at: number;
  dur: number;
  peak: number;
  f0: number;
  f1: number;
  attack?: number;
  wet?: number;
  pan?: number;
  glide?: number;
  cut?: number;
  q?: number;
  heavy?: boolean;
};
export type ReelSound = Heard &
  ({ make: "tone"; type?: OscillatorType } | { make: "hiss"; type?: BiquadFilterType });

export type Reel = {
  beats: number[];
  plip: number;
  thuds: [number, number][];
  blur: Track;
  camera: { fx: Track; fy: Track; zoom: Track; ex: Track; ey: Track; ez: Track };
  pool: ReelPool;
  /** The colour of that pool. */
  warm?: V3;
  spots: ReelSpot[];
  /** They are there in the dark already, this far from home. */
  player?: { x: Track; y: Track; z: Track };
  /** How far from home they start to walk in. */
  enter?: V3;
  digits?: {
    quad: [[number, number], [number, number], [number, number]];
    shows: [number, string][];
  };
  things: ReelThing[];
  sprays: ReelSpray[];
  sounds: ReelSound[];
};

/** More than any film needs; past it a phone would be drawing one file for good. */
const MOST = { things: 60, bends: 16, spots: 10, sprays: 60, specks: 240, sounds: 500 };

function pool(v: unknown, what: string): ReelPool {
  const o = object(v, what);
  const read = moving(what);
  return { x: read(o.x), y: read(o.y), r: read(o.r), shape: read(o.shape), k: read(o.k) };
}

function spot(v: unknown): ReelSpot {
  const o = object(v, "spots");
  return {
    ...pool(v, "spots"),
    color: colour(o.color, "spots"),
    edge: number(o.edge, 0.5, 12, "spots"),
  };
}

function bend(v: unknown): ReelBend {
  const o = object(v, "bend");
  const read = moving("bend");
  const [left = 0, up = 0, right = 0, down = 0] = numbers(o.reach, 4, "bend", 0.5, 4096);
  return {
    at: two(o.at, "bend"),
    reach: [left, up, right, down],
    core: number(o.core, 0, 0.95, "bend"),
    x: read(o.x),
    y: read(o.y),
    sway: maybe(o.sway, (w) => {
      const it = object(w, "bend");
      return {
        by: two(it.by, "bend", -400, 400),
        k: read(it.k),
        phase: read(it.phase),
        way: two(it.way, "bend", -4, 4),
      };
    }),
  };
}

function thing(v: unknown, pieces: number): ReelThing {
  const o = object(v, "things");
  const { prop } = o;
  need(
    prop === "fx" ||
      prop === "pong" ||
      prop === "basket" ||
      (typeof prop === "number" && Number.isInteger(prop) && prop >= 0 && prop < pieces),
    "things",
  );
  const read = moving("things");
  return {
    prop,
    show: two(o.show, "things", -1, LAST),
    x: read(o.x),
    y: read(o.y),
    z: read(o.z),
    scale: maybe(o.scale, read),
    turn: maybe(o.turn, read),
    sx: maybe(o.sx, read),
    sy: maybe(o.sy, read),
    alpha: maybe(o.alpha, read),
    light: maybe(o.light, read),
    r: maybe(o.r, (n) => number(n, 0, 400, "things")),
    behind: maybe(o.behind, (b) => yes(b, "things")),
    held: maybe(o.held, (b) => yes(b, "things")),
    printed: maybe(o.printed, (b) => yes(b, "things")),
    shade: maybe(o.shade, (n) => number(n, 0, 4, "things")),
    hole: maybe(o.hole, (h) => {
      const it = object(h, "hole");
      const [x = 0, y = 0, rx = 0, ry = 0] = numbers(it.at, 4, "hole");
      return { from: at(it.from, "hole"), at: [x, y, rx, ry] };
    }),
    shadow: maybe(o.shadow, (s) => {
      const it = object(s, "shadow");
      return { x: read(it.x), y: read(it.y), z: read(it.z), size: read(it.size), k: read(it.k) };
    }),
    wipe: maybe(o.wipe, (w) => {
      const it = object(w, "wipe");
      return {
        way: two(it.way, "wipe", -1, 1),
        k: read(it.k),
        soft: number(it.soft, 0.001, 2, "wipe"),
      };
    }),
    bend: maybe(o.bend, (b) => some(b, MOST.bends, "bend").map(bend)),
  };
}

function spray(v: unknown): ReelSpray {
  const o = object(v, "sprays");
  const n = number(o.n, 1, MOST.specks, "sprays");
  need(Number.isInteger(n), "sprays");
  const colors = some(o.colors, 12, "sprays").map((c) => colour(c, "sprays"));
  need(colors.length > 0, "sprays");
  const between = (low: number, high: number, value: unknown) => number(value, low, high, "sprays");
  return {
    at: at(o.at, "sprays"),
    over: between(0, LAST, o.over),
    n,
    seed: between(0, 1e5, o.seed),
    x: track(o.x, "sprays"),
    y: track(o.y, "sprays"),
    z: between(-FAR, FAR, o.z),
    area: two(o.area, "sprays"),
    aim: between(-10, 10, o.aim),
    fan: between(0, 10, o.fan),
    power: between(-FAR, FAR, o.power),
    even: between(0, 1, o.even),
    g: between(-FAR, FAR, o.g),
    drag: between(0.01, 40, o.drag),
    life: between(0.02, LAST, o.life),
    size: two(o.size, "sprays", 0, 800),
    colors,
    alpha: between(0, 4, o.alpha),
    fade: two(o.fade, "sprays", 0, 1),
    kind: between(0, 6, o.kind),
    stretch: between(-1, 40, o.stretch),
    spin: between(-60, 60, o.spin),
    behind: maybe(o.behind, (b) => yes(b, "sprays")),
  };
}

const WAVES = ["sine", "square", "sawtooth", "triangle"] as const;
const FILTERS = ["lowpass", "highpass", "bandpass"] as const;

/** One of these words, if there is a word at all. */
const oneOf =
  <K extends string>(kinds: readonly K[]) =>
  (v: unknown): K => {
    const kind = kinds.find((k) => k === v);
    need(kind !== undefined, "sounds");
    return kind;
  };

function sound(v: unknown): ReelSound {
  const o = object(v, "sounds");
  const between = (low: number, high: number) => (n: unknown) => number(n, low, high, "sounds");
  const pitch = between(20, 16000);
  const heard: Heard = {
    at: number(o.at, 0, LAST - 1, "sounds"),
    dur: number(o.dur, 0.004, 6, "sounds"),
    peak: number(o.peak, 0, 2, "sounds"),
    f0: pitch(o.f0),
    f1: pitch(o.f1),
    attack: maybe(o.attack, between(0, 4)),
    wet: maybe(o.wet, between(0, 2)),
    pan: maybe(o.pan, between(-1, 1)),
    glide: maybe(o.glide, between(0.001, 6)),
    cut: maybe(o.cut, pitch),
    q: maybe(o.q, between(0.01, 60)),
    heavy: maybe(o.heavy, (b) => yes(b, "sounds")),
  };
  if (o.make === "tone") return { ...heard, make: "tone", type: maybe(o.type, oneOf(WAVES)) };
  need(o.make === "hiss", "sounds");
  return { ...heard, make: "hiss", type: maybe(o.type, oneOf(FILTERS)) };
}

export const readSpots = (v: unknown) => some(v, MOST.spots, "spots").map(spot);
export const readSprays = (v: unknown) => some(v, MOST.sprays, "sprays").map(spray);
export const readSounds = (v: unknown) => some(v, MOST.sounds, "sounds").map(sound);

function digits(v: unknown): NonNullable<Reel["digits"]> {
  const o = object(v, "digits");
  const [a, b, c, ...rest] = list(o.quad, "digits").map((p) => two(p, "digits"));
  need(!!a && !!b && !!c && rest.length === 0, "digits");
  const shows = some(o.shows, 400, "digits").map((s): [number, string] => {
    const [from, says, ...more] = list(s, "digits");
    need(more.length === 0, "digits");
    const words = text(says, "digits");
    need(/^[0-9:. ]{1,12}$/.test(words), "digits");
    return [at(from, "digits"), words];
  });
  need(shows.length > 0, "digits");
  return { quad: [a, b, c], shows };
}

/** Throws where anything about it is out of place. `pieces`: how many the file has. */
export function readReel(v: unknown, pieces: number): Reel {
  const o = object(v, "reel");
  const camera = object(o.camera, "camera");
  const cam = moving("camera");
  const beats = some(o.beats, 40, "beats").map((b) => at(b, "beats"));
  need(beats.length > 0, "beats");
  return {
    beats,
    plip: number(o.plip, 0, 2.7, "plip"),
    thuds: some(o.thuds, 40, "thuds").map((t) => two(t, "thuds", -1, LAST)),
    blur: track(o.blur, "blur"),
    camera: {
      fx: cam(camera.fx),
      fy: cam(camera.fy),
      zoom: cam(camera.zoom),
      ex: cam(camera.ex),
      ey: cam(camera.ey),
      ez: cam(camera.ez),
    },
    pool: pool(o.pool, "pool"),
    warm: maybe(o.warm, (c) => colour(c, "warm")),
    spots: readSpots(o.spots),
    player: maybe(o.player, (p) => {
      const it = object(p, "player");
      const read = moving("player");
      return { x: read(it.x), y: read(it.y), z: read(it.z) };
    }),
    enter: maybe(o.enter, (e) => three(e, "enter")),
    digits: maybe(o.digits, digits),
    things: some(o.things, MOST.things, "things").map((t) => thing(t, pieces)),
    sprays: readSprays(o.sprays),
    sounds: readSounds(o.sounds),
  };
}
