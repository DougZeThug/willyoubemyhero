// The share graphic's height budget: the root clips, so overflow cuts the counter off the best
// packs.
import { describe, expect, it } from "vitest";
import {
  FOOTER,
  ROSTER_CAPTION,
  SECRET_CAPTION,
  sharePackLayout,
  SHARE_H,
  SHARE_PER_LINE,
  SHARE_W,
} from "./share-pack-layout";

// Every way a pack can split, [roster cards, secrets]: an ordinary three, and a special day's five.
const PACKS: [number, number][] = [
  [3, 0],
  [2, 1],
  [1, 2],
  [0, 3],
  [5, 0],
  [4, 1],
  [3, 2],
  [2, 3],
  [1, 4],
  [0, 5],
];
/** A row holds this many and then starts another. */
const across = (cards: number) => Math.min(cards, SHARE_PER_LINE);
const linesOf = (cards: number) => Math.ceil(cards / SHARE_PER_LINE);

describe("sharePackLayout", () => {
  it("gives the roster row less room when a secret has to share the page", () => {
    expect(sharePackLayout(2, 1).roster).toBeLessThan(sharePackLayout(3, 0).roster);
  });

  it("keeps the secret the biggest card in the image", () => {
    for (const [roster, secrets] of [
      [2, 1],
      [1, 2],
    ]) {
      const layout = sharePackLayout(roster, secrets);
      expect(layout.secret).toBeGreaterThan(layout.roster);
    }
  });

  it("never lets three roster cards overflow the canvas sideways", () => {
    for (const [roster, secrets] of PACKS) {
      const { roster: width } = sharePackLayout(roster, secrets);
      // Three cards plus two gutters plus the page padding.
      expect(width * 3 + 28 * 2 + 64 * 2).toBeLessThanOrEqual(SHARE_W);
    }
  });

  it("keeps a whole row of secrets inside the canvas sideways", () => {
    for (const [roster, secrets] of PACKS.filter(([, s]) => s > 0)) {
      const { secret } = sharePackLayout(roster, secrets);
      const row = across(secrets);
      expect(secret * row + 28 * (row - 1) + 64 * 2).toBeLessThanOrEqual(SHARE_W);
    }
  });

  it("keeps every pack shape inside the canvas vertically", () => {
    // The layout's own caption and footer exports, so the measured figures live in one place.
    const HEADER = 94;
    for (const [rosterCount, secretCount] of PACKS) {
      const { roster, secret } = sharePackLayout(rosterCount, secretCount);
      const rows: number[] = [];
      const stack = (cards: number, height: number) =>
        linesOf(cards) * height + (linesOf(cards) - 1) * 28;
      if (rosterCount > 0) rows.push(stack(rosterCount, roster * 1.4 + ROSTER_CAPTION));
      if (secretCount > 0) rows.push(50 + stack(secretCount, secret * 1.4 + SECRET_CAPTION));
      const used = 64 * 2 + HEADER + FOOTER + 28 * (rows.length + 1) + rows.reduce((a, b) => a + b);
      expect(used).toBeLessThanOrEqual(SHARE_H);
    }
  });

  it("pins the one-secret layout", () => {
    // Re-derived when the caption budget grew to fit a two-line name (was 242/324).
    expect(sharePackLayout(2, 1)).toEqual({ roster: 221, secret: 296 });
  });

  it("budgets the captions for the two-line names the graphic allows", () => {
    // 12 gap + 2 lines at 1.05 + 4 margin + the label at line-height 1.
    expect(ROSTER_CAPTION).toBeGreaterThanOrEqual(12 + 2 * 28 * 1.05 + 4 + 17);
    expect(SECRET_CAPTION).toBeGreaterThanOrEqual(12 + 2 * 34 * 1.05 + 4 + 20);
    // 22 padding + 2 rule + the 44px counter at line-height 1.
    expect(FOOTER).toBeGreaterThanOrEqual(22 + 2 + 44);
  });

  it("does not shrink the cards to nothing", () => {
    // A guard on the arithmetic rather than on taste: a negative or tiny width
    // would mean the budget had been overspent somewhere above.
    for (const [roster, secrets] of PACKS) {
      const layout = sharePackLayout(roster, secrets);
      // Up to three lines of cards on a special day, against two, so those stand a little smaller.
      const least = roster + secrets > SHARE_PER_LINE ? 110 : 150;
      expect(roster > 0 ? layout.roster : layout.secret).toBeGreaterThan(least);
      if (secrets > 0) expect(layout.secret).toBeGreaterThan(150);
    }
  });
});
