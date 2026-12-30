// A film file comes from an upload box and goes to every phone at the party, so whatever is wrong
// with one has to read as "no film" and never as an error.
import { describe, expect, it } from "vitest";
import {
  TINY_CLIP,
  TINY_PNG,
  TINY_WEBP,
  buildIntroFile,
  introParts,
  packIntro,
  wrapIntroPayload,
} from "./build-intro-file";
import {
  INTRO_OPENINGS,
  clipAhead,
  hasIntroChunk,
  introPictureNames,
  isIntroOpening,
  readIntroFile,
  type IntroFile,
} from "./intro-file";

type Header = Record<string, unknown>;

const { header, body } = introParts();
const look = header.look;
const meta = header.meta;

/** A copy with a few bytes put somewhere else. */
function patched(bytes: Uint8Array, at: number, ...put: number[]) {
  const copy = bytes.slice();
  copy.set(put, at);
  return copy;
}
const uint32At = (bytes: Uint8Array, at: number) =>
  new DataView(bytes.buffer, bytes.byteOffset).getUint32(at, true);
function withUint32(bytes: Uint8Array, at: number, value: number) {
  const copy = bytes.slice();
  new DataView(copy.buffer).setUint32(at, value, true);
  return copy;
}
/** Where the film's chunk starts. */
function chunkAt(bytes: Uint8Array) {
  const text = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
  return text.indexOf("INTR");
}

describe("a whole film", () => {
  it("gives back what was put in", () => {
    const film = readIntroFile(buildIntroFile({ opening: "can", first: "Al", last: "Ó Briain" }));
    expect(film).toMatchObject({ opening: "can", first: "Al", last: "Ó Briain", look, meta });
    expect(Object.keys(film?.pictures ?? {})).toEqual(introPictureNames(meta));
    expect(film?.pictures["frame-id"]).toEqual(TINY_PNG);
    expect(film?.pictures.plate).toEqual(TINY_WEBP);
  });

  it("asks for the pictures its own card needs", () => {
    const table = [170, 400, 400, 240] as IntroFile["meta"]["table"];
    const props = [
      [10, 20, 30, 40],
      [50, 60, 70, 80],
    ] as IntroFile["meta"]["props"];
    const bytes = buildIntroFile({ opening: "rain", meta: { ...meta, table, props } });
    expect(Object.keys(readIntroFile(bytes)?.pictures ?? {})).toEqual(
      expect.arrayContaining(["table", "prop0", "prop1"]),
    );
  });

  it("reads one whose chunk is an odd number of bytes, and one of an even number", () => {
    const sizes = ["A", "Al"].map((first) => {
      const bytes = buildIntroFile({ first });
      expect(readIntroFile(bytes)?.first).toBe(first);
      return uint32At(bytes, chunkAt(bytes) + 4) % 2;
    });
    expect(new Set(sizes)).toEqual(new Set([0, 1]));
  });

  it("reads one that is part of something larger in memory", () => {
    const bytes = buildIntroFile();
    const inside = new Uint8Array(bytes.length + 7);
    inside.set(bytes, 7);
    expect(readIntroFile(inside.subarray(7))?.opening).toBe("headlights");
  });

  it("is recognised without being read", () => {
    expect(hasIntroChunk(buildIntroFile())).toBe(true);
  });
});

