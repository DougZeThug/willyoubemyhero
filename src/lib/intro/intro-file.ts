// One athlete's introduction as a file: an ordinary WebP preview of the card with an extra RIFF
// chunk behind it, so any viewer shows the card and only this app finds the film in it.
//
// The chunk, `INTR`: uint32 LE length of a JSON header, the header, then the pictures end to end.
// Read by the server when a film is uploaded and by the phone before it plays, so: no DOM here, and
// nothing from the engine.

import { MAX_INTRO_BYTES } from "../media";
import { list, maybe, need, number, object, text } from "./checks";
import { readReel, type Reel } from "./reel-script";
import { readShow, type Show } from "./show-script";

export type Rect = [number, number, number, number];
export type V3 = [number, number, number];

/** What makes one athlete's film theirs, beyond which opening it has. */
export type IntroLook = {
  accent: V3;
  /** Multiplies the colour of the left, right and centre floodlight. */
  tint: { l: V3; r: V3; c: V3 };
  /** Semitones the brass is moved by. */
  tone: number;
  /** The heights camera flashes come from. Missing: the stage has its own spots. */
  crowd?: [number, number];
  aim?: [number, number];
  zoom?: number;
  /** They are there in the dark from the start and the camera goes to them. */
  stays?: boolean;
  /** How far the near parts of them stand out, 1 being an arm held out. */
  reach?: number;
  /** How much too big the first name flies in. */
  slam?: number;
  /** How much of the card's own lettering colour the big name keeps. */
  ink?: number;
  /** Left, top, right, bottom of what the dark leaves free. Missing: room for one person. */
  dark?: Rect;
  /** Where the floodlights hang: the left one, the right one, the middle one, x then y. */
  lamps?: [number, number, number, number, number, number];
  /** The colour of the lights on a string. */
  bulb?: V3;
  /** What the big letters are made of, where the card prints them too dark to go by. */
  face?: V3;
  /** Nobody takes pictures here. */
  quiet?: boolean;
  /** 1 softens and darkens the place past the edges of its picture. */
  edge: 0 | 1;
};

/** Where everything is on the card, in the card's own pixels. A `Rect` is x, y, width, height. */
export type IntroMeta = {
  W: number;
  H: number;
  /** Left, top, right, bottom of the picture window. Not a width and a height. */
  win: Rect;
  plate: Rect;
  player: Rect;
  table?: Rect;
  /** Pieces cut loose from the picture. */
  props: Rect[];
  /** Shot for the card's own place: seen from there from the first moment on, on every screen. */
  whole?: boolean;
  /** The strokes or the splash drawn round what happens. */
  fx?: Rect;
  board?: { rect: Rect; color: V3 };
  name: Rect;
  /** It comes with a picture of the card without its name, as large as `name`. */
  blank?: boolean;
  /** How many units its picture counts to one of the card's; small names count in more. */
  fine?: number;
  /** Left, top, right, bottom of each letter, then its line: 0 the first name, 1 the last. */
  letters: [number, number, number, number, number][];
};

/**
 * Drawn shots as coded video, shown as the picture of one loose piece from `from` on. The piece's
 * own picture is the first one of the clip, for the moment before the decoder has caught up.
 */
export type IntroClip = {
  prop: number;
  /** As a video decoder wants to hear it, such as `avc1.64001f`. */
  codec: string;
  w: number;
  h: number;
  fps: number;
  from: number;
  /** The first so many bytes set the decoder up; the coded pictures follow. */
  setup: number;
  sizes: number[];
  /** Which moment of the clip each coded picture is, counted in pictures. */
  shown: number[];
  /** Which of them stand on their own. The first one has to. */
  keys: number[];
};
/** A recording that is heard under the film's own sounds. */
export type IntroTake = { from: number; peak: number };

export type IntroFile = {
  opening: string;
  first: string;
  last: string;
  look: IntroLook;
  meta: IntroMeta;
  pictures: Record<string, Uint8Array>;
  /** The opening itself, for the one kind that is written down in the file. */
  reel?: Reel;
  /** A second half of its own. Without one it has the half that `timeline.ts` tells. */
  show?: Show;
  /** Its bytes are the picture named `clip`. */
  clip?: IntroClip;
  /** Its bytes are the picture named `take`. */
  take?: IntroTake;
};

