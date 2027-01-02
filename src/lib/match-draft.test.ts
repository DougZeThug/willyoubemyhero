import { it, expect } from "vitest";
import { matchedSide, retained } from "./match-draft";
const stake = { kind: "secret" as const, copy: "second", grade: "rare", label: "Sammi" };
const print = {
  name: "Sammi",
  tier: "rare" as const,
  artUrl: "never-preload",
  viewerOwns: false,
  collection: "private",
  lastCopy: false,
};
const spares = {
  participantId: "other",
  roster: [],
  blocked: [],
  ownedRoster: [],
  secrets: [
    { ...print, pullId: "first" },
    { ...print, pullId: "second" },
  ],
};
it("requires the exact reviewed copy and grade even on two prints of one name", () => {
  const want = matchedSide(spares, stake, true);
  expect(want[0].item).toMatchObject({ pullId: "second", artUrl: null, collection: null });
  expect(matchedSide(spares, null)).toEqual([]);
  expect(() => matchedSide(spares, { ...stake, copy: "other" })).toThrow();
  expect(() => matchedSide(spares, { ...stake, grade: "epic" })).toThrow();
  const seed = { key: "key", scope: "scope", recipientId: "other", give: [], want };
  expect(retained(seed, [], want)).toBe(seed);
  expect(retained(seed, [], [])).toBeUndefined();
});
