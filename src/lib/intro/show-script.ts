// The second half of a film, written down: how the light finds them, how they come in, how their
// name lands and how the card closes. A film without one has all of that the way `timeline.ts`
// tells it. Everything ends on the printed card whatever is written here: the reader refuses a
// track that would not.
import { list, maybe, need, number, object, yes } from "./checks";
import { readSounds, readSpots, readSprays } from "./reel-script";
import type { ReelSound, ReelSpot, ReelSpray } from "./reel-script";
import { AT_REST } from "./timeline";
import { LAST, at, colour, moving, some, three, trackAt, two, type Track, type V3 } from "./tracks";

/** When things happen that more than one part of the film listens for. */
export type Beats = {
  /** The first name stands, the last name stands. */
  names: readonly [number, number];
  /** The card starts to close round them, and is closed. */
  close: readonly [number, number];
  /** The name is on the card. */
  stamp: number;
  sweep: readonly [number, number];
  end: number;
};

type Moving<K extends string> = Record<K, Track>;

/** One letter against where it stands in its line: `x` and `y` in heights of that line. */
export type ShowLetter = Moving<"x" | "y" | "s" | "roll" | "a" | "heat" | "go"> & {
  /** Seen from the side: above 0 it is narrower, below 0 it is lower. 1 is a line. */
  thin?: Track;
};
/** Where a line stands: its middle in shares of the screen, how large, and how far tilted. */
export type ShowLine = { x: number; y?: number; s: number; roll: number };
/** One part of the card's own frame, against where it belongs. */
export type ShowPiece = Moving<"x" | "y" | "z" | "turn" | "sx" | "sy" | "alpha" | "glow"> & {
  pivot: [number, number];
};
export type ShowBurst = {
  at: number;
  /** Off the first name, off the last one, or off the plate. */
  who: 0 | 1 | 2;
  n: number;
  seed: number;
  /** In widths of the screen a second. */
  power: number;
  g: number;
  /** 1 sprays upwards, 0 to every side. */
  up: number;
  drag: number;
  life: number;
  size: number;
  colors: V3[];
  kind: number;
  /** Drawn as long as it is fast. */
  streak: boolean;
};
export type ShowChord = {
  at: number;
  notes: number[];
  dur: number;
  peak: number;
  bright: number;
  attack: number;
  type: OscillatorType;
};

/** What the big letters are made of, by its number in the shader. */
export const LETTER_KINDS = 9;
const PIECES = 6;
const WAVES = ["sine", "square", "sawtooth", "triangle"] as const;

export type Show = {
  /** When it takes over from the opening. */
  from: number;
  /**
   * One take: the opening's last moment and this one's first are the same shot in the same light, so
   * the change needs no dark to hide in. The file answers for that; nothing here can check it.
   */
  join?: boolean;
  beats: Beats;
  /** 0 is the shot, 1 the card in its place on the screen. */
  closing: Track;
  /** 0 is lit by the film, 1 is the picture as printed. */
  real: Track;
  camera: Moving<"fx" | "fy" | "zoom" | "ex" | "ey" | "ez" | "roll" | "shake">;
  /** All of the picture made narrower or lower, to turn it over. */
  warp?: Moving<"x" | "y">;
  lamps: Moving<"l" | "r" | "c" | "tiltL" | "tiltR">;
  ambient: { k: Track; color: V3 };
  key: Moving<"climb" | "k"> & {
    color: V3;
    /** Where it shines from. */
    from: V3;
    /** Which way it climbs over them, as shares of their picture: right, down, and from where. */
    way: V3;
    /** Or outwards from one place: x, y, and how many times their picture is as high as wide. */
    round?: V3;
  };
  figure: Moving<"x" | "y" | "z" | "turn" | "sx" | "sy" | "alpha" | "shade"> & {
    pivot: [number, number];
    /** How far they stand in the colours of their print while the place round them does not yet. */
    printed?: Track;
  };
  air: Moving<"smoke" | "strings" | "board" | "blur" | "grain" | "vig" | "flash"> & {
    flashColor: V3;
  };
  /** The world in one colour, as far as `k`. */
  grade?: { k: Track; color: V3 };
  /** Lines of an old screen. */
  lines?: Track;
  /** What the dark leaves free, in the card's own pixels. */
  iris?: Moving<"l" | "t" | "r" | "b" | "soft" | "round">;
  /**
   * Below them it is dark: for somebody whose card hides their legs, which were never drawn. From
   * this height of the card on, all of it from that one on, and how much. It goes where they go.
   */
  low?: { from: number; to: number; k: Track };
  letters: {
    /** What the first line and the last are made of, and in which colour. */
    kinds: [number, number];
    colors: [V3, V3];
    /** How far their sides reach back. */
    deep: number;
    /** A light round them. */
    halo: number;
    /** They stand behind the figure until then. */
    behind?: number;
    lines: [ShowLine, ShowLine];
    each: ShowLetter[];
  };
  pieces: ShowPiece[];
  bursts: ShowBurst[];
  /** From when to when somebody out there takes pictures. */
  photos?: [number, number];
  /** How loud the people are. */
  crowd: Track;
  chords: ShowChord[];
  /** Behind an opening that is not written down in the file, which would hold these itself. */
  spots?: ReelSpot[];
  sprays?: ReelSpray[];
  sounds?: ReelSound[];
};

