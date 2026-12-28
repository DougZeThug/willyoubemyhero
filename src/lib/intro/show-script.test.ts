// A second half that is written down in a film's file is played by every phone that opens it, so
// one part out of place has to read as "no film", and no film may end anywhere but on the card.
import { describe, expect, it } from "vitest";
import { TINY_REEL, TINY_SHOW, buildIntroFile, introParts } from "./build-intro-file";
import { readIntroFile, type IntroFile } from "./intro-file";
import { readShow, type Show } from "./show-script";
import { AT_REST } from "./timeline";

const film = (show: unknown, over: Partial<IntroFile> = {}) =>
  readIntroFile(buildIntroFile({ show: show as Show, ...over }));
const { letters, camera, key, figure, air, beats } = TINY_SHOW;
const [one] = letters.each;
const [part] = TINY_SHOW.pieces;
const [burst] = TINY_SHOW.bursts;
const [chord] = TINY_SHOW.chords;
const [spot] = TINY_SHOW.spots ?? [];
const [paper] = TINY_SHOW.sprays ?? [];
const [tone] = TINY_SHOW.sounds ?? [];
const lettersWith = (over: object) => ({ letters: { ...letters, ...over } });
const everyLetter = (over: object) =>
  lettersWith({ each: letters.each.map((it) => ({ ...it, ...over })) });
const everyPiece = (over: object) => ({
  pieces: Array.from({ length: 6 }, () => ({ ...part, ...over })),
});

describe("a film that brings its second half along", () => {
  it("gives it back as it was written", () => {
    expect(film(TINY_SHOW)?.show).toEqual(TINY_SHOW);
  });

  it("may have any opening before it", () => {
    const meta: IntroFile["meta"] = { ...introParts().header.meta, props: [[1, 1, 9, 9]] };
    expect(film(TINY_SHOW, { opening: "reel", reel: TINY_REEL, meta })?.show).toEqual(TINY_SHOW);
  });

  it("is a film without one too", () => {
    const plain = film(undefined);
    expect(plain).not.toBeNull();
    expect(plain?.show).toBeUndefined();
  });

  it("may leave out what most films have no use for", () => {
    const { warp, grade, lines, iris, low, photos, spots, sprays, sounds, ...rest } = TINY_SHOW;
    expect([warp, grade, lines, iris, low, photos, spots, sprays, sounds]).not.toContain(undefined);
    const { printed, ...stance } = rest.figure;
    expect(printed).toBeDefined();
    expect(film({ ...rest, figure: stance })?.show).toEqual({ ...rest, figure: stance });
  });

  it("may say that it goes on from its opening in one take", () => {
    const oneTake = { ...TINY_SHOW, join: true };
    expect(film(oneTake)?.show).toEqual(oneTake);
    // every film made before there was such a thing
    expect(film(TINY_SHOW)?.show?.join).toBeUndefined();
  });
});

