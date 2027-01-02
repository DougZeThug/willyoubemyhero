import { expect, it } from "vitest";
import { communityRecapDay } from "./community-recap";

const day = "2027-03-14";
const actor = "m:collector";
const dealt = { actor, sentOn: day, day, carried: false };
const recap = {
  dealt,
  identity: actor,
  actor,
  dayKey: day,
  slots: [{}],
  standCount: 1,
  blocked: false,
};

it("uses the server day only for the same member's settled recap", () => {
  expect(communityRecapDay(recap)).toBe(day);
});

it.each([
  { identity: null },
  { actor: "m:someone-else" },
  { dealt: { ...dealt, actor: "m:someone-else" } },
  { actor: "g:guest", identity: "g:guest", dealt: { ...dealt, actor: "g:guest" } },
  { dealt: { ...dealt, carried: true } },
  { dealt: { ...dealt, sentOn: "2027-03-13" } },
  { dealt: { ...dealt, day: "2027-03-15" } },
  { dayKey: "2027-03-15" },
  { slots: null },
  { standCount: 2 },
  { standCount: 0, slots: [] },
  { blocked: true },
])("keeps the recap private with %j", (change) => {
  expect(communityRecapDay({ ...recap, ...change })).toBeNull();
});