const all = <K extends string>(v: unknown, keys: readonly K[], what: string): Moving<K> => {
  const o = object(v, what);
  const read = moving(what);
  return Object.fromEntries(keys.map((key) => [key, read(o[key])])) as Moving<K>;
};
const first = (track: Track) => (typeof track === "number" ? track : (track[1] ?? NaN));
/**
 * Asks what a track says in the last picture, not what it says last: one that only gets there after
 * the film is over leaves a part of the card where it was.
 */
const endsBy = (rest: number) => (track: Track, on: number, what: string) =>
  need(Math.abs(trackAt(track, rest) - on) < 0.004, what);
type Ends = ReturnType<typeof endsBy>;

function beats(v: unknown): Beats {
  const o = object(v, "beats");
  const made: Beats = {
    names: two(o.names, "beats", 0, LAST),
    close: two(o.close, "beats", 0, LAST),
    stamp: at(o.stamp, "beats"),
    sweep: two(o.sweep, "beats", 0, LAST),
    end: number(o.end, 3, 10.5, "beats"),
  };
  need(made.close[0] < made.close[1] && made.close[1] <= made.end, "beats");
  need(made.stamp <= made.end && made.sweep[0] < made.sweep[1], "beats");
  // Past the last picture it would stop halfway across the card.
  need(made.sweep[1] <= made.end + AT_REST + 1e-6, "beats");
  return made;
}

function line(v: unknown): ShowLine {
  const o = object(v, "lines");
  return {
    x: number(o.x, -1, 1, "lines"),
    y: maybe(o.y, (n) => number(n, 0, 1, "lines")),
    s: number(o.s, 0.2, 3, "lines"),
    roll: number(o.roll, -1.6, 1.6, "lines"),
  };
}

function letter(v: unknown, ends: Ends): ShowLetter {
  const o = object(v, "letters");
  const made = {
    ...all(o, ["x", "y", "s", "roll", "a", "heat", "go"], "letters"),
    thin: maybe(o.thin, moving("letters")),
  };
  ends(made.go, 1, "letters");
  ends(made.roll, 0, "letters");
  ends(made.s, 1, "letters");
  if (made.thin !== undefined) ends(made.thin, 0, "letters");
  return made;
}

function piece(v: unknown, ends: Ends): ShowPiece {
  const o = object(v, "pieces");
  const made = all(o, ["x", "y", "z", "turn", "sx", "sy", "alpha", "glow"], "pieces");
  for (const off of ["x", "y", "z", "turn", "glow"] as const) ends(made[off], 0, "pieces");
  for (const whole of ["sx", "sy", "alpha"] as const) ends(made[whole], 1, "pieces");
  return { ...made, pivot: two(o.pivot, "pieces") };
}

function burst(v: unknown): ShowBurst {
  const o = object(v, "bursts");
  const between = (low: number, high: number, n: unknown) => number(n, low, high, "bursts");
  need(o.who === 0 || o.who === 1 || o.who === 2, "bursts");
  need(typeof o.streak === "boolean", "bursts");
  const n = between(1, 160, o.n);
  need(Number.isInteger(n), "bursts");
  const colors = some(o.colors, 12, "bursts").map((c) => colour(c, "bursts"));
  need(colors.length > 0, "bursts");
  return {
    at: at(o.at, "bursts"),
    who: o.who,
    n,
    seed: between(0, 1e5, o.seed),
    power: between(0, 6, o.power),
    g: between(-3000, 3000, o.g),
    up: between(0, 1, o.up),
    drag: between(0.01, 40, o.drag),
    life: between(0.05, 6, o.life),
    size: between(0.2, 60, o.size),
    colors,
    kind: between(0, 6, o.kind),
    streak: o.streak,
  };
}

function chord(v: unknown): ShowChord {
  const o = object(v, "chords");
  const between = (low: number, high: number, n: unknown) => number(n, low, high, "chords");
  const type = WAVES.find((wave) => wave === o.type);
  need(type !== undefined, "chords");
  const notes = some(o.notes, 8, "chords").map((n) => between(20, 6000, n));
  need(notes.length > 0, "chords");
  return {
    at: between(0, LAST - 1, o.at),
    notes,
    dur: between(0.02, 6, o.dur),
    peak: between(0, 2, o.peak),
    bright: between(80, 14000, o.bright),
    attack: between(0.002, 4, o.attack),
    type,
  };
}

