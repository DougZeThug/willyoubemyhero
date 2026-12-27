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

  it("leaves the list it was given alone", () => {
    const before = [...HELD];
    for (const { key } of VAULT_SORTS) orderSecrets(HELD, key, "seed");
    expect(HELD).toEqual(before);
  });
});
