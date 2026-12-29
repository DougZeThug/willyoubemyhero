import { describe, expect, it } from "vitest";
import {
  completedIds,
  completedWith,
  trophiesFor,
  trophySizeLabel,
  TROPHY_VIA,
  type CollectionTrophy,
} from "./collection-trophies";

const trophy = (over: Partial<CollectionTrophy> = {}): CollectionTrophy => ({
  participantId: "alice",
  collection: "pets",
  label: "Pets",
  size: 9,
  completedOn: "2026-07-28",
  via: "pull",
  ...over,
});

describe("TROPHY_VIA", () => {
  it("matches the CHECK constraint the column is stored against", () => {
    // Stored in collection_trophies.via: append-only, like award ids; a rename orphans rows.
    expect([...TROPHY_VIA]).toEqual(["pull", "trade", "grant", "claim", "backfill"]);
  });
});

describe("trophySizeLabel", () => {
  it("says how big the set was, in the singular when it was one card", () => {
    expect(trophySizeLabel(9)).toBe("9 cards");
    expect(trophySizeLabel(1)).toBe("1 card");
  });
});

describe("completedWith", () => {
  it("says how many the set had that day, and the day where one was written down", () => {
    const said = completedWith(trophy({ size: 11, completedOn: "2026-09-04" }));
    expect(said.replaceAll("\u00a0", " ")).toBe("Completed with 11 · 4 Sep");
    // Two lines under a medal, and no second one that starts with the dot.
    expect(said.split(" ")).toEqual(["Completed", "with", "11\u00a0·\u00a04\u00a0Sep"]);
    expect(completedWith(trophy({ size: 11, via: "backfill" }))).toBe("Completed with 11");
  });
});

describe("trophiesFor", () => {
  it("keeps only this person's, newest first", () => {
    const mine = trophy({ collection: "pets", completedOn: "2026-07-28" });
    const older = trophy({ collection: "wags", label: "WAGs", completedOn: "2026-07-01" });
    const theirs = trophy({ participantId: "bob", collection: "cornhole" });

    expect(trophiesFor([older, theirs, mine], "alice").map((t) => t.collection)).toEqual([
      "pets",
      "wags",
    ]);
  });

  it("breaks a same-day tie on the label, so the shelf does not reshuffle itself", () => {
    // Same-date trophies need a second key, or the shelf reorders between refetches.
    const a = trophy({ collection: "wags", label: "WAGs" });
    const b = trophy({ collection: "pets", label: "Pets" });
    expect(trophiesFor([a, b], "alice").map((t) => t.label)).toEqual(["Pets", "WAGs"]);
  });

  it("is empty for a device with no identity yet", () => {
    // Not an error: a phone that has not claimed a player has no trophies, and
    // the shelf simply does not appear.
    expect(trophiesFor([trophy()], null)).toEqual([]);
    expect(trophiesFor([trophy()], undefined)).toEqual([]);
  });
});

describe("completedIds", () => {
  it("answers 'is this set done' for the card back and the shelf heading", () => {
    const ids = completedIds(
      [trophy(), trophy({ participantId: "bob", collection: "wags" })],
      "alice",
    );
    expect(ids.has("pets")).toBe(true);
    // Bob's finished set is not Alice's badge.
    expect(ids.has("wags")).toBe(false);
  });
});