/** Every opening there is, and how many loose pieces its card has to come with. */
export const INTRO_OPENINGS = {
  paper: 3,
  "cup-slide": 1,
  rim: 1,
  bag: 1,
  swish: 1,
  can: 0,
  dribble: 0,
  flips: 2,
  sink: 1,
  headlights: 0,
  footsteps: 0,
  "slow-flip": 1,
  sprint: 0,
  cone: 1,
  crown: 1,
  sign: 1,
  playbook: 18,
  rain: 2,
  /** Written down in the file, with as many pieces as it says. */
  reel: null,
} as const;

export type IntroOpening = keyof typeof INTRO_OPENINGS;

export function isIntroOpening(id: unknown): id is IntroOpening {
  return typeof id === "string" && Object.hasOwn(INTRO_OPENINGS, id);
}

const LAYERS = [
  "plate",
  "plate-soft",
  "plate-aux",
  "player",
  "player-n",
  "player-z",
  "frame",
  "frame-id",
  "name",
] as const;

/** The names of the pictures a card with these measurements has to come with. */
export function introPictureNames(
  meta: Pick<IntroMeta, "table" | "fx" | "props" | "blank">,
): string[] {
  return [
    ...LAYERS,
    ...(meta.table ? ["table"] : []),
    ...(meta.fx ? ["fx"] : []),
    ...(meta.blank ? ["blank"] : []),
    ...meta.props.map((_, i) => `prop${i}`),
  ];
}

const MAX_HEADER_BYTES = 192 * 1024;
const MAX_PIECES = 48;
/** Twelve seconds of thirty pictures each. */
const MAX_CLIP_FRAMES = 360;
/** The name picture marks each letter with a tenth of a byte, so there is no 27th. */
const MAX_LETTERS = 26;
const FAR = 8192;

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function saysAt(bytes: Uint8Array, at: number, text: string) {
  if (at + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[at + i] !== text.charCodeAt(i)) return false;
  return true;
}

const isWebp = (b: Uint8Array) => saysAt(b, 0, "RIFF") && saysAt(b, 8, "WEBP");
const isPng = (b: Uint8Array) => saysAt(b, 0, "\x89PNG\r\n\x1a\n");

/** Where the film's chunk starts, or -1. Goes from chunk to chunk and never looks inside one. */
function introChunkAt(bytes: Uint8Array): number {
  if (!isWebp(bytes)) return -1;
  const data = view(bytes);
  let at = 12;
  while (at + 8 <= bytes.length) {
    if (saysAt(bytes, at, "INTR")) return at;
    const size = data.getUint32(at + 4, true);
    at += 8 + size + (size % 2);
  }
  return -1;
}

/**
 * Whether this is an introduction rather than a plain picture. Also true for a broken one, so an
 * upload box for card art can refuse it whatever state it is in.
 */
export function hasIntroChunk(bytes: Uint8Array): boolean {
  return introChunkAt(bytes) >= 0;
}

/**
 * The payload of a file whose sizes all agree with each other, to the byte. Other chunks may follow
 * the film: what stores or passes on a picture may add its own, such as where it came from.
 */
function payloadOf(bytes: Uint8Array): Uint8Array | null {
  const at = introChunkAt(bytes);
  if (at < 0 || !saysAt(bytes, 12, "VP8X")) return null;
  const data = view(bytes);
  if (data.getUint32(4, true) + 8 !== bytes.length) return null;
  let end = at;
  while (end + 8 <= bytes.length) {
    const size = data.getUint32(end + 4, true);
    end += 8 + size + (size % 2);
  }
  if (end !== bytes.length) return null;
  return bytes.subarray(at + 8, at + 8 + data.getUint32(at + 4, true));
}

function pair(v: unknown, what: string): [number, number] {
  const [a, b, ...rest] = list(v, what);
  need(rest.length === 0, what);
  return [number(a, -FAR, FAR, what), number(b, -FAR, FAR, what)];
}

function colour(v: unknown, what: string): V3 {
  const [r, g, b, ...rest] = list(v, what);
  need(rest.length === 0, what);
  return [number(r, 0, 8, what), number(g, 0, 8, what), number(b, 0, 8, what)];
}

function four(v: unknown, what: string): Rect {
  const [a, b, c, d, ...rest] = list(v, what);
  need(rest.length === 0, what);
  const at = (n: unknown) => number(n, -FAR, FAR, what);
  return [at(a), at(b), at(c), at(d)];
}

function rect(v: unknown, what: string): Rect {
  const r = four(v, what);
  need(r[2] > 0 && r[3] > 0, what);
  return r;
}

/** Two corners rather than a corner and a size. */
function corners(v: unknown, what: string): Rect {
  const r = four(v, what);
  need(r[2] > r[0] && r[3] > r[1], what);
  return r;
}

