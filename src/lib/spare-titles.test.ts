import { describe, expect, it } from "vitest";
import { cardKeyOf, copyTerms, finishName, houseRefuses, keptFinishes, sameTerms, shelfRefuses, shelfRoom, sparesIn, titlesOf } from "./spare-titles"; // prettier-ignore
import type { SecretTier } from "./secret-rarity";
import type { TradeItemView } from "./trades";
import { bigCollection } from "@/test/big-collection";

const secret = (
  pullId: string,
  tier: SecretTier,
  over: Partial<Extract<TradeItemView, { kind: "secret" }>> = {},
) => ({
  item: {
    kind: "secret",
    pullId,
    cardId: "card-1",
    name: "Bean D.Bag",
    artUrl: null,
    tier,
    collection: "sunday-club",
    lastCopy: false,
    ...over,
  } as TradeItemView,
});
const roster = (copyId: string, edition: "gold" | "standard", eventParticipantId = "ep-1") => ({
  item: { kind: "roster", copyId, eventParticipantId, edition } as TradeItemView,
});

describe("titlesOf", () => {
  it("counts the copies that could go, and not the ones there are to choose from", () => {
    const { spares, prints } = bigCollection();
    expect(prints).toBe(119);
    const copies = spares.secrets.map((s) => ({ item: { kind: "secret" as const, ...s } }));
    expect(copies).toHaveLength(105);
    const titles = titlesOf(copies);
    const pairs = titles.filter((t) => t.spare);
    expect(pairs).toHaveLength(4);
    expect(pairs.flatMap((t) => t.copies)).toHaveLength(8);
    expect(sparesIn(titles)).toBe(4);
    expect(titles.filter((t) => !t.spare)).toHaveLength(97);
  });

  it("keeps two copies of one finish as two, each with its own id", () => {
    const [title, ...none] = titlesOf([secret("a", "rare"), secret("b", "rare")]);
    expect(none).toEqual([]);
    expect(title!.copies.map((c) => c.item.kind === "secret" && c.item.pullId)).toEqual(["a", "b"]);
  });

  it("never puts two cards under one line because they share a name", () => {
    const twins = [secret("a", "rare"), secret("b", "rare", { cardId: "card-2" })];
    expect(titlesOf(twins)).toHaveLength(2);
    // And a copy that came without an id stands for itself.
    const nameless = [secret("a", "rare", { cardId: undefined }), secret("b", "rare", { cardId: undefined })]; // prettier-ignore
    expect(titlesOf(nameless)).toHaveLength(2);
  });

  it("calls a card held once no spare, unless it is a player's", () => {
    const [only] = titlesOf([secret("a", "rare", { lastCopy: true })]);
    expect(only!.spare).toBe(false);
    expect(titlesOf([roster("a", "gold")])[0]!.spare).toBe(true);
    expect(sparesIn([only!])).toBe(0);
  });
});

describe("a copy that is spoken for", () => {
  const toSpare = (...taken: (string | undefined)[]) =>
    titlesOf(taken.map((why, i) => ({ ...secret(`${i}`, "rare"), taken: why })))[0]!.toSpare;

  it("is still in the list, and is not one of the spares", () => {
    const up = { ...secret("a", "mythic"), taken: "Up for sale" };
    const [title] = titlesOf([up, secret("b", "rare")]);
    expect(title!.copies).toHaveLength(2);
    // The other half can go, and all of them together never come to more than are free.
    expect(toSpare("Up for sale", undefined)).toBe(1);
    expect(toSpare("Up for sale", undefined, undefined)).toBe(1);
    expect(toSpare(undefined, undefined, undefined)).toBe(2);
    expect(toSpare("Up for sale", "In a pending offer")).toBe(0);
    expect(sparesIn([title!])).toBe(1);
  });

  const free = {};
  const listed = { committed: "market" } as const;
  const promised = { committed: "offer" } as const;

  it("is nothing for the house, whichever way it was promised", () => {
    expect([free, listed, promised].map(houseRefuses)).toEqual([undefined, "Up for sale", "In a pending offer"]); // prettier-ignore
  });

  it("goes up for sale once, and a secret in an offer may still", () => {
    expect([free, listed, promised].map((c) => shelfRefuses(c))).toEqual([undefined, "Up for sale", undefined]); // prettier-ignore
  });

  it("counts as gone for the one copy of a player card that always stays", () => {
    const all = (...copies: { committed?: "market" | "offer" }[]) =>
      copies.map((copy) => shelfRefuses(copy, copies));
    expect(all(free, free)).toEqual([undefined, undefined]);
    expect(all(listed, free)).toEqual(["Up for sale", "You keep this one"]);
    expect(all(promised, free)).toEqual(["In a pending offer", "You keep this one"]);
    expect(all(listed, free, free)).toEqual(["Up for sale", undefined, undefined]);
    expect(all(listed, promised, free)).toEqual(["Up for sale", "In a pending offer", "You keep this one"]); // prettier-ignore
  });

  it("leaves room on the shelf for fewer than are free, and every one of those to choose from", () => {
    const shelf = (...copies: { committed?: "market" | "offer"; commitments?: number }[]) =>
      titlesOf(
        copies.map((copy, i) => ({
          ...roster(`${i}`, "gold"),
          taken: shelfRefuses(copy, copies),
          room: shelfRoom(copies),
        })),
      )[0]!;
    const can = ({ copies, toSpare }: ReturnType<typeof shelf>) => [toSpare, copies.filter((c) => !c.taken).length]; // prettier-ignore
    const twice = { ...listed, commitments: 2 };
    expect(can(shelf(free, free, free, free))).toEqual([3, 4]);
    expect(can(shelf(listed, free, free, free))).toEqual([2, 3]);
    expect(can(shelf(twice, free, free, free))).toEqual([1, 3]);
    // The offered one may be listed too, and is no more room for it.
    expect(can(shelf(promised, free, free, free))).toEqual([2, 4]);
    expect(can(shelf(twice, free, free))).toEqual([0, 0]);
    // A secret has no such rule: nothing it is promised to takes away from the others.
    const secrets = [secret("a", "rare"), secret("b", "rare"), secret("c", "rare")];
    expect(titlesOf(secrets)[0]!.toSpare).toBe(2);
  });

  it("counts a copy as often as it is promised, as the server does", () => {
    // Held to the real rule in tests/db/market.test.ts.
    const twice = { ...listed, commitments: 2 };
    const all = (...copies: (typeof twice | typeof free)[]) =>
      copies.map((copy) => shelfRefuses(copy, copies));
    const waits = "Can go once an offer or a sale ends";
    expect(all(twice, free, free)).toEqual(["Up for sale", waits, waits]);
    expect(all(twice, free)).toEqual(["Up for sale", "You keep this one"]);
    expect(all(twice, free, free, free)).toEqual(["Up for sale", undefined, undefined, undefined]);
  });
});

