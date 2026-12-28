import { describe, expect, it } from "vitest";
import { heldByLabel } from "./card-pulls";

describe("heldByLabel", () => {
  it("says nothing about a card nobody holds, or one nobody could count", () => {
    // "Held by 0" would read as a score rather than an absence, and an unknown is not a nought.
    expect(heldByLabel(0)).toBeNull();
    expect(heldByLabel(undefined)).toBeNull();
    expect(heldByLabel(null)).toBeNull();
  });

  it.each([
    [1, "1 current holder"],
    [2, "Held by 2 collectors"],
    [22, "Held by 22 collectors"],
  ])("reads %i as %s", (n, expected) => {
    expect(heldByLabel(n)).toBe(expected);
  });

  it("never carries a denominator, and never claims to know about everybody else", () => {
    // No denominator: only claimed members count, and one would reveal who has signed in and hint
    // at set size.
    expect(heldByLabel(7)).not.toMatch(/\bof\b|\//);
    expect(heldByLabel(1)).not.toMatch(/only/i);
  });
});
