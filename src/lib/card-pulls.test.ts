import { describe, expect, it } from "vitest";
import { collectorsLabel, packedByLabel } from "./card-pulls";

describe("packedByLabel", () => {
  it("says nothing about a card nobody has packed", () => {
    // The vault is full of cards nobody has got to yet. "Packed by 0" would read
    // as a score rather than an absence.
    expect(packedByLabel(0)).toBeNull();
    expect(packedByLabel(undefined)).toBeNull();
  });

  it.each([
    [1, "Packed by 1 so far"],
    [7, "Packed by 7"],
    [13, "Packed by 13"],
  ])("reads %i as %s", (n, expected) => {
    expect(packedByLabel(n)).toBe(expected);
  });

  it("never carries a denominator", () => {
    // No denominator: only claimed members count, and one would reveal who has signed in and hint
    // at set size.
    expect(packedByLabel(7)).not.toMatch(/\bof\b|\//);
  });
});

describe("collectorsLabel", () => {
  it.each([
    [undefined, null],
    [0, null],
    [1, "1 collector"],
    [15, "15 collectors"],
  ])("reads %s as %s", (n, expected) => {
    expect(collectorsLabel(n)).toBe(expected);
  });
});