describe("a film with drawn shots and a recording", () => {
  const props = [[10, 20, 30, 40]] as IntroFile["meta"]["props"];
  const coded = new Uint8Array([1, 2, 3, 4, 5, 6]);
  const heard = new Uint8Array([0xff, 0xfb, 0x90]);
  const film = (clip: unknown = TINY_CLIP, bytes = coded) =>
    readIntroFile(
      buildIntroFile({
        opening: "swish",
        meta: { ...meta, props },
        clip: clip as IntroFile["clip"],
        take: { from: 0.2, peak: 0.9 },
        pictures: { clip: bytes, take: heard },
      }),
    );

  it("gives both back, bytes and all", () => {
    const read = film();
    expect(read).toMatchObject({ clip: TINY_CLIP, take: { from: 0.2, peak: 0.9 } });
    expect(read?.pictures.clip).toEqual(coded);
    expect(read?.pictures.take).toEqual(heard);
  });

  it.each([
    ["sizes that do not add up to its bytes", { sizes: [3, 2] }],
    ["a piece the card does not have", { prop: 1 }],
    ["a moment shown twice", { shown: [0, 0] }],
    ["a moment past the end", { shown: [0, 2] }],
    ["a beginning that does not stand on its own", { keys: [1] }],
    ["no pictures at all", { sizes: [], shown: [], keys: [] }],
    ["a coding nobody asked for", { codec: "text/html" }],
    ["half a picture", { sizes: [2.5, 1.5] }],
  ])("reads as no film with %s", (_what, wrong) => {
    expect(film({ ...TINY_CLIP, ...wrong })).toBeNull();
  });

  it("says what its video is as soon as its header is here, and nothing before that", () => {
    const whole = buildIntroFile({
      opening: "swish",
      meta: { ...meta, props },
      clip: TINY_CLIP,
      pictures: { clip: coded },
    });
    const at = Array.from(whole.keys(), (n) => clipAhead(whole.subarray(0, n)));
    const { codec, w, h } = TINY_CLIP;
    const known = at.findIndex((says) => says !== undefined);
    expect(at.slice(known).every((says) => says?.codec === codec && says.w === w && says.h === h)).toBe(true); // prettier-ignore
    // The pictures behind it have not come by then.
    expect(whole.length - known).toBeGreaterThan(coded.length);
  });

  it("reads as no film when the bytes are there and nothing says what they are", () => {
    expect(film(null)).toBeNull();
  });
});

it("has nothing to say about video ahead of a film that needs none, or of a broken header", () => {
  expect(clipAhead(buildIntroFile())).toBeNull();
  expect(clipAhead(wrapIntroPayload(new Uint8Array([2, 0, 0, 0, 0x7b, 0x7b])))).toBeNull();
  expect(clipAhead(wrapIntroPayload(new Uint8Array([255, 255, 255, 255, 0])))).toBeNull();
  // A plain picture never gets that far.
  expect(clipAhead(TINY_WEBP)).toBeUndefined();
});

describe("telling a film from a picture", () => {
  it.each([
    ["a WebP", TINY_WEBP],
    ["a PNG", TINY_PNG],
    ["nothing", new Uint8Array(0)],
    ["a few bytes", new Uint8Array([0x52, 0x49, 0x46, 0x46])],
    ["the word in a picture that is not a chunk", join(TINY_WEBP, "xINTR")],
  ])("%s is not one", (_, bytes) => {
    expect(hasIntroChunk(bytes)).toBe(false);
    expect(readIntroFile(bytes)).toBeNull();
  });

  // Seen for real: the place the films are handed over from adds where a picture was made.
  it("reads one that was given another chunk on the way", () => {
    const whole = buildIntroFile({ last: "Stamped" });
    const stamped = join(whole, "C2PA\x05\0\0\0where\0");
    const film = readIntroFile(withUint32(stamped, 4, stamped.length - 8));
    expect(film).toEqual(readIntroFile(whole));
    expect(film?.last).toBe("Stamped");
    // Cut off inside what was added is still cut off.
    expect(readIntroFile(stamped.subarray(0, stamped.length - 3))).toBeNull();
  });

  // An upload box for card art has to refuse it whatever state it is in.
  it("knows a broken one for what it is", () => {
    const whole = buildIntroFile();
    const cut = whole.subarray(0, chunkAt(whole) + 20);
    expect(hasIntroChunk(cut)).toBe(true);
    expect(readIntroFile(cut)).toBeNull();
  });

  it("does not lose its way over a chunk that claims to be enormous", () => {
    const bytes = withUint32(buildIntroFile(), 16, 0xffffffff);
    expect(hasIntroChunk(bytes)).toBe(false);
    expect(readIntroFile(bytes)).toBeNull();
  });
});

