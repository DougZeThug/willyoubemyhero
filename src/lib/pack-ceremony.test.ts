// The ceremony timeline: the clock is total (every millisecond, either side too, maps to one phase)
// and the fan is symmetric, since a lopsided fan reads as a bug.
import { describe, expect, it } from "vitest";
import {
  CEREMONY,
  CEREMONY_MS,
  CEREMONY_START,
  ceremonyPhaseAt,
  ceremonyReached,
  deckTransform,
  fanTransform,
  packJitter,
  riseTransform,
  type CeremonyPhase,
} from "./pack-ceremony";

describe("the timeline", () => {
  it("totals the phases rather than hard-coding a number that can drift", () => {
    expect(CEREMONY_MS).toBe(CEREMONY.reduce((total, step) => total + step.ms, 0));
  });

  it("runs about as long as a rip actually takes to watch", () => {
    // Loose taste bounds to catch a stray zero, widened for the light and celebration layers.
    expect(CEREMONY_MS).toBeGreaterThan(3000);
    expect(CEREMONY_MS).toBeLessThan(5000);
  });

  /** Pins the retune: the old table had dead air (360ms open, 560ms still), and anything long
   * enough to notice needs something happening. */
  it("has no phase long enough to read as a pause", () => {
    for (const step of CEREMONY) {
      expect(step.ms).toBeLessThanOrEqual(900);
    }
    // `hold` is the phase closest to a pause, so it keeps a tighter ceiling than those that travel.
    expect(CEREMONY.find((step) => step.phase === "hold")?.ms).toBeLessThanOrEqual(600);
  });

  it("starts each phase where the previous one ended", () => {
    let at = 0;
    for (const step of CEREMONY) {
      expect(CEREMONY_START[step.phase]).toBe(at);
      at += step.ms;
    }
    expect(CEREMONY_START.done).toBe(CEREMONY_MS);
  });
});

describe("ceremonyPhaseAt", () => {
  it("lands each phase on its own first millisecond, and is done for good once the clock runs out", () => {
    for (const step of CEREMONY) {
      expect(ceremonyPhaseAt(CEREMONY_START[step.phase])).toBe(step.phase);
    }
    expect(ceremonyPhaseAt(CEREMONY_MS)).toBe("done");
    expect(ceremonyPhaseAt(CEREMONY_MS + 10_000)).toBe("done");
  });

  // A rAF can stamp fractionally before the start, and NaN is one bad subtraction away.
  it.each([0, -1, Number.NaN])("answers the first phase at %s", (ms) => {
    expect(ceremonyPhaseAt(ms)).toBe(CEREMONY[0].phase);
  });

  it("never skips a phase as the clock advances", () => {
    const order = [...CEREMONY.map((step) => step.phase), "done" as const];
    let seen = 0;
    for (let ms = 0; ms <= CEREMONY_MS + 50; ms += 10) {
      const at = order.indexOf(ceremonyPhaseAt(ms));
      expect(at).toBeGreaterThanOrEqual(seen);
      expect(at).toBeLessThanOrEqual(seen + 1);
      seen = at;
    }
    expect(seen).toBe(order.length - 1);
  });
});

describe("ceremonyReached", () => {
  it("is true for the phase itself and everything behind it, and false for one ahead", () => {
    expect(ceremonyReached("rip", "fan")).toBe(true);
    expect(ceremonyReached("fan", "fan")).toBe(true);
    expect(ceremonyReached("handoff", "fan")).toBe(false);
    // Everything is reached once the run is over.
    for (const step of CEREMONY) expect(ceremonyReached(step.phase, "done")).toBe(true);
  });
});

