import { describe, expect, it } from "vitest";
import {
  collectionSettled,
  dustHolder,
  identityKnown,
  idOf,
  printsHeld,
  rosterHeld,
  spareCards,
} from "./collection-view";

describe("whose phone this is", () => {
  const user = { id: "auth-1" };
  const read = { user: null, loading: false };
  it.each([
    [
      "a member, whatever else is still being read",
      true,
      { participantId: "p1" },
      { user: null, loading: true },
      "idle",
    ],
    ["nobody, while the sign-in is being read", false, null, { user: null, loading: true }, "idle"],
    [
      "a guest, where the sign-in could not be read",
      true,
      null,
      { user: null, loading: true, unread: true },
      "idle",
    ],
    ["a guest, once there is none", true, null, read, "idle"],
    [
      "nobody, while an account asks which cards are its own",
      false,
      null,
      { user, loading: false },
      "syncing",
    ],
    ["nobody, in the moment before it asks", false, null, { user, loading: false }, "idle"],
    ["an account without a player", true, null, { user, loading: false }, "ready"],
    ["an account that could not be linked", true, null, { user, loading: false }, "error"],
  ] as const)("is %s", (_, known, member, account, status) => {
    expect(identityKnown(member, account, { status })).toBe(known);
  });
});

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

describe("how many prints somebody has", () => {
  const known = {
    ready: true,
    signedOut: false,
    mine: { collectedCount: 0, countKnown: true },
    roster: { loading: false, error: null, hasBundle: true, failedTables: [] as string[] },
  };
  const threeSecrets = { actor: "m:me", data: { pulled: 3 } };

  it("adds the special prints to the players", () => {
    expect(printsHeld({ ...known, mine: { collectedCount: 2, countKnown: true } }, threeSecrets)).toBe(5); // prettier-ignore
  });

  it("is nobody's guess while the special prints are late or lost", () => {
    // Everything this person owns is in the answer that is missing.
    expect(printsHeld(known, { actor: "m:me", data: undefined })).toBeNull();
    expect(printsHeld(known, threeSecrets)).toBe(3);
  });

  it("is nought for a new account, and for a phone that has never pulled anything", () => {
    expect(printsHeld(known, { actor: "m:me", data: { pulled: 0 } })).toBe(0);
    expect(printsHeld(known, { actor: null, data: undefined })).toBe(0);
  });

  it.each([
    ["the collection is still being read", { ready: false }],
    ["somebody has signed out on this phone", { signedOut: true }],
    ["a member's own cards could not be read", { mine: { collectedCount: 0, countKnown: false } }],
    [
      "the roster is still coming",
      { roster: { ...known.roster, loading: true, hasBundle: false } },
    ],
    [
      "the roster could not be read",
      { roster: { ...known.roster, failedTables: ["event_participants"] } },
    ],
  ])("is not a number while %s", (_, over) => {
    // prettier-ignore
    expect(rosterHeld({ ...known, ...over })).toBeNull();
    expect(printsHeld({ ...known, ...over }, threeSecrets)).toBeNull();
  });
});
