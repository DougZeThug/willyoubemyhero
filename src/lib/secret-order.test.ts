import { describe, expect, it } from "vitest";
import { orderSecrets } from "./secret-order";
import type { OwnedSecret } from "./secret-cards";
import { VAULT_SORTS } from "./vault-layout";

const card = (name: string, firstPulledOn: string, tier: string, id = name.toLowerCase()) =>
  ({ id, name, firstPulledOn, tier }) as OwnedSecret;
// Pulled in one order, named in another, and rare in a third.
const HELD = [
  card("Moe", "2026-12-03", "common"),
  card("Abe", "2026-12-02", "common"),
  card("Zed", "2026-12-04", "rare"),
  card("Cal", "2026-12-01", "legendary"),
];
const names = (...args: Parameters<typeof orderSecrets>) =>
  orderSecrets(...args).map((c) => c.name);

describe("the order inside an owned set", () => {
  it.each([
    ["name", ["Abe", "Cal", "Moe", "Zed"]],
    ["newest", ["Zed", "Moe", "Abe", "Cal"]],
    ["rarity", ["Cal", "Zed", "Abe", "Moe"]],
    // Nobody in a set has a place in the running order, or a pick.
    ["order", ["Abe", "Cal", "Moe", "Zed"]],
    ["pick", ["Abe", "Cal", "Moe", "Zed"]],
  ] as const)("sorts by %s", (sort, order) => {
    expect(names(HELD, sort, "seed")).toEqual(order);
  });

  it("deals one shuffle per seed, whatever order the cards came in", () => {
    const dealt = names(HELD, "shuffle", "a");
    expect(names([...HELD].reverse(), "shuffle", "a")).toEqual(dealt);
    expect([...dealt].sort()).toEqual(["Abe", "Cal", "Moe", "Zed"]);
    const others = ["b", "c", "d", "e"].map((seed) => names(HELD, "shuffle", seed).join());
    expect(others.some((other) => other !== dealt.join())).toBe(true);
  });

  it("puts two editions of one person the same way round every time, the newer first", () => {
    const twins = [card("Abe", "2026-12-01", "rare", "a"), card("Abe", "2026-12-05", "rare", "b")];
    for (const list of [twins, [...twins].reverse()]) {
      expect(orderSecrets(list, "name", "").map((c) => c.id)).toEqual(["b", "a"]);
    }
  });

  it("goes by when this collector got a card, and not by the card's own history", () => {
    const got = (name: string, firstPulledOn: string, acquiredAt?: string) => ({
      ...card(name, firstPulledOn, "common"),
      acquiredAt,
    });
    const set = [
      got("Pulled", "2026-12-10", "2026-12-10T12:00:00Z"),
      got("Traded today", "2026-07-04", "2026-12-27T15:00:00Z"),
      got("Bought this morning", "2026-09-01", "2026-12-27T08:00:00Z"),
      // It has had another copy since, and stays where the first one put it.
      { ...got("Duplicate", "2026-08-01", "2026-08-01T12:00:00Z"), count: 2 },
      // From an answer that was kept on the phone before it said when.
      got("No date", "2026-12-20"),
    ];
    const newest = ["Traded today", "Bought this morning", "No date", "Pulled", "Duplicate"];
    expect(names(set, "newest", "")).toEqual(newest);
    expect(names([...set].reverse(), "newest", "")).toEqual(newest);
  });

  it("puts a guest's cards that all came over in one go by their own days", () => {
    const at = "2026-12-27T15:00:00Z";
    const moved = [
      { ...card("Abe", "2026-12-01", "common"), acquiredAt: at },
      { ...card("Bea", "2026-12-03", "common"), acquiredAt: at },
    ];
    expect(names(moved, "newest", "")).toEqual(["Bea", "Abe"]);
  });

  it("leaves the list it was given alone", () => {
    const before = [...HELD];
    for (const { key } of VAULT_SORTS) orderSecrets(HELD, key, "seed");
    expect(HELD).toEqual(before);
  });
});