describe("fanTransform", () => {
  const xs = (n: number) => Array.from({ length: n }, (_, i) => fanTransform(i, n));

  it("puts a lone card dead centre instead of dividing by zero", () => {
    const only = fanTransform(0, 1);
    expect(only.x).toBe(0);
    expect(only.rotate).toBe(0);
    expect(Number.isFinite(only.y)).toBe(true);
    expect(Number.isFinite(only.z)).toBe(true);
  });

  it("is symmetric about the centre, which is what makes it read as a fan", () => {
    for (const n of [2, 3, 4, 5]) {
      const cards = xs(n);
      for (let i = 0; i < n; i++) {
        const mirror = cards[n - 1 - i];
        expect(cards[i].x).toBeCloseTo(-mirror.x);
        expect(cards[i].rotate).toBeCloseTo(-mirror.rotate);
        expect(cards[i].y).toBeCloseTo(mirror.y);
        expect(cards[i].z).toBeCloseTo(mirror.z);
      }
    }
  });

  it("spreads left to right", () => {
    const cards = xs(4);
    for (let i = 1; i < cards.length; i++) {
      expect(cards[i].x).toBeGreaterThan(cards[i - 1].x);
    }
  });

  // The arc is the difference between a hand of cards and a row of them.
  it("lifts the middle of the fan above its ends", () => {
    const cards = xs(5);
    expect(cards[2].y).toBeLessThan(cards[0].y);
    expect(cards[2].z).toBeGreaterThan(cards[0].z);
  });

  it("holds every card in front of the pack", () => {
    for (const card of xs(4)) {
      expect(card.z).toBeGreaterThan(0);
      expect(card.y).toBeLessThan(0);
    }
  });

  /** Three or four cards must fit a phone: a fixed step clipped four silently, since `html, body`
   * hide x-overflow. */
  it("spans the same width whether it is holding three cards or four", () => {
    const width = (n: number) => {
      const cards = xs(n);
      return cards[n - 1].x - cards[0].x;
    };
    expect(width(4)).toBeCloseTo(width(3));
    // A ceiling: a fan card is ~159px in the 320px column, and 140 keeps the edges clear.
    expect(width(3)).toBeLessThanOrEqual(140);
  });

  it("tilts across the same total angle at three cards or four", () => {
    const tilt = (n: number) => {
      const cards = xs(n);
      return cards[n - 1].rotate - cards[0].rotate;
    };
    expect(tilt(4)).toBeCloseTo(tilt(3));
  });

  // Two cards should sit close together rather than stretching to fill the width
  // four of them need, so the step is capped rather than purely divided.
  it("does not stretch a two-card fan to the full width", () => {
    const two = xs(2);
    expect(two[1].x - two[0].x).toBeLessThan(xs(3)[2].x - xs(3)[0].x);
  });
});

/** Depth separates a stack from one thick card. Small scales (1.5% a card), since perspective does
 * most of the work. */
describe("depth", () => {
  it("shrinks each card behind the one in front of it, in both stacks", () => {
    for (const pose of [riseTransform, deckTransform]) {
      const cards = Array.from({ length: 4 }, (_, i) => pose(i, 4));
      expect(cards[0].scale).toBe(1);
      for (let i = 1; i < cards.length; i++) {
        expect(cards[i].scale).toBeLessThan(cards[i - 1].scale);
      }
      // Small enough that the back of a four-card pack is still recognisably the
      // same size of object as the front of it.
      expect(cards[3].scale).toBeGreaterThan(0.94);
    }
  });

  it("holds every card in the fan at one size", () => {
    // Cards in a fan are the same size; the `z` arc already shrinks the outer ones, and a scale
    // would break symmetry.
    for (const card of Array.from({ length: 4 }, (_, i) => fanTransform(i, 4))) {
      expect(card.scale).toBe(1);
    }
  });

  it("separates the deck far enough to count its edges", () => {
    // Two pixels apart is a deck you have to be told is a deck. This is the
    // assertion that stops the gather being tidied back into a single card.
    const cards = Array.from({ length: 3 }, (_, i) => deckTransform(i, 3));
    for (let i = 1; i < cards.length; i++) {
      expect(Math.abs(cards[i].x - cards[i - 1].x)).toBeGreaterThanOrEqual(3);
      expect(Math.abs(cards[i].y - cards[i - 1].y)).toBeGreaterThanOrEqual(3);
    }
  });

  /** The seeded wonk lives in pack-opening.tsx, on top of this; here it would make the symmetry
   * tests flake. */
  it("is a pure function of the slot, with nothing random in it", () => {
    for (const pose of [riseTransform, fanTransform, deckTransform]) {
      for (let i = 0; i < 4; i++) {
        expect(pose(i, 4)).toEqual(pose(i, 4));
      }
    }
  });
});

/** Seeded, so two people opening one pack see the same, and a re-render never re-rolls an angle
 * mid-flight. */
