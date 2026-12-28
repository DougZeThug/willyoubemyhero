// Makes introduction files for tests. Nothing in the app imports this.
import { introPictureNames, type IntroClip, type IntroFile } from "./intro-file";
import type { Reel } from "./reel-script";
import type { Show } from "./show-script";

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** One pixel each, whole and decodable. */
export const TINY_WEBP = fromBase64("UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAdQt+KVrP+BiOh/AAA=");
export const TINY_PNG = fromBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
);

function join(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

function uint32(n: number) {
  const four = new Uint8Array(4);
  new DataView(four.buffer).setUint32(0, n, true);
  return four;
}

const ascii = (text: string) => new TextEncoder().encode(text);

function chunk(id: string, body: Uint8Array) {
  return join([ascii(id), uint32(body.length), body, new Uint8Array(body.length % 2)]);
}

/** A 1×1 WebP picture, with this payload in an `INTR` chunk at its end. */
export function wrapIntroPayload(payload: Uint8Array): Uint8Array<ArrayBuffer> {
  const body = join([
    ascii("WEBP"),
    chunk("VP8X", new Uint8Array(10)),
    TINY_WEBP.subarray(12),
    chunk("INTR", payload),
  ]);
  return join([ascii("RIFF"), uint32(body.length), body]);
}

/** Any header at all in front of any bytes at all, for files that are meant to be refused. */
export function packIntro(header: unknown, pictures: Uint8Array): Uint8Array<ArrayBuffer> {
  const json = ascii(JSON.stringify(header));
  return wrapIntroPayload(join([uint32(json.length), json, pictures]));
}

const LOOK: IntroFile["look"] = {
  accent: [0.1, 0.4, 0.5],
  tint: { l: [1, 1, 1], r: [1, 1, 1], c: [1, 1, 1] },
  tone: 0,
  crowd: [180, 260],
  edge: 1,
};

const META: IntroFile["meta"] = {
  W: 560,
  H: 800,
  win: [213, 30, 535, 620],
  plate: [72, 22, 604, 604],
  player: [223, 86, 315, 480],
  props: [],
  name: [28, 650, 506, 86],
  letters: [
    [60, 660, 100, 730, 0],
    [104, 660, 150, 730, 0],
    [220, 655, 300, 730, 1],
    [304, 655, 380, 730, 1],
    [384, 655, 470, 730, 1],
  ],
};

/** An opening of every kind of part there is, for a card with one loose piece. */
export const TINY_REEL: Reel = {
  beats: [0.2, 1],
  plip: 2.2,
  thuds: [[1, 0.8]],
  blur: [0, 1, 0.5, 0],
  camera: { fx: 360, fy: [0, 400, 2.75, 420], zoom: 1.4, ex: 360, ey: 430, ez: 1500 },
  pool: { x: 360, y: 500, r: 120, shape: 1.9, k: [0, 0, 0.2, 1] },
  warm: [1.1, 1, 0.8],
  spots: [{ x: 300, y: 200, r: 80, shape: 1, k: [0, 0, 1, 1], color: [0.4, 0.6, 1.2], edge: 1 }],
  player: { x: 0, y: 0, z: -40 },
  enter: [0, 20, -300],
  digits: {
    quad: [
      [300, 100],
      [380, 100],
      [300, 130],
    ],
    shows: [
      [0, "00:00"],
      [1, "00:01"],
    ],
  },
  things: [
    {
      prop: 0,
      show: [0.2, 12],
      x: [0.2, 100, 1, 300],
      y: [0.2, 600, 1, 420],
      z: 60,
      scale: [0.2, 1.5, 1, 1],
      turn: 0.2,
      alpha: [0.2, 0, 0.3, 1],
      light: 0.3,
      held: true,
      printed: true,
      shadow: { x: 300, y: 500, z: -20, size: 40, k: 0.5 },
      wipe: { way: [1, 0], k: [0.2, 0, 1, 1], soft: 0.1 },
      bend: [
        {
          at: [270, 440],
          reach: [20, 10, 24, 12],
          core: 0.2,
          x: [0.2, 0, 1, 6],
          y: -2,
          sway: { by: [3, 1], k: [0.2, 0, 1, 0.5], phase: [0, 0, 9, 18], way: [0.1, 0] },
        },
        { at: [250, 430], reach: [8, 8, 8, 8], core: 0, x: 0, y: [1, 0, 2, 4] },
      ],
    },
    { prop: "pong", show: [0.5, 1.5], x: [0.5, 100, 1.5, 300], y: 300, z: 10, r: 12, behind: true },
  ],
  sprays: [
    {
      at: 1,
      over: 0.5,
      n: 6,
      seed: 3,
      x: [1, 300, 1.5, 340],
      y: 420,
      z: 20,
      area: [10, 4],
      aim: 0,
      fan: 0.8,
      power: 200,
      even: 0.4,
      g: 600,
      drag: 1.6,
      life: 0.8,
      size: [4, 1],
      colors: [
        [1, 0.8, 0.3],
        [1, 1, 1],
      ],
      alpha: 1,
      fade: [0.1, 0.5],
      kind: 1,
      stretch: -1,
      spin: 0,
    },
  ],
  sounds: [
    { make: "tone", at: 0.2, dur: 0.3, peak: 0.5, f0: 200, f1: 90, type: "triangle", heavy: true },
    { make: "hiss", at: 1, dur: 0.1, peak: 0.4, f0: 1800, f1: 600, q: 0.8, wet: 0.4, pan: -0.5 },
  ],
};

const piece = (over: Partial<Show["pieces"][number]> = {}): Show["pieces"][number] => ({
  x: 0,
  y: 0,
  z: [6.1, 400, 6.5, 0],
  turn: 0,
  sx: 1,
  sy: 1,
  alpha: [6.1, 0, 6.2, 1],
  glow: 0,
  pivot: [0, 0],
  ...over,
});

/** A second half of every kind of part there is, for the five letters of the same card. */
export const TINY_SHOW: Show = {
  from: 2.7,
  spots: [{ x: 360, y: 300, r: 90, shape: 1, k: [3, 0, 4, 0.6], color: [1, 0.4, 0.3], edge: 1 }],
  // sheets of paper, falling behind them
  sprays: TINY_REEL.sprays.map((s) => ({
    ...s,
    at: 5,
    over: 1,
    kind: 6,
    stretch: 0.8,
    spin: 5,
    behind: true,
  })),
  sounds: [{ make: "tone", at: 5, dur: 0.4, peak: 0.2, f0: 440, f1: 440, type: "sine" }],
  beats: { names: [4.4, 4.9], close: [6, 6.8], stamp: 7.6, sweep: [7.7, 8.4], end: 9 },
  closing: [6, 0, 6.8, 1],
  real: [6.4, 0, 7, 1],
  camera: {
    fx: 360,
    fy: 420,
    zoom: [2.7, 1.2, 4.4, 1],
    ex: 360,
    ey: 430,
    ez: 1500,
    roll: 0,
    shake: 0,
  },
  warp: { x: [6, 1, 6.4, 0, 6.8, 1], y: 1 },
  lamps: { l: [2.7, 0, 3, 1], r: 0.4, c: 0, tiltL: 0, tiltR: 0 },
  ambient: { k: [2.7, 0, 5, 0.12], color: [1, 0.9, 0.7] },
  key: {
    climb: [3, 0, 4, 1],
    k: 1,
    color: [1.1, 1, 0.9],
    from: [-0.4, -0.4, 0.8],
    way: [0, -1, 1],
    round: [0.5, 0.2, 1.4],
  },
  figure: {
    x: [2.7, -300, 4, 0],
    y: 0,
    z: 40,
    turn: [2.7, 0.3, 4, 0],
    sx: [4, 1, 4.1, 1.1, 4.3, 1],
    sy: 1,
    alpha: 1,
    shade: [2.7, 0, 3.4, 1],
    pivot: [360, 600],
    printed: [3, 0, 5, 0.7],
  },
  air: {
    smoke: 0.6,
    strings: 1,
    board: 1,
    blur: [2.7, 0.6, 4.4, 0.2],
    grain: 0.07,
    vig: 0.6,
    flash: [4.4, 0.8, 4.6, 0],
    flashColor: [1, 1, 0.9],
  },
  grade: { k: [2.7, 1, 5, 0], color: [1, 0.8, 0.5] },
  lines: [2.7, 0.5, 5, 0],
  iris: {
    l: [2.7, 300, 4, -340],
    t: [2.7, 140, 4, -500],
    r: [2.7, 420, 4, 1060],
    b: [2.7, 260, 4, 900],
    soft: [2.7, 6, 4, 116],
    round: 60,
  },
  low: { from: 560, to: 660, k: [6.2, 1, 6.7, 0] },
  letters: {
    kinds: [3, 1],
    colors: [
      [1.2, 1, 0.5],
      [0.3, 0.8, 1.5],
    ],
    deep: 1,
    halo: 0.3,
    behind: 4.2,
    lines: [
      { x: 0, y: 0.7, s: 1, roll: -0.04 },
      { x: 0.02, s: 0.9, roll: 0 },
    ],
    each: Array.from({ length: 5 }, (_, i) => ({
      x: 0,
      y: [4 + i / 10, -3, 4.2 + i / 10, 0],
      s: 1,
      roll: 0,
      a: [4 + i / 10, 0, 4.1 + i / 10, 1],
      heat: 0,
      go: [7, 0, 7.6, 1],
      thin: [4 + i / 10, 0.9, 4.2 + i / 10, 0],
    })),
  },
  pieces: [piece(), piece({ z: 0, x: [6.1, -400, 6.5, 0] }), piece(), piece(), piece(), piece()],
  bursts: [
    {
      at: 4.4,
      who: 0,
      n: 12,
      seed: 3,
      power: 1.5,
      g: 700,
      up: 0.5,
      drag: 3,
      life: 0.8,
      size: 2,
      colors: [[1, 0.8, 0.3]],
      kind: 0,
      streak: true,
    },
  ],
  photos: [3, 6],
  crowd: [2.7, 0, 4.4, 1, 9, 0.2],
  chords: [
    {
      at: 4.4,
      notes: [220, 330],
      dur: 0.6,
      peak: 0.2,
      bright: 2200,
      attack: 0.02,
      type: "sawtooth",
    },
  ],
};

/** Two coded pictures on the first loose piece, and what the decoder needs before them. */
export const TINY_CLIP: IntroClip = {
  prop: 0,
  codec: "avc1.640028",
  w: 720,
  h: 1440,
  fps: 24,
  from: 0.5,
  setup: 2,
  sizes: [3, 1],
  shown: [0, 1],
  keys: [0],
};

/** The header and the picture bytes of a valid film, before they are put together. */
export function introParts(over: Partial<IntroFile> = {}) {
  const meta = over.meta ?? META;
  const pictures: Record<string, Uint8Array> = {
    ...Object.fromEntries(
      introPictureNames(meta).map((n) => [n, n === "frame-id" ? TINY_PNG : TINY_WEBP]),
    ),
    ...over.pictures,
  };
  let at = 0;
  const spans: Record<string, [number, number]> = {};
  for (const [name, bytes] of Object.entries(pictures)) {
    spans[name] = [at, bytes.length];
    at += bytes.length;
  }
  const header = {
    v: 1,
    opening: over.opening ?? "headlights",
    first: over.first ?? "First",
    last: over.last ?? "Last",
    look: over.look ?? LOOK,
    meta,
    pictures: spans,
    reel: over.reel,
    show: over.show,
    clip: over.clip,
    take: over.take,
  };
  return { header, body: join(Object.values(pictures)) };
}

/**
 * A whole introduction file with 1×1 pictures. Give it `meta` or `opening` and the pictures they
 * need are put in; give it `pictures` and those replace the ones with the same names.
 */
export function buildIntroFile(over: Partial<IntroFile> = {}): Uint8Array<ArrayBuffer> {
  const { header, body } = introParts(over);
  return packIntro(header, body);
}