describe("a damaged file", () => {
  it("reads as no film wherever it is cut off", () => {
    const whole = buildIntroFile();
    for (let n = 0; n < whole.length; n++)
      expect(readIntroFile(whole.subarray(0, n)), `${n} bytes`).toBeNull();
  });

  it("never throws, whichever byte is wrong", () => {
    const whole = buildIntroFile();
    for (let i = 0; i < whole.length; i++)
      for (const value of [0, 0x7f, 0xff])
        expect(() => readIntroFile(patched(whole, i, value)), `byte ${i}`).not.toThrow();
  });

  it("reads as no film when something that is not a chunk follows it", () => {
    const whole = buildIntroFile();
    const more = join(whole, "\0\0");
    expect(readIntroFile(more)).toBeNull();
    expect(readIntroFile(withUint32(more, 4, more.length - 8))).toBeNull();
  });

  it("reads as no film when a size does not agree with the rest", () => {
    const whole = buildIntroFile();
    const at = chunkAt(whole) + 4;
    const size = uint32At(whole, at);
    for (const wrong of [0, 1, 3, size - 2, size + 2, 0xffffffff])
      expect(readIntroFile(withUint32(whole, at, wrong)), `chunk of ${wrong}`).toBeNull();
    for (const wrong of [0, whole.length, whole.length - 10, 0xffffffff])
      expect(readIntroFile(withUint32(whole, 4, wrong)), `file of ${wrong}`).toBeNull();
    const json = uint32At(whole, at + 4);
    for (const wrong of [0, json - 1, json + 1, size, 0xffffffff])
      expect(readIntroFile(withUint32(whole, at + 4, wrong)), `header of ${wrong}`).toBeNull();
  });

  it("reads as no film when the header is not JSON, or not text", () => {
    const wrap = (...json: number[]) =>
      wrapIntroPayload(new Uint8Array([json.length, 0, 0, 0, ...json]));
    expect(readIntroFile(wrap(0x7b, 0x7b))).toBeNull();
    expect(readIntroFile(wrap(0x22, 0xff, 0x22))).toBeNull();
    expect(readIntroFile(wrapIntroPayload(new Uint8Array(0)))).toBeNull();
  });

  it("reads as no film when the header is larger than any film's", () => {
    expect(readIntroFile(packIntro({ ...header, more: "x".repeat(200_000) }, body))).toBeNull();
  });
});

