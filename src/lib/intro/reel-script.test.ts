// An opening that is written down in a film's file is played by every phone that opens it, so one
// part out of place has to read as "no film": never as an error, and never as a picture that hangs.
import { describe, expect, it } from "vitest";
import { TINY_REEL, buildIntroFile, introParts } from "./build-intro-file";
import { readIntroFile, type IntroFile } from "./intro-file";
import { readReel, type Reel } from "./reel-script";

const { header } = introParts();
const meta: IntroFile["meta"] = { ...header.meta, props: [[1, 1, 9, 9]] };
const film = (reel: unknown, over: Partial<IntroFile> = {}) =>
  readIntroFile(buildIntroFile({ opening: "reel", meta, reel: reel as Reel, ...over }));
const [piece, ball] = TINY_REEL.things;
const [bend] = piece?.bend ?? [];
const [spray] = TINY_REEL.sprays;
const [tone, hiss] = TINY_REEL.sounds;
const [spot] = TINY_REEL.spots;

describe("a film that brings its opening along", () => {
  it("gives the opening back as it was written", () => {
    expect(film(TINY_REEL)?.reel).toEqual(TINY_REEL);
  });

  it("may have as many pieces as it likes, up to a point", () => {
    const pieces = (n: number) => ({
      ...meta,
      props: Array.from({ length: n }, (): [number, number, number, number] => [1, 1, 9, 9]),
    });
    expect(film(TINY_REEL, { meta: pieces(48) })?.meta.props).toHaveLength(48);
    expect(film(TINY_REEL, { meta: pieces(49) })).toBeNull();
  });

  it("is no film without it", () => {
    expect(film(undefined)).toBeNull();
    expect(film(null)).toBeNull();
    expect(film([])).toBeNull();
  });

  it("does not hand one over that belongs to another kind of film", () => {
    const other = readIntroFile(buildIntroFile({ opening: "headlights", reel: TINY_REEL }));
    expect(other?.opening).toBe("headlights");
    expect(other?.reel).toBeUndefined();
  });

  it("asks for a picture of the card without its name, if it says there is one", () => {
    expect(film(TINY_REEL, { meta: { ...meta, blank: true } })?.pictures.blank).toBeDefined();
  });
});

describe("a part out of place", () => {
  const cases: [string, object][] = [
    ["no beats", { beats: [] }],
    ["a beat that is text", { beats: ["1"] }],
    ["a last beat after the floodlights", { plip: 5 }],
    ["a thud with no strength", { thuds: [[1]] }],
    ["no camera", { camera: undefined }],
    ["a camera that does not say how near", { camera: { ...TINY_REEL.camera, zoom: undefined } }],
    ["a track that goes back in time", { blur: [1, 0, 0.5, 1] }],
    ["a track with a time and no value", { blur: [0, 1, 0.5] }],
    ["an empty track", { blur: [] }],
    ["a track miles away", { blur: [0, 1e9] }],
    ["a track longer than any film's", { blur: Array.from({ length: 3002 }, () => 1) }],
    ["a light of two colours", { spots: [{ ...spot, color: [1, 1] }] }],
    ["a light with no edge", { spots: [{ ...spot, edge: 0 }] }],
    ["more lights than anybody wrote", { spots: Array.from({ length: 11 }, () => spot) }],
    ["a player who is nowhere", { player: { x: 0, y: 0 } }],
    ["a clock with letters on it", { digits: { ...TINY_REEL.digits, shows: [[0, "NOW"]] } }],
    ["a clock that shows nothing", { digits: { ...TINY_REEL.digits, shows: [] } }],
    [
      "a clock on two corners",
      {
        digits: {
          ...TINY_REEL.digits,
          quad: [
            [1, 1],
            [2, 2],
          ],
        },
      },
    ],
    ["a piece the file does not have", { things: [{ ...piece, prop: 1 }] }],
    ["half a piece", { things: [{ ...piece, prop: 0.5 }] }],
    ["a ball nobody has drawn", { things: [{ ...ball, prop: "golf" }] }],
    ["a piece with no place", { things: [{ ...piece, x: undefined }] }],
    ["a hole with no size", { things: [{ ...piece, hole: { from: 1, at: [1, 1, 9] } }] }],
    ["a wipe with no edge", { things: [{ ...piece, wipe: { way: [1, 0], k: 1, soft: 0 } }] }],
    [
      "a soft place with no size",
      { things: [{ ...piece, bend: [{ ...bend, reach: [9, 9, 9, 0] }] }] },
    ],
    ["a soft place with no edge", { things: [{ ...piece, bend: [{ ...bend, core: 1 }] }] }],
    [
      "a soft place that goes nowhere",
      { things: [{ ...piece, bend: [{ ...bend, y: undefined }] }] },
    ],
    [
      "a wave with no beginning",
      { things: [{ ...piece, bend: [{ ...bend, sway: { ...bend?.sway, phase: undefined } }] }] },
    ],
    [
      "more soft places than a picture has room for",
      { things: [{ ...piece, bend: Array.from({ length: 17 }, () => bend) }] },
    ],
    ["a yes that is a one", { things: [{ ...piece, held: 1 }] }],
    ["printed that is not a yes", { things: [{ ...piece, printed: "yes" }] }],
    ["too many things", { things: Array.from({ length: 61 }, () => piece) }],
    ["half a speck", { sprays: [{ ...spray, n: 2.5 }] }],
    ["a cloud of specks", { sprays: [{ ...spray, n: 5000 }] }],
    ["specks of no colour", { sprays: [{ ...spray, colors: [] }] }],
    ["specks nothing slows down", { sprays: [{ ...spray, drag: 0 }] }],
    ["too many sprays", { sprays: Array.from({ length: 61 }, () => spray) }],
    ["a sound that is neither", { sounds: [{ ...tone, make: "bell" }] }],
    ["a tone with a filter's name", { sounds: [{ ...tone, type: "lowpass" }] }],
    ["a hiss with a wave's name", { sounds: [{ ...hiss, type: "sine" }] }],
    ["a pitch of nothing", { sounds: [{ ...tone, f1: 0 }] }],
    ["a sound louder than any", { sounds: [{ ...tone, peak: 40 }] }],
    ["too many sounds", { sounds: Array.from({ length: 501 }, () => tone) }],
  ];
  it.each(cases)("%s", (_, over) => {
    expect(() => readReel({ ...TINY_REEL, ...over }, 1)).toThrow("introduction file");
    expect(film({ ...TINY_REEL, ...over })).toBeNull();
  });
});