function flag(v: unknown, what: string): boolean {
  need(typeof v === "boolean", what);
  return v;
}

function lamps(v: unknown): NonNullable<IntroLook["lamps"]> {
  const all = list(v, "lamps");
  need(all.length === 6, "lamps");
  const [l, t, r, b] = four(all.slice(0, 4), "lamps");
  return [l, t, r, b, ...pair(all.slice(4), "lamps")];
}

function letter(v: unknown): IntroMeta["letters"][number] {
  const all = list(v, "letters");
  need(all.length === 5, "letters");
  const [x0, y0, x1, y1] = corners(all.slice(0, 4), "letters");
  const row = all[4];
  need(row === 0 || row === 1, "letters");
  return [x0, y0, x1, y1, row];
}

function readLook(v: unknown): IntroLook {
  const o = object(v, "look");
  const tint = object(o.tint, "tint");
  need(o.edge === 0 || o.edge === 1, "edge");
  const between = (low: number, high: number, what: string) => (n: unknown) =>
    number(n, low, high, what);
  return {
    accent: colour(o.accent, "accent"),
    tint: { l: colour(tint.l, "tint"), r: colour(tint.r, "tint"), c: colour(tint.c, "tint") },
    tone: number(o.tone, -24, 24, "tone"),
    crowd: maybe(o.crowd, (p) => pair(p, "crowd")),
    aim: maybe(o.aim, (p) => pair(p, "aim")),
    zoom: maybe(o.zoom, between(0.1, 10, "zoom")),
    stays: maybe(o.stays, (b) => flag(b, "stays")),
    reach: maybe(o.reach, between(0, 10, "reach")),
    slam: maybe(o.slam, between(0, 10, "slam")),
    ink: maybe(o.ink, between(0, 1, "ink")),
    dark: maybe(o.dark, (r) => corners(r, "dark")),
    lamps: maybe(o.lamps, lamps),
    bulb: maybe(o.bulb, (c) => colour(c, "bulb")),
    face: maybe(o.face, (c) => colour(c, "face")),
    quiet: maybe(o.quiet, (b) => flag(b, "quiet")),
    edge: o.edge,
  };
}

function readMeta(v: unknown, pieces: number | null): IntroMeta {
  const o = object(v, "meta");
  const props = list(o.props, "props").map((r) => rect(r, "props"));
  need(pieces === null ? props.length <= MAX_PIECES : props.length === pieces, "props");
  const letters = list(o.letters, "letters").map(letter);
  need(letters.length <= MAX_LETTERS, "letters");
  need(
    [0, 1].every((row) => letters.some((l) => l[4] === row)),
    "letters",
  );
  const board = maybe(o.board, (b) => object(b, "board"));
  return {
    W: number(o.W, 64, 4096, "W"),
    H: number(o.H, 64, 4096, "H"),
    win: corners(o.win, "win"),
    plate: rect(o.plate, "plate"),
    player: rect(o.player, "player"),
    table: maybe(o.table, (r) => rect(r, "table")),
    props,
    whole: maybe(o.whole, (b) => flag(b, "whole")),
    fx: maybe(o.fx, (r) => rect(r, "fx")),
    board: board && { rect: rect(board.rect, "board"), color: colour(board.color, "board") },
    name: rect(o.name, "name"),
    blank: maybe(o.blank, (b) => flag(b, "blank")),
    fine: maybe(o.fine, (n) => number(n, 0.1, 10, "fine")),
    letters,
  };
}

/** Each picture's bytes. They have to lie end to end, from the header to the end of the chunk. */
function readPictures(v: unknown, body: Uint8Array, names: string[]): Record<string, Uint8Array> {
  const spans = Object.entries(object(v, "pictures")).map(([name, at]) => {
    const [offset, length] = span(at, body.length);
    return { name, offset, length };
  });
  let end = 0;
  const found = new Map<string, Uint8Array>();
  for (const { name, offset, length } of spans.sort((a, b) => a.offset - b.offset)) {
    need(offset === end, name);
    end += length;
    need(end <= body.length, name);
    const bytes = body.subarray(offset, end);
    need(name === "clip" || name === "take" || isWebp(bytes) || isPng(bytes), name);
    found.set(name, bytes);
  }
  need(end === body.length, "pictures");
  return Object.fromEntries(
    names.map((name) => {
      const bytes = found.get(name);
      need(bytes !== undefined, name);
      return [name, bytes];
    }),
  );
}