describe("a part out of place", () => {
  const cases: [string, object][] = [
    ["a start after the opening is over", { from: 3 }],
    ["one take that may be two", { join: "maybe" }],
    ["no beats", { beats: undefined }],
    ["a card that is closed before it closes", { beats: { ...beats, close: [6.8, 6] } }],
    ["a name that lands after the end", { beats: { ...beats, stamp: 9.5 } }],
    ["a shine that is not off the card in time", { beats: { ...beats, sweep: [8.9, 11] } }],
    ["a film without an end in sight", { beats: { ...beats, end: 60 } }],
    ["a camera with a leg missing", { camera: { ...camera, fy: undefined } }],
    ["a track that goes back in time", { camera: { ...camera, fy: [1, 0, 0.5, 1] } }],
    ["a track miles away", { camera: { ...camera, fy: [0, 1e9] } }],
    ["a number that is none", { crowd: [0, Number.NaN] }],
    ["a light of two colours", { key: { ...key, color: [1, 1] } }],
    ["a light brighter than any", { key: { ...key, color: [90, 1, 1] } }],
    ["a figure that turns round nothing", { figure: { ...figure, pivot: undefined } }],
    ["a figure in half a print", { figure: { ...figure, printed: [3, 0, 5] } }],
    ["a dark that is there before it begins", { low: { from: 660, to: 560, k: 0 } }],
    ["a light in the air of two colours", { spots: [{ ...spot, color: [1, 1] }] }],
    ["paper that may be behind them", { sprays: [{ ...paper, behind: "maybe" }] }],
    ["paper that is none", { sprays: [{ ...paper, kind: 7 }] }],
    ["a sound out of nothing", { sounds: [{ ...tone, make: "bang" }] }],
    ["letters of a stuff that nobody has", lettersWith({ kinds: [3, 9] })],
    ["letters of half a stuff", lettersWith({ kinds: [3, 1.5] })],
    ["one colour for two lines", lettersWith({ colors: [[1, 1, 1]] })],
    ["a letter too few", lettersWith({ each: letters.each.slice(1) })],
    ["a line too many", lettersWith({ lines: [...letters.lines, ...letters.lines] })],
    ["a part of the frame too few", { pieces: TINY_SHOW.pieces.slice(1) }],
    ["a burst off nobody", { bursts: [{ ...burst, who: 3 }] }],
    ["a burst of half a spark", { bursts: [{ ...burst, n: 1.5 }] }],
    ["a burst without a colour", { bursts: [{ ...burst, colors: [] }] }],
    ["more bursts than anybody wrote", { bursts: Array.from({ length: 13 }, () => burst) }],
    ["a chord of no notes", { chords: [{ ...chord, notes: [] }] }],
    ["a chord on no instrument", { chords: [{ ...chord, type: "tuba" }] }],
    ["more chords than anybody wrote", { chords: Array.from({ length: 61 }, () => chord) }],
  ];
  it.each(cases)("%s", (_, over) => {
    expect(() => readShow({ ...TINY_SHOW, ...over }, 5)).toThrow("intro");
    expect(film({ ...TINY_SHOW, ...over })).toBeNull();
  });
});

describe("a film that would not end on the printed card", () => {
  const cases: [string, object][] = [
    ["the card never closes", { closing: [6, 0, 6.8, 0.9] }],
    ["the card is closed from the start", { closing: [6, 1, 6.8, 1] }],
    ["the picture stays lit by the film", { real: 0.5 }],
    ["the card stays turned", { warp: { x: [6, 1, 6.8, -1], y: 1 } }],
    ["the card stays tilted", { camera: { ...camera, roll: [6, 0, 6.8, 0.3] } }],
    ["the lower part of the card stays dark", { low: { from: 560, to: 660, k: 1 } }],
    ["a flash never goes out", { air: { ...air, flash: 1 } }],
    ["a letter never gets to its place", everyLetter({ go: [7, 0, 7.6, 0.8] })],
    ["a letter stays tilted", everyLetter({ roll: 0.2 })],
    ["a letter stays large", everyLetter({ s: 1.4 })],
    ["a letter stays on its side", everyLetter({ thin: 0.5 })],
    ["a part of the frame stays away", everyPiece({ x: [6, -400, 6.5, -20] })],
    ["a part of the frame stays narrow", everyPiece({ sx: 0.8 })],
    ["a part of the frame never shows", everyPiece({ alpha: 0 })],
    ["a part of the frame is still on its way", everyPiece({ x: [6, -400, 11, 0] })],
    ["a letter is still on its way", everyLetter({ go: [7, 0, 9.4, 1] })],
    ["the card is still closing", { closing: [6, 0, 11, 1] }],
    ["the card is still turning", { warp: { x: [6, -1, 11, 1], y: 1 } }],
    ["the card is still being dealt", { camera: { ...camera, roll: [6, -6.283, 11, 0] } }],
    ["the light is still the film's", { real: [6, 0, 11, 1] }],
    ["a flash is still going out", { air: { ...air, flash: [8, 1, 11, 0] } }],
  ];
  it.each(cases)("%s", (_, over) => {
    expect(film({ ...TINY_SHOW, ...over })).toBeNull();
  });

  it("is told apart from one that gets there between its end and its last picture", () => {
    const late = beats.end + AT_REST - 0.02;
    expect(film({ ...TINY_SHOW, ...everyPiece({ x: [6, -400, late, 0] }) })).not.toBeNull();
  });

  it("is told apart from one that only looks like it for a rounding", () => {
    expect(one).toBeDefined();
    expect(film({ ...TINY_SHOW, ...everyLetter({ go: [7, 0, 7.6, 0.998] }) })).not.toBeNull();
  });
});
