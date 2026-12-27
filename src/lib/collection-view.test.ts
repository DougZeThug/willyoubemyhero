import { describe, expect, it } from "vitest";
import { collectionSettled, dustHolder, idOf, spareCards } from "./collection-view";

describe("collection view rules", () => {
  it("reads an event id off a missing event as null", () => {
    expect(idOf(undefined)).toBeNull();
    expect(idOf({ id: "e1" })).toBe("e1");
  });

  it("asks about a dust balance for members only, and only when dust is on", () => {
    expect(dustHolder(true, { participantId: "p1" })).toBe("p1");
    expect(dustHolder(true, null)).toBeFalsy();
    expect(dustHolder(false, { participantId: "p1" })).toBeNull();
  });

  it("holds the collection back while an account is linking", () => {
    expect(collectionSettled(true, { status: "idle" })).toBe(true);
    expect(collectionSettled(true, { status: "syncing" })).toBe(false);
    expect(collectionSettled(false, { status: "idle" })).toBe(false);
  });

  it("counts the cards you have spares of, not the spares", () => {
    const collected = { a: { count: 4 }, b: { count: 1 }, left: { count: 3 } };
    // "left" is a player who is not on this roster: the vault has no sleeve to show for it.
    expect(spareCards(["a", "b", "c"], collected, [{ count: 2 }, { count: 1 }])).toBe(2);
    expect(spareCards(["b"], collected, [])).toBe(0);
  });
});
