// What a written second half makes of any one moment, and that it leaves the shared one alone.
import { describe, expect, it } from "vitest";
import { TINY_SHOW, introParts } from "./build-intro-file";
import { headlights } from "./openings/headlights";
import { beatsOf, frameOf, piecesAt, seamAt } from "./show";
import { BEATS, frameAt } from "./timeline";
import { trackAt } from "./tracks";
import type { Scene } from "./types";

const { header } = introParts();
const plain: Scene = { act: headlights(header.meta), look: header.look, meta: header.meta };
const own: Scene = { ...plain, show: TINY_SHOW };

describe("a track", () => {
  it("is itself when it does not move", () => {
    expect(trackAt(0.4, 9)).toBe(0.4);
  });

  it("holds its first value before it begins and its last after it ends", () => {
    expect(trackAt([1, 10, 2, 20], 0)).toBe(10);
    expect(trackAt([1, 10, 2, 20], 5)).toBe(20);
  });

  it("goes in straight lines between its values", () => {
    expect(trackAt([1, 10, 2, 20, 4, 0], 1.5)).toBe(15);
    expect(trackAt([1, 10, 2, 20, 4, 0], 3)).toBe(10);
  });

  it("jumps where two values share a time", () => {
    expect(trackAt([1, 0, 2, 0, 2, 8, 3, 8], 1.99)).toBe(0);
    expect(trackAt([1, 0, 2, 0, 2, 8, 3, 8], 2)).toBe(8);
  });
});

describe("a film without a second half of its own", () => {
  it("is told by the timeline from its first moment to its last", () => {
    for (const t of [0, 2.7, 4.4, 6.5, 8, 9.3])
      expect(frameOf(t, plain)).toEqual(frameAt(t, plain));
    expect(beatsOf(plain)).toBe(BEATS);
  });

  it("closes its card out of the same six parts", () => {
    expect(piecesAt(0, plain)).toEqual([]);
    const closed = piecesAt(9.3, plain);
    expect(closed.map((p) => p.id)).toEqual([0, 50, 100, 150, 200, 250]);
    for (const p of closed) expect(p.off.map((n) => Math.abs(Math.round(n)))).toEqual([0, 0, 0]);
  });
});

describe("a film with one", () => {
  it("leaves the opening to the opening", () => {
    expect(frameOf(2.69, own)).toEqual(frameAt(2.69, own));
    expect(frameOf(2.7, own)).not.toEqual(frameAt(2.7, own));
  });

  it("keeps its own beats", () => {
    expect(beatsOf(own)).toBe(TINY_SHOW.beats);
  });

  it("puts figure, light and world where its tracks say", () => {
    const f = frameOf(2.7, own);
    expect(f.player).toEqual({ on: true, at: [-300, 0, 40] });
    expect(f.figure.turn).toBeCloseTo(0.3);
    expect(f.figure.shade).toBe(0);
    expect(f.grade).toEqual([1, 0.8, 0.5, 1]);
    expect(f.iris).toEqual([300, 140, 420, 260, 6, 60]);
    expect(frameOf(4.4, own).flash).toBeCloseTo(0.8);
  });

  it("shows them in the colours of their print before the place round them", () => {
    const f = frameOf(5, own);
    expect(f.figure.real).toBeCloseTo(0.7);
    expect(f.real).toBe(0);
    expect(frameOf(9, own).figure.real).toBe(1);
    // and with the place, where a film says nothing about it
    const { printed, ...stance } = TINY_SHOW.figure;
    expect(printed).toBeDefined();
    const both = frameOf(6.7, { ...own, show: { ...TINY_SHOW, figure: stance } });
    expect(both.figure.real).toBe(both.real);
  });

  it("ends on the card as printed: closed, unlit, upright, with nothing left in the air", () => {
    const f = frameOf(9, own);
    expect(f).toMatchObject({
      closing: 1,
      show: 0,
      real: 1,
      printed: 1,
      sweep: 1,
      smoke: 0,
      grain: 0,
      vig: 0,
      flash: 0,
      lines: 0,
      warp: [1, 1],
    });
    expect(f.figure).toMatchObject({ turn: 0, sx: 1, sy: 1, alpha: 1, shade: 1 });
    expect(f.player.at.map(Math.abs)).toEqual([0, 0, 0]);
    expect(f.grade[3]).toBe(0);
    for (const p of piecesAt(9, own))
      expect(p).toMatchObject({ off: [0, 0, 0], turn: 0, sx: 1, sy: 1, alpha: 1, glow: 0 });
  });

  it("changes over in the dark, and is dark nowhere else", () => {
    const { from } = own.show!;
    for (const t of [0, from - 0.3, from + 0.15, 9]) expect(seamAt(t, own)).toBe(1);
    expect(seamAt(from - 0.01, own)).toBe(0);
    expect(seamAt(from, own)).toBe(0);
    expect(seamAt(from, { show: undefined })).toBe(1);
  });

  it("goes dark nowhere at all when both halves are one take", () => {
    const { from } = own.show!;
    const oneTake = { show: { ...own.show!, join: true } };
    for (const t of [0, from - 0.2, from - 0.01, from, from + 0.05, 9])
      expect(seamAt(t, oneTake)).toBe(1);
  });

  it("does not draw a part of the frame before it comes in", () => {
    expect(piecesAt(5, own)).toEqual([]);
    expect(piecesAt(6.15, own)).toHaveLength(6);
  });
});
