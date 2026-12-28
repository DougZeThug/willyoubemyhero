// The stand and the recap say what a pull was in the same words, from here.
import { describe, expect, it } from "vitest";
import { packHeadline, pullDetail, pullNews } from "./pull-news";
import { rarityStyle } from "./card-rarity";
import type { StandSlot } from "./stand-view";

describe("what a pull was", () => {
  it.each([
    ["a first copy", "new", 1, null, { kind: "new", text: "First pull" }],
    ["another one", "duplicate", 3, null, { kind: "duplicate", text: "Spare · 3 held" }],
    ["a better one", "upgrade", 2, { label: "Gold" }, { kind: "upgrade", text: "Upgrade to Gold" }],
    // Once one of the two is sold there is one left, and it is still not the first.
    ["a spare that was sold", "duplicate", 1, null, { kind: "duplicate", text: "Spare when opened" }], // prettier-ignore
    ["a card nobody could count", "duplicate", null, null, null],
  ] as const)("calls %s what it is", (_, outcome, copies, climbed, news) => {
    expect(pullNews({ outcome, copies, climbed })).toEqual(news);
  });

  it.each([
    [3, "Spare · 3 held"],
    [1, "Spare when opened"],
    [0, "Spare when opened"],
    // Nobody can say yet, or could not: the pack knows what it was and not what is held.
    [null, "Spare when opened"],
  ])("only calls copies held that are, whatever the pack said (%s)", (held, text) => {
    expect(pullNews({ outcome: "duplicate", copies: 2, held, climbed: null })?.text).toBe(text);
  });

  it("names the finish when there is one, and the tier when there is not", () => {
    const rarity = rarityStyle("champion");
    const plain = pullDetail({ secret: null, rarity, edition: "standard" });
    expect(plain.text).toBe(rarity.label);
    expect(pullDetail({ secret: null, rarity, edition: "gold" }).text).toMatch(/gold/i);
  });
});

describe("a pack as a heading", () => {
  const slot = (outcome: StandSlot["outcome"], copies: number | null = 2) =>
    ({ slot: { kind: "roster", id: "ep", edition: "gold" }, outcome, copies }) as StandSlot;
  const [fresh, better, spare, unknown] = [
    slot("new", 1),
    slot("upgrade"),
    slot("duplicate"),
    slot("new", null),
  ];

  it.each<[StandSlot[], string, string]>([
    [[fresh, fresh, fresh], "3 new prints in your Vault", ""],
    [[fresh], "1 new print in your Vault", ""],
    [[spare, fresh, fresh], "2 new prints in your Vault", "1 spare"],
    [[better, fresh, spare], "1 new print in your Vault", "1 upgrade · 1 spare"],
    [[better, better, spare], "2 upgrades from today's pack", "1 spare"],
    [[spare, spare, spare], "3 spares from today's pack", ""],
    [[fresh, unknown], "1 new print in your Vault", "1 print"],
    [[unknown, unknown], "2 prints from today's pack", ""],
  ])("leads with the best of it (%#)", (slots, lead, rest) => {
    expect(packHeadline(slots, [0, 1, 2])).toEqual({ lead, rest });
  });

  it("counts nothing that is still face down", () => {
    expect(packHeadline([fresh, better], [0])).toEqual({ lead: "1 new print in your Vault", rest: "" }); // prettier-ignore
    expect(packHeadline([fresh, better], [])).toEqual({ lead: "Today's pack", rest: "" });
  });
});
