// How long a card is waited for, and in which colours: a step for each level or finish, all of
// them starting the same, so nobody can tell at the first step how many there are.
import { describe, expect, it } from "vitest";
import { EDITION_ORDER, editionStyle, type Edition } from "./card-edition";
import type { PackRosterSlot, PackSecretSlot } from "./pack";
import {
  FACE_DOWN,
  FIRST_STEP_MS,
  ladderFor,
  NEUTRAL_LIGHT,
  secretLadder,
  stepAt,
} from "./reveal-ladder";
import { SECRET_TIER_ORDER, secretTierStyle } from "./secret-rarity";

const LENGTHS = [500, 920, 1340, 1760, 2180];
/** Lowest rung first, as they are climbed. */
const LEVELS = [...SECRET_TIER_ORDER].reverse();
const FINISHES = [...EDITION_ORDER].reverse();

const roster = (edition: Edition | null): PackRosterSlot => ({
  kind: "roster",
  id: "ep-1",
  edition,
  heldBefore: 0,
  editionBefore: null,
});
const secret = (tier: string): PackSecretSlot => ({
  kind: "secret",
  id: "s-1",
  card: { id: "s-1", name: "Gary", flavour: null, foil: "rosette", borderFx: "spin", collection: null, artUrl: null, backUrl: null, tier }, // prettier-ignore
  duplicate: false,
  tierBefore: null,
  completedCollection: null,
});

describe("how long the climb is", () => {
  it("is one length for each level of a secret, wherever it is turned", () => {
    expect(LEVELS.map((tier) => ladderFor(secret(tier), "new")?.ms)).toEqual(LENGTHS);
    expect(LEVELS.map((tier) => secretLadder(tier).ms)).toEqual(LENGTHS);
  });

  it("is the same lengths for a finish", () => {
    expect(FINISHES.map((edition) => ladderFor(roster(edition), "new")?.ms)).toEqual(LENGTHS);
    expect(FINISHES.map((edition) => ladderFor(roster(edition), "upgrade")?.ms)).toEqual(LENGTHS);
  });

  it("is nothing for a roster card no better than yours, whatever its finish", () => {
    for (const edition of FINISHES) expect(ladderFor(roster(edition), "duplicate")).toBeNull();
  });

  it("climbs for one of those when its film is still to come out of that light", () => {
    const owed = { ...roster("gold"), filmOwed: true as const };
    expect(ladderFor(owed, "duplicate")).toEqual(ladderFor(roster("gold"), "new"));
  });

  it("still climbs for a secret you have", () => {
    expect(ladderFor(secret("epic"), "duplicate")?.ms).toBe(1340);
  });

  it("reads a finish or a level nobody has answered with as the lowest", () => {
    expect(ladderFor(roster(null), "new")?.ms).toBe(FIRST_STEP_MS);
    expect(secretLadder("nonsense").ms).toBe(FIRST_STEP_MS);
    expect(secretLadder(null).ms).toBe(FIRST_STEP_MS);
  });

  it("gives the last step as long as any other before the turn", () => {
    for (const tier of LEVELS) {
      const { steps, ms } = secretLadder(tier);
      expect(ms - stepAt(steps.length - 1)).toBeGreaterThanOrEqual(420);
    }
  });
});

describe("what it is lit in", () => {
  it("starts the same for every card there is", () => {
    const first = [
      ...LEVELS.map((tier) => ladderFor(secret(tier), "new")?.steps[0]),
      ...FINISHES.map((edition) => ladderFor(roster(edition), "new")?.steps[0]),
    ];
    expect(new Set(first)).toEqual(new Set([NEUTRAL_LIGHT]));
  });

  it("then takes the colours the levels and the finishes already have, one at a time", () => {
    LEVELS.forEach((tier, i) => {
      const accents = LEVELS.slice(1, i + 1).map((t) => secretTierStyle(t).accent);
      expect(secretLadder(tier).steps).toEqual([NEUTRAL_LIGHT, ...accents]);
    });
    FINISHES.forEach((edition, i) => {
      const accents = FINISHES.slice(1, i + 1).map((e) => editionStyle(e).accent);
      expect(ladderFor(roster(edition), "new")?.steps).toEqual([NEUTRAL_LIGHT, ...accents]);
    });
  });

  it("is the same climb every time it is asked for, or it would start again half way", () => {
    expect(ladderFor(secret("mythic"), "new")?.steps).toBe(secretLadder("mythic").steps);
    expect(ladderFor(roster("gold"), "new")?.steps).toBe(ladderFor(roster("gold"), "upgrade")?.steps); // prettier-ignore
  });

  it("dresses every face-down card alike, with nothing that glows or shimmers", () => {
    expect(FACE_DOWN).toMatchObject({ tier: "base", label: "Face-down" });
    expect(FACE_DOWN.glow).toBeFalsy();
    expect(FACE_DOWN.prismEdge).toBeFalsy();
  });
});
