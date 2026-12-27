// Pinned: pressing again after a lost answer is the same purchase, and never somebody else's.
import { describe, expect, it } from "vitest";
import { spendId, spendLanded } from "./spend-id";

describe("spendId", () => {
  it("is one id until the purchase lands, and then a new one", () => {
    const first = spendId("pull:ann");
    expect(spendId("pull:ann")).toBe(first);
    spendLanded("pull:ann");
    expect(spendId("pull:ann")).not.toBe(first);
  });

  it("keeps two people and two purchases apart", () => {
    expect(spendId("pull:bob")).not.toBe(spendId("pull:cat"));
    expect(spendId("roll:bob:c1")).not.toBe(spendId("roll:bob:c2"));
  });
});
