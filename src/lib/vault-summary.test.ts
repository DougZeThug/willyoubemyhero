// The figure beside the vault's title, which must never say how big a secret set is. e2e checks
// the rendered page; this checks the words themselves.
import { describe, expect, it } from "vitest";
import { ownedLine, rosterKnown, summaryReady } from "./vault-summary";

describe("ownedLine", () => {
  it("counts the players and the secrets as one collection", () => {
    // All cards carry equal weight: neither half is named, and neither comes first.
    expect(ownedLine({ roster: 11, secrets: 19 })).toBe("30 owned");
  });

  it("counts nothing for somebody who has nothing", () => {
    expect(ownedLine({ roster: 0, secrets: 0 })).toBe("0 owned");
  });

  it("never says how many there are to own", () => {
    // A total beside this one would have to count the secrets, and would say how many exist.
    for (const secrets of [0, 1, 3, 12]) {
      expect(ownedLine({ roster: 7, secrets })).toMatch(/^\d+ owned$/);
    }
  });
});

describe("rosterKnown", () => {
  // The line states the roster as a fraction, and an empty roster that has not
  // answered looks exactly like a roster of nobody. Only a settled read may print it.
  const settled = { loading: false, error: null, hasBundle: true, failedTables: [] as string[] };

  it("is known once the bundle has settled cleanly", () => {
    expect(rosterKnown(settled)).toBe(true);
  });

  it("is not known while the bundle is still on its way", () => {
    expect(rosterKnown({ ...settled, loading: true, hasBundle: false })).toBe(false);
  });

  it("is not known when the whole read failed and there is nothing to show", () => {
    expect(rosterKnown({ ...settled, error: new Error("offline"), hasBundle: false })).toBe(false);
  });

  it("is not known when the roster table alone failed to read", () => {
    expect(rosterKnown({ ...settled, failedTables: ["event_participants"] })).toBe(false);
  });

  it("does not wait on a table that has nothing to do with the roster", () => {
    expect(rosterKnown({ ...settled, failedTables: ["splits"] })).toBe(true);
  });

  it("keeps a roster it already has through a refetch that errored", () => {
    // A later failure with the last good bundle still in hand is stale, not unknown.
    expect(rosterKnown({ ...settled, error: new Error("offline") })).toBe(true);
  });

  it("is known out of season, when no combine is on and the roster really is empty", () => {
    expect(rosterKnown({ ...settled, hasBundle: false })).toBe(true);
  });
});

describe("summaryReady", () => {
  const settled = { loading: false, error: null, hasBundle: true, failedTables: [] as string[] };

  it("draws the line only when the collection and the roster have both answered", () => {
    expect(summaryReady(true, settled)).toBe(true);
  });

  it("waits for the collection even when the roster has answered", () => {
    expect(summaryReady(false, settled)).toBe(false);
  });

  it("waits for the roster even when the collection has answered", () => {
    expect(summaryReady(true, { ...settled, loading: true })).toBe(false);
    expect(summaryReady(true, { ...settled, failedTables: ["event_participants"] })).toBe(false);
  });
});
