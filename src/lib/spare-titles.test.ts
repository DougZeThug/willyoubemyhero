import { describe, expect, it } from "vitest";
import { cardKeyOf, finishName, keptFinishes, sparesIn, titlesOf } from "./spare-titles";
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

  it("has a word for a plain player card too", () => {
    expect(finishName(roster("a", "standard").item)).toBe("Standard");
    expect(cardKeyOf(roster("a", "gold").item)).toBe("r:ep-1");
  });
});