/** Where a picture starts and how long it is, in whole bytes. */
function span(v: unknown, most: number): [number, number] {
  const [offset, length, ...rest] = list(v, "pictures");
  need(rest.length === 0, "pictures");
  const whole = (n: unknown, low: number) => {
    const bytes = number(n, low, most, "pictures");
    need(Number.isInteger(bytes), "pictures");
    return bytes;
  };
  return [whole(offset, 0), whole(length, 1)];
}

function whole(v: unknown, low: number, high: number, what: string): number {
  const n = number(v, low, high, what);
  need(Number.isInteger(n), what);
  return n;
}

function readClip(v: unknown, pieces: number): IntroClip {
  const o = object(v, "clip");
  const codec = text(o.codec, "clip");
  need(/^(avc1|vp09|av01)\.[0-9A-Za-z.]+$/.test(codec), "clip");
  const counted = (n: unknown, low: number, high: number) =>
    list(n, "clip").map((x) => whole(x, low, high, "clip"));
  const sizes = counted(o.sizes, 1, MAX_INTRO_BYTES);
  const n = sizes.length;
  need(n > 0 && n <= MAX_CLIP_FRAMES, "clip");
  const shown = counted(o.shown, 0, n - 1);
  need(shown.length === n && new Set(shown).size === n, "clip");
  const keys = counted(o.keys, 0, n - 1);
  need(keys[0] === 0, "clip");
  return {
    prop: whole(o.prop, 0, pieces - 1, "clip"),
    codec,
    w: whole(o.w, 16, 2048, "clip"),
    h: whole(o.h, 16, 2048, "clip"),
    fps: number(o.fps, 1, 60, "clip"),
    from: number(o.from, 0, 12, "clip"),
    setup: whole(o.setup, 0, 4096, "clip"),
    sizes,
    shown,
    keys,
  };
}

function readTake(v: unknown): IntroTake {
  const o = object(v, "take");
  return { from: number(o.from, 0, 12, "take"), peak: number(o.peak, 0, 2, "take") };
}

function readPayload(payload: Uint8Array): IntroFile {
  need(payload.length > 4, "header");
  const size = view(payload).getUint32(0, true);
  need(size <= MAX_HEADER_BYTES && 4 + size <= payload.length, "header");
  const json: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(payload.subarray(4, 4 + size)),
  );
  const o = object(json, "header");
  need(o.v === 1, "version");
  need(isIntroOpening(o.opening), "opening");
  const meta = readMeta(o.meta, INTRO_OPENINGS[o.opening]);
  const clip = maybe(o.clip, (c) => readClip(c, meta.props.length));
  const take = maybe(o.take, readTake);
  const names = [...introPictureNames(meta), ...(clip ? ["clip"] : []), ...(take ? ["take"] : [])];
  const pictures = readPictures(o.pictures, payload.subarray(4 + size), names);
  if (clip) {
    const coded = clip.sizes.reduce((sum, n) => sum + n, clip.setup);
    need(pictures.clip?.length === coded, "clip");
  }
  return {
    opening: o.opening,
    first: text(o.first, "first"),
    last: text(o.last, "last"),
    look: readLook(o.look),
    meta,
    pictures,
    reel: o.opening === "reel" ? readReel(o.reel, meta.props.length) : undefined,
    show: maybe(o.show, (s) => readShow(s, meta.letters.length)),
    clip,
    take,
  };
}

/** What a decoder is asked about before it is given anything. */
export type ClipKind = Pick<IntroClip, "codec" | "w" | "h">;

/**
 * What the front of a file says about the coded video in it, while the rest is still on its way:
 * undefined until enough of it is here, and null when there is none, or none that can be read.
 */
export function clipAhead(bytes: Uint8Array): ClipKind | null | undefined {
  const at = introChunkAt(bytes);
  const payload = at < 0 ? null : bytes.subarray(at + 8);
  if (!payload || payload.length < 4) return undefined;
  const size = view(payload).getUint32(0, true);
  if (size > MAX_HEADER_BYTES) return null;
  if (payload.length < 4 + size) return undefined;
  try {
    const json: unknown = JSON.parse(new TextDecoder().decode(payload.subarray(4, 4 + size)));
    const { codec, w, h } = object(object(json, "header").clip, "clip");
    return {
      codec: text(codec, "clip"),
      w: whole(w, 16, 2048, "clip"),
      h: whole(h, 16, 2048, "clip"),
    };
  } catch {
    return null;
  }
}

/** The film in a file, or null if anything at all about it is out of place. Never throws. */
export function readIntroFile(bytes: Uint8Array): IntroFile | null {
  try {
    const payload = payloadOf(bytes);
    return payload && readPayload(payload);
  } catch {
    return null;
  }
}