function readLetters(v: unknown, count: number, ends: Ends): Show["letters"] {
  const o = object(v, "letters");
  const kinds = two(o.kinds, "letters", 0, LETTER_KINDS - 1);
  need(kinds.every(Number.isInteger), "letters");
  const [color, lastColor] = list(o.colors, "letters").map((c) => colour(c, "letters"));
  need(color !== undefined && lastColor !== undefined, "letters");
  const each = list(o.each, "letters").map((l) => letter(l, ends));
  need(each.length === count, "letters");
  const lines = list(o.lines, "lines").map(line);
  const [one, other] = lines;
  need(lines.length === 2 && one !== undefined && other !== undefined, "lines");
  return {
    kinds,
    colors: [color, lastColor],
    deep: number(o.deep, 0, 2, "letters"),
    halo: number(o.halo, 0, 2, "letters"),
    behind: maybe(o.behind, (n) => at(n, "letters")),
    lines: [one, other],
    each,
  };
}

function figure(v: unknown): Show["figure"] {
  const o = object(v, "figure");
  const keys = ["x", "y", "z", "turn", "sx", "sy", "alpha", "shade"] as const;
  return {
    ...all(o, keys, "figure"),
    pivot: two(o.pivot, "figure"),
    printed: maybe(o.printed, moving("figure")),
  };
}

function key(v: unknown): Show["key"] {
  const o = object(v, "key");
  return {
    ...all(o, ["climb", "k"], "key"),
    color: colour(o.color, "key"),
    from: three(o.from, "key", -4, 4),
    way: three(o.way, "key", -4, 4),
    round: maybe(o.round, (n) => three(n, "key", -4, 4)),
  };
}

function low(v: unknown): NonNullable<Show["low"]> {
  const o = object(v, "low");
  const from = number(o.from, 0, 4096, "low");
  return { from, to: number(o.to, from + 1, 4096, "low"), k: moving("low")(o.k) };
}

/** `letters`: how many the card has. */
export function readShow(v: unknown, letters: number): Show {
  const o = object(v, "show");
  const air = object(o.air, "air");
  const ambient = object(o.ambient, "ambient");
  const times = beats(o.beats);
  const ends = endsBy(times.end + AT_REST);
  const pieces = list(o.pieces, "pieces").map((p) => piece(p, ends));
  need(pieces.length === PIECES, "pieces");
  const made: Show = {
    from: number(o.from, 0.5, 2.7, "from"),
    join: maybe(o.join, (b) => yes(b, "join")),
    beats: times,
    closing: moving("closing")(o.closing),
    real: moving("real")(o.real),
    camera: all(o.camera, ["fx", "fy", "zoom", "ex", "ey", "ez", "roll", "shake"], "camera"),
    warp: maybe(o.warp, (w) => all(w, ["x", "y"], "warp")),
    lamps: all(o.lamps, ["l", "r", "c", "tiltL", "tiltR"], "lamps"),
    ambient: { k: moving("ambient")(ambient.k), color: colour(ambient.color, "ambient") },
    key: key(o.key),
    figure: figure(o.figure),
    air: {
      ...all(air, ["smoke", "strings", "board", "blur", "grain", "vig", "flash"], "air"),
      flashColor: colour(air.flashColor, "air"),
    },
    grade: maybe(o.grade, (g) => {
      const it = object(g, "grade");
      return { k: moving("grade")(it.k), color: colour(it.color, "grade") };
    }),
    lines: maybe(o.lines, moving("lines")),
    iris: maybe(o.iris, (i) => all(i, ["l", "t", "r", "b", "soft", "round"], "iris")),
    low: maybe(o.low, low),
    letters: readLetters(o.letters, letters, ends),
    pieces,
    bursts: some(o.bursts, 12, "bursts").map(burst),
    photos: maybe(o.photos, (p) => two(p, "photos", 0, LAST)),
    crowd: moving("crowd")(o.crowd),
    chords: some(o.chords, 60, "chords").map(chord),
    spots: maybe(o.spots, readSpots),
    sprays: maybe(o.sprays, readSprays),
    sounds: maybe(o.sounds, readSounds),
  };
  need(first(made.closing) === 0, "closing");
  ends(made.closing, 1, "closing");
  ends(made.real, 1, "real");
  ends(made.camera.roll, 0, "camera");
  ends(made.air.flash, 0, "air");
  if (made.low) ends(made.low.k, 0, "low");
  if (made.warp) {
    ends(made.warp.x, 1, "warp");
    ends(made.warp.y, 1, "warp");
  }
  return made;
}