describe("packJitter", () => {
  it("gives a pack the same wonk every time, its own, and one per card", () => {
    expect(packJitter("seed-a", 4)).toEqual(packJitter("seed-a", 4));
    expect(packJitter("seed-a", 4)).not.toEqual(packJitter("seed-b", 4));
    // Each card its own, rather than one for all of them.
    const [first, second, third] = packJitter("seed-a", 3);
    expect(first.rotate).not.toBeCloseTo(second.rotate);
    expect(second.rotate).not.toBeCloseTo(third.rotate);
  });

  it("stays inside the range where it reads as handled rather than broken", () => {
    for (const wonk of packJitter("seed-a", 4)) {
      expect(Math.abs(wonk.rotate)).toBeLessThanOrEqual(2);
      // Each card must arrive inside its phase, or it teleports to the next mark.
      expect(wonk.stiffness).toBeGreaterThan(0.85);
      expect(wonk.stiffness).toBeLessThan(1.15);
      expect(wonk.damping).toBeGreaterThan(0.85);
      expect(wonk.damping).toBeLessThan(1.15);
      expect(wonk.breath).toBeGreaterThan(0.5);
      expect(wonk.breath).toBeLessThan(1.5);
    }
  });

  it("answers for however many cards the pack is holding", () => {
    expect(packJitter("seed-a", 3)).toHaveLength(3);
    expect(packJitter("seed-a", 4)).toHaveLength(4);
    // A pack that has not been dealt yet asks for none, and must not throw.
    expect(packJitter("seed-a", 0)).toEqual([]);
  });
});

describe("riseTransform", () => {
  // Same ordering as the deck, and for the same reason: `layer()` paints card 0
  // on top, so card 0 has to be the one at the front of the stack.
  it("puts card 0 at the front of the stack", () => {
    const top = riseTransform(0, 3);
    expect(top.x).toBe(0);
    expect(top.rotate).toBe(0);
    for (let i = 1; i < 3; i++) {
      expect(riseTransform(i, 3).x).toBeGreaterThan(top.x);
      expect(riseTransform(i, 3).z).toBeLessThan(top.z);
    }
  });

  it("brings the cards out as a stack, not as a fan", () => {
    const cards = Array.from({ length: 3 }, (_, i) => riseTransform(i, 3));
    for (const card of cards) {
      // Anything past a few px sideways here and the "out, then open" reading is
      // gone before the fan has had a chance to make it.
      expect(Math.abs(card.x)).toBeLessThan(12);
      expect(card.y).toBeLessThan(0);
    }
  });

  it("clears the mouth without reaching where the fan will be", () => {
    for (let i = 0; i < 3; i++) {
      expect(riseTransform(i, 3).y).toBeGreaterThan(fanTransform(i, 3).y);
    }
  });
});

describe("deckTransform", () => {
  /** PackStand mounts over card 0, so any offset is a jump. Depth once counted from the back,
   * leaving the top card furthest off the mark. */
  it("lands card 0 on the stand's mark, with the rest stacked behind it", () => {
    const n = 3;
    const top = deckTransform(0, n);
    expect(top.x).toBe(0);
    expect(top.rotate).toBe(0);
    expect(top.z).toBeCloseTo(0);
    for (let i = 1; i < n; i++) {
      expect(deckTransform(i, n).x).toBeGreaterThan(top.x);
      expect(deckTransform(i, n).z).toBeLessThan(top.z);
    }
  });

  it("keeps the deck tight enough to read as one stack", () => {
    for (let i = 0; i < 4; i++) {
      expect(Math.abs(deckTransform(i, 4).rotate)).toBeLessThan(4);
    }
  });

  // The stand mounts with its card near the middle of the same column. A deck
  // that gathered where the fan hovered would hand over with a visible jump.
  it("settles back down toward the pack rather than staying where it hovered", () => {
    for (let i = 0; i < 3; i++) {
      expect(deckTransform(i, 3).y).toBeGreaterThan(fanTransform(i, 3).y);
      expect(deckTransform(i, 3).y).toBeGreaterThan(riseTransform(i, 3).y);
    }
  });
});

// The phases are strings in a union, and a typo in one of them is a silent
// no-op at runtime. This is the cheapest way to notice.
describe("the phase names", () => {
  it("has no duplicates", () => {
    const names: CeremonyPhase[] = CEREMONY.map((step) => step.phase);
    expect(new Set(names).size).toBe(names.length);
  });
});
