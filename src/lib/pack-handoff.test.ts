// The handoff arithmetic: invisible when right, a jump when wrong, undoing the gather onto the
// stand.
import { describe, expect, it } from "vitest";
import {
  canFly,
  entryTransform,
  restingDeckOffset,
  standDeckOffset,
  STAND_DECK_MAX,
  type SlotRect,
} from "./pack-handoff";

/** A stand slot 280px wide, sitting in the middle of a phone. */
const SLOT: SlotRect = { left: 40, top: 200, width: 280, height: 392 };
const centreOf = (s: SlotRect) => ({ cx: s.left + s.width / 2, cy: s.top + s.height / 2 });

describe("entryTransform", () => {
  /** The assertion this exists for: the transform lands the card exactly on its source. */
  it("puts the card exactly where the ceremony left it", () => {
    const from = { cx: 160, cy: 420, w: 187, rotate: 0 };
    const entry = entryTransform(from, SLOT);

    const landedCx = SLOT.left + SLOT.width / 2 + entry.x;
    const landedCy = SLOT.top + SLOT.height / 2 + entry.y;
    expect(landedCx).toBeCloseTo(from.cx);
    expect(landedCy).toBeCloseTo(from.cy);
    expect(SLOT.width * entry.scale).toBeCloseTo(187);
  });

  it("asks for no movement at all when the two already coincide", () => {
    const entry = entryTransform({ ...centreOf(SLOT), w: SLOT.width, rotate: 0 }, SLOT);
    expect(entry).toEqual({ x: 0, y: 0, scale: 1, rotate: 0 });
  });

  /** The handed-over deck is a stack of slightly smaller, tilted cards; starting all at the front
   * card's size and angle made each snap on the first frame. */
  it("starts each card at its own size and angle, not the front card's", () => {
    const back = entryTransform({ cx: 168, cy: 432, w: 176, rotate: 2.2 }, SLOT);
    const front = entryTransform({ cx: 160, cy: 420, w: 187, rotate: 0 }, SLOT);
    expect(back.scale).toBeLessThan(front.scale);
    expect(back.rotate).toBe(2.2);
    expect(front.rotate).toBe(0);
  });

  // The card grows from ~187px to the slot's 320, coming toward the viewer; shrinking reads as put
  // away.
  it("grows the card on its way to the stand", () => {
    expect(entryTransform({ cx: 160, cy: 420, w: 187, rotate: 0 }, SLOT).scale).toBeLessThan(1);
  });

  it("survives a slot that has not been laid out yet", () => {
    // The caller is meant to skip the entrance entirely in this case. If it does
    // not, a card at scale Infinity fills the screen — so this answers 1 instead.
    const entry = entryTransform({ cx: 10, cy: 10, w: 187, rotate: 0 }, { ...SLOT, width: 0 });
    expect(Number.isFinite(entry.scale)).toBe(true);
    expect(entry.scale).toBe(1);
  });
});

describe("standDeckOffset", () => {
  it("leaves the card in front exactly on the mark", () => {
    expect(standDeckOffset(0, 280)).toEqual({ x: 0, y: 0, scale: 1, rotate: 0 });
  });

  it("lets every card behind the first one show", () => {
    // Put down the way a hand puts them down, a corner out on each side. Two cards lying the
    // same way would be one card fewer than the pack holds.
    const cards = Array.from({ length: 4 }, (_, i) => standDeckOffset(i, 280));
    for (const card of cards.slice(1)) {
      expect(card.y).toBeGreaterThan(0);
      expect(card.rotate).not.toBe(0);
    }
    expect(new Set(cards.map((c) => c.rotate)).size).toBe(4);
    expect(Math.sign(cards[1].rotate)).not.toBe(Math.sign(cards[2].rotate));
  });

  it("keeps the stack the size of the card in front of it", () => {
    for (let i = 0; i < 4; i++) expect(standDeckOffset(i, 280).scale).toBe(1);
  });

  it("answers for a card deeper than it has a place for", () => {
    expect(standDeckOffset(9, 280)).toEqual(standDeckOffset(3, 280));
  });

  it("scales the stack with the card, so it reads the same on a short phone", () => {
    // Fixed pixel offsets would make the deck behind a 200px card look like a
    // much deeper stack than the one behind a 320px card.
    const wide = standDeckOffset(2, 320);
    const narrow = standDeckOffset(2, 200);
    expect(wide.x / 320).toBeCloseTo(narrow.x / 200);
  });

  /** The easy off-by-one: the resting deck never draws the hero, so its card `i` sits at
   * `standDeckOffset(i + 1)`, or the stack jumps a slot on landing. */
  it("lines the resting deck up with where the flight put it", () => {
    // The flight's hero is card 0 and becomes a real HoloCard, so the resting deck starts at the
    // flight's second.
    for (let i = 0; i < STAND_DECK_MAX; i++) {
      expect(restingDeckOffset(i, 280)).toEqual(standDeckOffset(i + 1, 280));
    }
  });

  it("never draws the resting deck on the hero's own mark", () => {
    // If it did, a card back would be sitting exactly behind the real card,
    // showing as a hairline of wrong art around its edge.
    expect(restingDeckOffset(0, 280).x).toBeGreaterThan(0);
  });
});

describe("canFly", () => {
  const from = { w: 187, cards: [{ cx: 160, cy: 420, w: 187, rotate: 0 }] };

  it("agrees to fly when both ends have been measured", () => {
    expect(canFly(from, SLOT)).toBe(true);
  });

  // jsdom, a skip and reduced motion give nothing to measure: the stand mounts as it always did.
  it("refuses when there is nothing to fly from", () => {
    expect(canFly(null, SLOT)).toBe(false);
    expect(canFly(undefined, SLOT)).toBe(false);
    expect(canFly({ w: 0, cards: [] }, SLOT)).toBe(false);
    expect(canFly({ ...from, w: 0 }, SLOT)).toBe(false);
  });

  it("refuses when there is nothing to fly to", () => {
    expect(canFly(from, null)).toBe(false);
    expect(canFly(from, { ...SLOT, width: 0 })).toBe(false);
  });
});