describe("a header with something out of place", () => {
  const letters = meta.letters;
  const cases: [string, Header][] = [
    ["another version", { v: 2 }],
    ["no version", { v: undefined }],
    ["an opening nobody has made", { opening: "fireworks" }],
    ["an opening that is every object's", { opening: "constructor" }],
    ["an empty name", { first: " " }],
    ["a name that is a number", { last: 7 }],
    ["no look", { look: null }],
    ["a list for a look", { look: [] }],
    ["a colour of two parts", { look: { ...look, accent: [1, 1] } }],
    ["a colour of four parts", { look: { ...look, accent: [1, 1, 1, 1] } }],
    ["a tint that is missing a lamp", { look: { ...look, tint: { l: [1, 1, 1], r: [1, 1, 1] } } }],
    ["a number written as text", { look: { ...look, tone: "0" } }],
    ["a number gone missing", { look: { ...look, tone: null } }],
    ["a zoom of nothing", { look: { ...look, zoom: 0 } }],
    ["an edge in between", { look: { ...look, edge: 0.5 } }],
    ["a yes that is a one", { look: { ...look, stays: 1 } }],
    ["a card of no size", { meta: { ...meta, W: 0 } }],
    ["an enormous card", { meta: { ...meta, H: 1e6 } }],
    ["a window inside out", { meta: { ...meta, win: [535, 30, 213, 620] } }],
    ["a picture of no width", { meta: { ...meta, plate: [72, 22, 0, 604] } }],
    ["a picture miles away", { meta: { ...meta, player: [1e9, 86, 315, 480] } }],
    ["a rectangle of three", { meta: { ...meta, name: [28, 650, 506] } }],
    ["a piece too many", { meta: { ...meta, props: [[1, 1, 1, 1]] } }],
    ["no pieces where the opening throws one", { opening: "rim" }],
    ["a scoreboard without a colour", { meta: { ...meta, board: { rect: [1, 1, 9, 9] } } }],
    ["no letters", { meta: { ...meta, letters: [] } }],
    ["no last name", { meta: { ...meta, letters: letters.filter((l) => l[4] === 0) } }],
    ["no first name", { meta: { ...meta, letters: letters.filter((l) => l[4] === 1) } }],
    ["a third line", { meta: { ...meta, letters: [...letters, [1, 1, 9, 9, 2]] } }],
    ["a letter without a line", { meta: { ...meta, letters: [...letters, [1, 1, 9, 9]] } }],
    [
      "more letters than the name picture can tell apart",
      { meta: { ...meta, letters: Array.from({ length: 30 }, (_, i) => [1, 1, 9, 9, i % 2]) } },
    ],
  ];
  it.each(cases)("%s reads as no film", (_, over) => {
    expect(readIntroFile(packIntro({ ...header, ...over }, body))).toBeNull();
  });

  it("does not take a number too large to be one", () => {
    const text = JSON.stringify(header).replace('"tone":0', '"tone":1e999');
    const json = new TextEncoder().encode(text);
    const payload = new Uint8Array(4 + json.length + body.length);
    new DataView(payload.buffer).setUint32(0, json.length, true);
    payload.set(json, 4);
    payload.set(body, 4 + json.length);
    expect(text).toContain("1e999");
    expect(readIntroFile(wrapIntroPayload(payload))).toBeNull();
  });
});

describe("pictures that are not where the header says", () => {
  const spans = header.pictures;
  const [, plate = 0] = spans.plate ?? [];
  const cases: [string, Record<string, unknown>][] = [
    ["one missing", Object.fromEntries(Object.entries(spans).filter(([n]) => n !== "name"))],
    ["one past the end", { ...spans, name: [body.length, 40] }],
    ["one that runs over the end", { ...spans, name: [spans.name?.[0], 4000] }],
    ["one before the beginning", { ...spans, plate: [-4, plate + 4] }],
    ["one of no length", { ...spans, more: [0, 0] }],
    ["one that starts halfway through a byte", { ...spans, plate: [0, plate - 0.5] }],
    ["two over each other", { ...spans, "plate-soft": [0, plate] }],
    ["a gap between two", { ...spans, plate: [2, plate - 2] }],
    ["one that is only a number", { ...spans, plate: 0 }],
    ["one with its place missing", { ...spans, plate: [null, plate] }],
  ];
  it.each(cases)("%s", (_, pictures) => {
    expect(readIntroFile(packIntro({ ...header, pictures }, body))).toBeNull();
  });

  it("bytes nobody asked for at the end", () => {
    expect(readIntroFile(packIntro(header, join(body, "RIFFxxxxWEBP")))).toBeNull();
  });

  it.each([
    ["a JPEG", new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1])],
    ["something else in a RIFF", new TextEncoder().encode("RIFFxxxxWAVEfmt ")],
    ["one byte", new Uint8Array([0x52])],
  ])("%s for a picture", (_, plate) => {
    expect(readIntroFile(buildIntroFile({ pictures: { plate } }))).toBeNull();
  });
});

it("knows its own openings and no others", () => {
  for (const id of Object.keys(INTRO_OPENINGS)) expect(isIntroOpening(id)).toBe(true);
  for (const id of ["", "Paper", "toString", 3, null]) expect(isIntroOpening(id)).toBe(false);
});

function join(bytes: Uint8Array, text: string) {
  return new Uint8Array([...bytes, ...new TextEncoder().encode(text)]);
}
