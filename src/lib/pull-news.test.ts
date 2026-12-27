// The stand and the recap say what a pull was in the same words, from here.
import { describe, expect, it } from "vitest";
import { pullDetail, pullNews, tally } from "./pull-news";
import { rarityStyle } from "./card-rarity";
import type { StandSlot } from "./stand-view";

describe("what a pull was", () => {
  it.each([
    ["a first copy", "new", 1, null, { kind: "new", text: "First pull" }],
    ["another one", "duplicate", 3, null, { kind: "duplicate", text: "Spare · 3 held" }],
    ["a better one", "upgrade", 2, { label: "Gold" }, { kind: "upgrade", text: "Upgrade to Gold" }],
    // Once one of the two is sold there is one left, and it is still not the first.
    ["a spare that was sold", "duplicate", 1, null, { kind: "duplicate", text: "Spare" }],
    ["a card nobody could count", "duplicate", null, null, null],
  ] as const)("calls %s what it is", (_, outcome, copies, climbed, news) => {
    expect(pullNews({ outcome, copies, climbed })).toEqual(news);
  });

  it("names the finish when there is one, and the tier when there is not", () => {
    const rarity = rarityStyle("champion");
    const plain = pullDetail({ secret: null, rarity, edition: "standard" });
    expect(plain.text).toBe(rarity.label);
    expect(pullDetail({ secret: null, rarity, edition: "gold" }).text).toMatch(/gold/i);
  });
});

describe("the count under the title", () => {
  const slot = (outcome: StandSlot["outcome"], copies = 2) =>
    ({ slot: { kind: "roster", id: "ep", edition: "gold" }, outcome, copies }) as StandSlot;

  it.each([
    [[slot("new", 1), slot("new", 1), slot("duplicate")], "2 new · 1 spare"],
    [[slot("upgrade"), slot("upgrade"), slot("new", 1)], "1 new · 2 upgrades"],
    [[slot("duplicate"), slot("duplicate"), slot("duplicate")], "3 spares"],
  ])("adds a pack up", (slots, line) => {
    expect(tally(slots, [0, 1, 2])).toBe(line);
  });

  it("counts nothing that is still face down", () => {
    expect(tally([slot("new", 1), slot("upgrade")], [0])).toBe("1 new");
    expect(tally([slot("new", 1), slot("upgrade")], [])).toBe("");
  });
});
