// The hub is the only door to the combine screens now; a dropped tile strands a page unreachably.
import { describe, expect, it } from "vitest";
import { LEAGUE_LINKS } from "./league";

describe("LEAGUE_LINKS", () => {
  it("reaches every screen the nav no longer carries", () => {
    expect(LEAGUE_LINKS.map((l) => l.to)).toEqual([
      "/live",
      "/order",
      "/draft",
      "/awards",
      "/analytics",
    ]);
  });

  it("gives every tile something to read", () => {
    for (const l of LEAGUE_LINKS) {
      expect(l.label).not.toBe("");
      expect(l.blurb).not.toBe("");
    }
  });
});