describe("what stays behind", () => {
  it("names the finish that is kept, whichever of the two goes", () => {
    const [rare, mythic] = [secret("a", "rare"), secret("b", "mythic")];
    expect(keptFinishes([rare, mythic], rare)).toBe("Mythic");
    expect(keptFinishes([rare, mythic], mythic)).toBe("Rare");
    // Picked before the spares were read again, it is still that copy.
    expect(keptFinishes([secret("a", "rare"), secret("b", "mythic")], rare)).toBe("Mythic");
    expect(keptFinishes([roster("a", "gold"), roster("b", "standard")], roster("a", "gold"))).toBe("Standard"); // prettier-ignore
  });

  it("counts them where several are alike, and says nothing where none is left", () => {
    const copies = [secret("a", "rare"), secret("b", "rare"), secret("c", "rare"), secret("d", "epic")]; // prettier-ignore
    expect(keptFinishes(copies, copies[0]!)).toBe("2 × Rare and Epic");
    expect(keptFinishes([copies[0]!], copies[0]!)).toBeNull();
  });

  it("does not call a copy kept that may be sold or traded away tomorrow", () => {
    const up = { ...secret("a", "mythic"), committed: "market" as const };
    const promised = { ...secret("b", "rare"), committed: "offer" as const };
    const going = secret("c", "rare");
    expect(keptFinishes([up, going], going)).toBe("Mythic (up for sale)");
    expect(keptFinishes([up, promised, secret("d", "rare"), going], going)).toBe(
      "Rare, Rare (in a pending offer) and Mythic (up for sale)",
    );
  });

  it("says the same of the same copies, in whatever order they are read", () => {
    const [free, listed] = [roster("b", "gold"), { ...roster("c", "gold"), committed: "market" as const }]; // prettier-ignore
    const [plain, going] = [roster("d", "standard"), roster("a", "gold")];
    const one = copyTerms([going, listed, plain, free], going)!;
    const other = copyTerms([free, plain, going, listed], going)!;
    expect(one.keeps).toBe("Standard, Gold and Gold (up for sale)");
    expect(other.keeps).toBe(one.keeps);
    expect(sameTerms(one, other)).toBe(true);
  });

  it("has a word for a plain player card too", () => {
    expect(finishName(roster("a", "standard").item)).toBe("Standard");
    expect(cardKeyOf(roster("a", "gold").item)).toBe("r:ep-1");
  });
});

describe("the terms of one copy", () => {
  it("are of that copy and no other, and gone when it is", () => {
    const [mine, twin] = [secret("a", "rare"), secret("b", "rare")];
    expect(copyTerms([twin, mine], mine)).toEqual({ copy: mine, held: 2, keeps: "Rare", last: false }); // prettier-ignore
    expect(copyTerms([twin], mine)).toBeNull();
  });

  it("follow the read they come out of, not the copy as it was picked", () => {
    const picked = secret("a", "rare");
    const copy = secret("a", "epic", { lastCopy: true });
    const now = copyTerms([copy], picked)!;
    expect(now).toEqual({ copy, held: 1, keeps: null, last: true });
    expect(sameTerms(now, copyTerms([picked], picked)!)).toBe(false);
    expect(sameTerms(now, now)).toBe(true);
  });

  it("never call a player card the last, which one always is", () => {
    const [gold, plain] = [roster("a", "gold"), roster("b", "standard")];
    expect(copyTerms([gold, plain], gold)).toMatchObject({ keeps: "Standard", last: false });
  });
});
