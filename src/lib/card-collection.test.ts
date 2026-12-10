// Per-device collection and daily pack state. The module caches its database handle, so every test
// gets a fresh module and a fresh fake-indexeddb.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDB } from "idb";
import { leagueDay } from "./league-day";
import { STORAGE_KEYS } from "./storage-keys";

async function freshModule() {
  vi.resetModules();
  const { resetIndexedDB } = await import("@/test/idb");
  resetIndexedDB();
  return import("./card-collection");
}

async function serverModule() {
  vi.resetModules();
  vi.stubGlobal("window", undefined);
  return import("./card-collection");
}

const CARD_A = "card-a";
const CARD_B = "card-b";

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("collection", () => {
  it("starts empty", async () => {
    const mod = await freshModule();
    expect(await mod.loadCollection()).toEqual({});
  });

  it("records the first pull with a count of one", async () => {
    const mod = await freshModule();
    await mod.collectCard(CARD_A, "champion");
    const collection = await mod.loadCollection();
    expect(collection[CARD_A]).toMatchObject({
      eventParticipantId: CARD_A,
      count: 1,
      tier: "champion",
    });
    expect(collection[CARD_A].pulledAt).toBeGreaterThan(0);
  });

  it("reads its keys and its values as one snapshot", async () => {
    /** Keys and values are zipped by index, so they must share a transaction: another tab's write
     * between two snapshots shifted every card by one and dropped the last. Counted, not raced,
     * since fake-indexeddb will not reliably interleave. */
    const mod = await freshModule();
    await mod.collectCard(CARD_A, "champion");
    await mod.collectCard(CARD_B, "base");

    const opened = vi.spyOn(IDBDatabase.prototype, "transaction");
    const collection = await mod.loadCollection();
    const calls = opened.mock.calls.length;
    opened.mockRestore();

    expect(calls).toBe(1);
    // And the zip landed: every key carries the card that says it is that card.
    for (const [id, card] of Object.entries(collection)) {
      expect(card.eventParticipantId).toBe(id);
    }
  });

  it("counts a duplicate pull against the row as it is at write time", async () => {
    // collectCard used to get and put in separate transactions, losing a same-card update between
    // them.
    const mod = await freshModule();
    // Warm the database first: getDb's own upgrade opens a version-change
    // transaction, and counting that would measure the open rather than the write.
    await mod.loadCollection();

    const opened = vi.spyOn(IDBDatabase.prototype, "transaction");
    await mod.collectCard(CARD_A, "base");
    const calls = opened.mock.calls.length;
    opened.mockRestore();

    expect(calls).toBe(1);
    expect((await mod.loadCollection())[CARD_A].count).toBe(1);
  });

  it("increments the count on a duplicate pull, per card", async () => {
    const mod = await freshModule();
    for (const id of [CARD_A, CARD_A, CARD_A, CARD_B]) await mod.collectCard(id, "base");
    const collection = await mod.loadCollection();
    expect(collection[CARD_A].count).toBe(3);
    expect(collection[CARD_B].count).toBe(1);
  });

  it("keeps the tier and timestamp from the first pull", async () => {
    // The collection view shows what the card was when you pulled it. A later
    // pull, after the player's tier has moved, must not rewrite history.
    const mod = await freshModule();
    await mod.collectCard(CARD_A, "base");
    const first = (await mod.loadCollection())[CARD_A];
    await mod.collectCard(CARD_A, "champion");
    const second = (await mod.loadCollection())[CARD_A];
    expect(second.tier).toBe("base");
    expect(second.pulledAt).toBe(first.pulledAt);
  });

  it.each([
    ["defaults a pull with no finish named to standard", [undefined], "standard"],
    ["records the finish the pull came out as", ["gold"], "gold"],
    ["upgrades the finish on a better duplicate", ["bronze", "platinum"], "platinum"],
    // Deliberately unlike `tier`: a tier is a fact about a moment, a finish is owned. Don't "fix"
    // either.
    ["does not downgrade the finish on a worse duplicate", ["platinum", "standard"], "platinum"],
  ] as const)("%s", async (_, finishes, kept) => {
    const mod = await freshModule();
    for (const finish of finishes) await mod.collectCard(CARD_A, "base", finish);
    expect((await mod.loadCollection())[CARD_A].edition).toBe(kept);
  });

  it("upgrades a row stored before finishes existed", async () => {
    // No IndexedDB version bump backs this field, so the migration path is simply
    // that an old row loads with it undefined and the next pull fills it in.
    const mod = await freshModule();
    await mod.collectCard(CARD_A, "base");
    // Spelled out as e2e opens it. Opening below a stored version raises VersionError, so the field
    // is optional rather than versioned.
    const db = await openDB("wwbh-cards", 2);
    const legacy = await db.get("collected", CARD_A);
    delete (legacy as Record<string, unknown>).edition;
    await db.put("collected", legacy, CARD_A);
    db.close();

    expect((await mod.loadCollection())[CARD_A].edition).toBeUndefined();
    await mod.collectCard(CARD_A, "base", "silver");
    expect((await mod.loadCollection())[CARD_A].edition).toBe("silver");
  });

  it("forgets only the cards it is given, shrugging at none and at strangers", async () => {
    // How the rows left behind by collect-on-sight get removed once the server
    // has disowned them. See collection-merge.ts.
    const mod = await freshModule();
    await mod.collectCard(CARD_A, "base");
    await mod.collectCard(CARD_B, "podium");
    await mod.forgetCards([]);
    await mod.forgetCards(["never-dealt"]);
    expect(Object.keys(await mod.loadCollection()).sort()).toEqual([CARD_A, CARD_B]);
    await mod.forgetCards([CARD_A]);
    expect(Object.keys(await mod.loadCollection())).toEqual([CARD_B]);
  });

  it("does nothing on the server, where there is no IndexedDB", async () => {
    const mod = await serverModule();
    await expect(mod.forgetCards([CARD_A])).resolves.toBeUndefined();
  });
});

describe("pack state", () => {
  it("is null before a pack has ever been opened", async () => {
    const mod = await freshModule();
    expect(await mod.loadPackState()).toBeNull();
  });

  it("keeps a single row, so today overwrites yesterday", async () => {
    const mod = await freshModule();
    await mod.savePackState({ dayKey: "2026-07-27", ids: [CARD_A], revealed: [0] });
    await mod.savePackState({ dayKey: "2026-07-28", ids: [CARD_B], revealed: [] });
    expect(await mod.loadPackState()).toEqual({
      dayKey: "2026-07-28",
      ids: [CARD_B],
      revealed: [],
    });
  });

  it.each([
    // The dealt ids are the server's choice: nothing on the phone can re-derive them.
    ["the dealt cards and reveal progress", { dayKey: "2026-07-28", ids: [CARD_A, CARD_B, "card-c"], revealed: [0, 2] }], // prettier-ignore
    [
      "every slot, secret or roster, in dealt order",
      {
        dayKey: "2026-07-28",
        ids: [CARD_A, CARD_B],
        cards: [
          { kind: "roster" as const, id: CARD_A, heldBefore: 0 },
          { kind: "secret" as const, id: "secret-1" },
          { kind: "roster" as const, id: CARD_B, heldBefore: 2, editionBefore: "gold" },
        ],
        revealed: [0, 1],
      },
    ],
    // An old row has no `cards`, read as "not today's pack", and owes no ceremony.
    ["a row written before the server dealt packs, with no ceremony owing", { dayKey: "2026-07-28", ids: [CARD_A], revealed: [0] }], // prettier-ignore
    // The ceremony fires late, so a reload in the gap used to swallow it; only the debt lives here.
    [
      "which slots still owe a set-complete ceremony, never the set itself",
      { dayKey: "2026-07-28", ids: [CARD_A], cards: [{ kind: "secret" as const, id: "secret-1" }], revealed: [], pendingCompletions: [0] }, // prettier-ignore
    ],
  ])("round-trips %s exactly", async (_, state) => {
    const mod = await freshModule();
    await mod.savePackState(state);
    const loaded = await mod.loadPackState();
    expect(loaded).toEqual(state);
    expect(Object.keys(loaded ?? {}).sort()).toEqual(Object.keys(state).sort());
  });
});

describe("unrecorded pulls", () => {
  const UNRECORDED = { dayKey: "2026-07-28", identity: "m:p-alice", ids: [CARD_A, CARD_B] };

  it("is null before a pack has ever failed to record, and round-trips what it is given", async () => {
    const mod = await freshModule();
    expect(await mod.loadUnrecorded()).toBeNull();
    await mod.addUnrecorded(UNRECORDED);
    expect(await mod.loadUnrecorded()).toEqual(UNRECORDED);
  });

  it("is retired by the record that took it, and only then", async () => {
    const mod = await freshModule();
    await mod.addUnrecorded(UNRECORDED);
    await mod.retireUnrecorded([CARD_A, CARD_B]);
    expect(await mod.loadUnrecorded()).toBeNull();
  });

  it("retires only the ids the league actually took", async () => {
    // A record posts one pack, so it can only vouch for one pack. Monday's cards
    // are not adjudicated by Tuesday's call.
    const mod = await freshModule();
    await mod.addUnrecorded(UNRECORDED);
    await mod.retireUnrecorded([CARD_A]);
    expect((await mod.loadUnrecorded())?.ids).toEqual([CARD_B]);
  });

  it("keeps an earlier day's pack when a later one is filed", async () => {
    // A failed Monday record used to lose its protection when Tuesday's pack was dealt, never
    // resent.
    const mod = await freshModule();
    await mod.addUnrecorded({ dayKey: "2026-07-27", identity: "m:p-alice", ids: [CARD_A] });
    await mod.addUnrecorded({ dayKey: "2026-07-28", identity: "m:p-alice", ids: [CARD_B] });
    const row = (await mod.loadUnrecorded())!;
    expect(row.ids.sort()).toEqual([CARD_A, CARD_B].sort());
    expect(row.dayKey).toBe("2026-07-28");
  });

  it("does not file the same card twice", async () => {
    const mod = await freshModule();
    await mod.addUnrecorded(UNRECORDED);
    await mod.addUnrecorded(UNRECORDED);
    expect((await mod.loadUnrecorded())?.ids).toEqual([CARD_A, CARD_B]);
  });

  it("gives the row to the next person when the handset changes hands", async () => {
    // The one replace: the last member's unreported cards are not this one's.
    const mod = await freshModule();
    await mod.addUnrecorded({ dayKey: "2026-07-28", identity: "m:p-alice", ids: [CARD_A] });
    await mod.addUnrecorded({ dayKey: "2026-07-28", identity: "m:p-bob", ids: [CARD_B] });
    const row = (await mod.loadUnrecorded())!;
    expect(row).toEqual({ dayKey: "2026-07-28", identity: "m:p-bob", ids: [CARD_B] });
  });

  it("lives beside the pack row rather than inside it", async () => {
    // Two rows that retire at different times (end of day, recorded); neither may overwrite the
    // other.
    const mod = await freshModule();
    const pack = { dayKey: "2026-07-28", ids: [CARD_A], revealed: [0] };
    await mod.savePackState(pack);
    await mod.addUnrecorded(UNRECORDED);
    expect(await mod.loadPackState()).toEqual(pack);

    await mod.retireUnrecorded([CARD_A, CARD_B]);
    expect(await mod.loadPackState()).toEqual(pack);
    expect(await mod.loadUnrecorded()).toBeNull();
  });

  it("leaves an existing collection alone", async () => {
    // The new key shares the pack row's store; e2e opens the database at a hardcoded version 2.
    const mod = await freshModule();
    await mod.collectCard(CARD_A, "champion", "gold");
    await mod.addUnrecorded(UNRECORDED);
    const collection = await mod.loadCollection();
    // The exact key set, since a row in the wrong store would pass a check on CARD_A alone.
    expect(Object.keys(collection)).toEqual([CARD_A]);
    expect(collection[CARD_A]).toMatchObject({ tier: "champion", count: 1 });
  });

  it("announces every write, so an open vault re-reads what it may not delete", async () => {
    // useMyCollection holds these ids out of the prune and reads them on mount.
    // A record that lands on the pack screen has to reach a vault in another tab.
    const mod = await freshModule();
    const heard: string[] = [];
    const listen = () => heard.push("changed");
    window.addEventListener(mod.PACK_STATE_CHANGED, listen);
    try {
      await mod.addUnrecorded(UNRECORDED);
      await mod.retireUnrecorded([CARD_A, CARD_B]);
      await mod.savePackState({ dayKey: "2026-07-28", ids: [CARD_A], revealed: [] });
      expect(heard).toHaveLength(3);
    } finally {
      window.removeEventListener(mod.PACK_STATE_CHANGED, listen);
    }
  });
});

describe("waking a vault in another tab", () => {
  // `window` events stay in their tab and IndexedDB fires nothing across tabs, so the claim speaks
  // through localStorage.
  const ROW = { dayKey: "2026-07-28", identity: "m:p-alice", ids: [CARD_A] };

  it("bumps a storage key on every write that adds protection", async () => {
    const mod = await freshModule();
    window.localStorage.removeItem(STORAGE_KEYS.packUnrecorded);
    await mod.addUnrecorded(ROW);
    const first = window.localStorage.getItem(STORAGE_KEYS.packUnrecorded);
    expect(first).not.toBeNull();

    await mod.addUnrecorded({ ...ROW, ids: [CARD_B] });
    // A different value, because `storage` only fires on a change.
    expect(window.localStorage.getItem(STORAGE_KEYS.packUnrecorded)).not.toBe(first);
  });

  it("wakes other tabs when protection is retired", async () => {
    // A vault never told of the release keeps holding a traded card; letting go early is safe.
    const mod = await freshModule();
    await mod.addUnrecorded(ROW);
    const before = window.localStorage.getItem(STORAGE_KEYS.packUnrecorded);
    await mod.retireUnrecorded([CARD_A]);
    const after = window.localStorage.getItem(STORAGE_KEYS.packUnrecorded);
    expect(after).not.toBeNull();
    expect(after).not.toBe(before);
  });

  it("stays quiet when a retire has nothing of its own to retire", async () => {
    // Scoped to the identity the hold was filed under: another member's retire
    // touches no row, so there is nothing for another tab to re-read.
    const mod = await freshModule();
    await mod.addUnrecorded(ROW);
    const before = window.localStorage.getItem(STORAGE_KEYS.packUnrecorded);
    await mod.retireUnrecorded([CARD_A], "m:p-bob");
    expect(window.localStorage.getItem(STORAGE_KEYS.packUnrecorded)).toBe(before);
    expect(await mod.loadUnrecorded()).toMatchObject({ ids: [CARD_A] });
  });

  it("never repeats a value, even for two writes in the same millisecond", async () => {
    // `storage` only fires on a CHANGE. A clock-and-counter value collides when two
    // tabs write in the same millisecond, and the second write wakes nobody.
    const mod = await freshModule();
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    const seen = new Set<string | null>();
    try {
      for (let i = 0; i < 5; i++) {
        await mod.addUnrecorded({ ...ROW, ids: [`card-${i}`] });
        seen.add(window.localStorage.getItem(STORAGE_KEYS.packUnrecorded));
      }
    } finally {
      // Restored here because `afterEach` only unstubs globals, and a spy left
      // behind freezes the clock for every test after this one.
      clock.mockRestore();
    }
    expect(seen.size).toBe(5);
  });

  it("leaves an ordinary pack save out of it", async () => {
    const mod = await freshModule();
    window.localStorage.removeItem(STORAGE_KEYS.packUnrecorded);
    await mod.savePackState({ dayKey: "2026-07-28", ids: [CARD_A], revealed: [] });
    expect(window.localStorage.getItem(STORAGE_KEYS.packUnrecorded)).toBeNull();
  });
});

describe("deleting around a hold", () => {
  const HOLD = { dayKey: "2026-07-28", identity: "m:p-alice", ids: [CARD_A] };

  it("keeps a card the row holds for that identity, in the delete's own transaction", async () => {
    // A hold written after the caller's read would be pruned; reading in the same transaction
    // prevents it.
    const mod = await freshModule();
    await mod.collectCard(CARD_A, "champion");
    await mod.collectCard(CARD_B, "champion");
    await mod.addUnrecorded(HOLD);
    await mod.forgetCards([CARD_A, CARD_B], "m:p-alice");
    expect(Object.keys(await mod.loadCollection())).toEqual([CARD_A]);
  });

  it.each([
    ["ignores a row held for somebody else", "m:p-bob"],
    ["deletes everything when no identity is given", undefined],
  ])("%s", async (_, identity) => {
    const mod = await freshModule();
    await mod.collectCard(CARD_A, "champion");
    await mod.addUnrecorded(HOLD);
    await mod.forgetCards([CARD_A], identity);
    expect(await mod.loadCollection()).toEqual({});
  });

  it("retires only the row of the identity that asked", async () => {
    // The ids are the handset's, so a different member's hold over the same cards
    // — an account switched mid-adoption — must survive the first one's release.
    const mod = await freshModule();
    await mod.addUnrecorded({ ...HOLD, identity: "m:p-bob" });
    await mod.retireUnrecorded([CARD_A], "m:p-alice");
    expect((await mod.loadUnrecorded())?.ids).toEqual([CARD_A]);

    await mod.retireUnrecorded([CARD_A], "m:p-bob");
    expect(await mod.loadUnrecorded()).toBeNull();
  });
});

describe("carrying a pack across a claim", () => {
  // B-07: claiming moves the identity from `d:` to `m:`, which looks like a new handset. The pack
  // is carried so the day never deals twice.
  const DEVICE = "d:device-1";
  const MEMBER = "m:p-alice";

  beforeEach(() => {
    window.localStorage.clear();
  });

  async function todaysPack(mod: typeof import("./card-collection"), identity = DEVICE) {
    const state = {
      dayKey: leagueDay(),
      ids: [CARD_A, CARD_B],
      revealed: [0],
      cursor: 1,
      identity,
    };
    await mod.savePackState(state);
    return state;
  }

  it("moves today's pack to the member, reveal progress and all, and remembers who it was dealt to", async () => {
    // The cards on screen are the cards that were on screen. A carry that reset
    // the cursor would be a re-deal wearing the same ids.
    const mod = await freshModule();
    const state = await todaysPack(mod);
    expect(await mod.carryPackToIdentity(DEVICE, MEMBER)).toBe(true);
    expect(await mod.loadPackState()).toEqual({
      ...state,
      identity: MEMBER,
      carriedFrom: DEVICE,
      // Nothing was turned over before the claim, so adoption saw nothing.
      carriedAdopted: [],
    });
  });

  it.each([
    // Yesterday's row is not a pack anybody is holding. Carrying it would hand a
    // fresh member a stale pack and skip today's.
    ["yesterday's pack", DEVICE, { dayKey: "2026-07-27", ids: [CARD_A], revealed: [], identity: DEVICE }], // prettier-ignore
    // The handoff this must not swallow: a phone genuinely changing hands still
    // re-seals, which is the behaviour the identity field exists for.
    ["somebody else's pack", DEVICE, "d:somebody-else"],
    ["when there is no pack at all", DEVICE, null],
    ["to carry an identity to itself", MEMBER, MEMBER],
  ] as const)("refuses %s, leaving the row as it was", async (_, from, seed) => {
    const mod = await freshModule();
    let seeded = null;
    if (typeof seed === "string") seeded = await todaysPack(mod, seed);
    else if (seed)
      await mod.savePackState((seeded = { ...seed, ids: [...seed.ids], revealed: [] }));
    expect(await mod.carryPackToIdentity(from, MEMBER)).toBe(false);
    expect(await mod.loadPackState()).toEqual(seeded);
  });

  // Cards still face-down at claim are in no snapshot, so the pack's record is all that files them,
  // noted in the order the record reads them.
  it.each([
    ["only the cards the adoption actually saw", [CARD_A, "some-older-card"], [CARD_A]],
    ["nothing when the guest claimed before turning a single card", [], []],
    ["the whole pack when every card was turned before the claim", [CARD_B, CARD_A], [CARD_A, CARD_B]], // prettier-ignore
  ])("notes %s", async (_, adopted, noted) => {
    const mod = await freshModule();
    await todaysPack(mod);
    expect(await mod.carryPackToIdentity(DEVICE, MEMBER, adopted)).toBe(true);
    expect((await mod.loadPackState())?.carriedAdopted).toEqual(noted);
  });

  it("retires the ids the adoption took, and only those", async () => {
    // Adoption just vouched for every id it saw; face-down cards stay held or they would be
    // unowned.
    const mod = await freshModule();
    await todaysPack(mod);
    await mod.addUnrecorded({ dayKey: "2026-07-27", identity: DEVICE, ids: [CARD_A] });
    await mod.addUnrecorded({ dayKey: leagueDay(), identity: DEVICE, ids: [CARD_B] });
    expect(await mod.carryPackToIdentity(DEVICE, MEMBER, [CARD_A])).toBe(true);
    const row = (await mod.loadUnrecorded())!;
    expect(row.ids).toEqual([CARD_B]);
    // And under the member's name, because a row carrying the guest's protects
    // nothing for them — see the identity check in useMyCollection.
    expect(row.identity).toBe(MEMBER);
  });

  it("leaves the previous person's unreported pulls where they are", async () => {
    // A handset can still hold the last member's ids if a claim beats the record loop; moving them
    // would hand their cards to the claimer.
    const mod = await freshModule();
    await todaysPack(mod);
    await mod.addUnrecorded({ dayKey: leagueDay(), identity: "m:p-bob", ids: [CARD_A] });
    expect(await mod.carryPackToIdentity(DEVICE, MEMBER, [CARD_A])).toBe(true);
    const row = (await mod.loadUnrecorded())!;
    expect(row.identity).toBe("m:p-bob");
    expect(row.ids).toEqual([CARD_A]);
  });

  it("drops the row outright when the adoption took everything", async () => {
    const mod = await freshModule();
    await todaysPack(mod);
    await mod.addUnrecorded({ dayKey: leagueDay(), identity: DEVICE, ids: [CARD_A, CARD_B] });
    expect(await mod.carryPackToIdentity(DEVICE, MEMBER, [CARD_A, CARD_B])).toBe(true);
    expect(await mod.loadUnrecorded()).toBeNull();
  });

  it("leaves the unrecorded row alone when it refuses", async () => {
    const mod = await freshModule();
    await todaysPack(mod, "d:somebody-else");
    await mod.addUnrecorded({ dayKey: leagueDay(), identity: DEVICE, ids: [CARD_A] });
    expect(await mod.carryPackToIdentity(DEVICE, MEMBER)).toBe(false);
    expect((await mod.loadUnrecorded())?.ids).toEqual([CARD_A]);
  });

  it("announces the carry, so an open vault and an open pack both re-read", async () => {
    const mod = await freshModule();
    await todaysPack(mod);
    const heard: string[] = [];
    const listen = () => heard.push("changed");
    window.addEventListener(mod.PACK_STATE_CHANGED, listen);
    try {
      await mod.carryPackToIdentity(DEVICE, MEMBER);
      expect(heard).toHaveLength(1);
    } finally {
      window.removeEventListener(mod.PACK_STATE_CHANGED, listen);
    }
  });

  it("moves the cross-tab mirror with the row", async () => {
    // Other tabs read the mirror before dealing; left on the guest it would let them deal a second
    // pack.
    const mod = await freshModule();
    await todaysPack(mod);
    expect(mod.packDealtElsewhere(leagueDay(), DEVICE)).toBe(true);
    await mod.carryPackToIdentity(DEVICE, MEMBER);
    expect(mod.packDealtElsewhere(leagueDay(), MEMBER)).toBe(true);
    expect(mod.packDealtElsewhere(leagueDay(), DEVICE)).toBe(false);
  });
});

describe("the pack-dealt mirror", () => {
  // localStorage, because IndexedDB is async and silent across tabs.
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("is written by the save, and only for the pack that was saved", async () => {
    const mod = await freshModule();
    await mod.savePackState({
      dayKey: "2026-07-28",
      ids: [CARD_A],
      revealed: [],
      identity: "d:device-1",
    });
    expect(mod.packDealtElsewhere("2026-07-28", "d:device-1")).toBe(true);
    expect(mod.packDealtElsewhere("2026-07-28", "d:device-2")).toBe(false);
    expect(mod.packDealtElsewhere("2026-07-29", "d:device-1")).toBe(false);
  });

  it("says nothing before a pack has been dealt", async () => {
    const mod = await freshModule();
    expect(mod.packDealtElsewhere("2026-07-28", "d:device-1")).toBe(false);
  });

  it("is forgotten when the row it mirrors is", async () => {
    // Cleared once the row is not today's pack, so a stale mirror costs at most one refused tap.
    const mod = await freshModule();
    await mod.savePackState({
      dayKey: "2026-07-28",
      ids: [CARD_A],
      revealed: [],
      identity: "d:device-1",
    });
    mod.clearPackDealt("2026-07-28", "d:device-1");
    expect(mod.packDealtElsewhere("2026-07-28", "d:device-1")).toBe(false);
  });

  it("leaves somebody else's mirror where it is", async () => {
    // A guest tab re-resuming after another tab's claim would delete the member's mirror and deal
    // again.
    const mod = await freshModule();
    await mod.savePackState({
      dayKey: "2026-07-28",
      ids: [CARD_A],
      revealed: [],
      identity: "m:p-alice",
    });
    mod.clearPackDealt("2026-07-28", "d:device-1");
    expect(mod.packDealtElsewhere("2026-07-28", "m:p-alice")).toBe(true);
    mod.clearPackDealt("2026-07-27", "m:p-alice");
    expect(mod.packDealtElsewhere("2026-07-28", "m:p-alice")).toBe(true);
  });
});

describe("when IndexedDB is unavailable", () => {
  async function blockedModule() {
    vi.resetModules();
    vi.stubGlobal("indexedDB", {
      open: () => {
        throw new Error("IndexedDB is disabled");
      },
    });
    return import("./card-collection");
  }

  it("degrades to empty, swallowing every write, and protects nothing having collected nothing", async () => {
    // Blocked storage cannot enforce one pack a day but still opens one, and has no rows to prune.
    const mod = await blockedModule();
    expect(await mod.loadCollection()).toEqual({});
    await expect(mod.collectCard(CARD_A, "base")).resolves.toBeUndefined();
    expect(await mod.loadPackState()).toBeNull();
    await expect(
      mod.savePackState({ dayKey: "2026-07-28", ids: [], revealed: [] }),
    ).resolves.toBeUndefined();
    expect(await mod.loadUnrecorded()).toBeNull();
    await expect(
      mod.addUnrecorded({ dayKey: "2026-07-28", ids: [CARD_A] }),
    ).resolves.toBeUndefined();
    await expect(mod.retireUnrecorded([CARD_A])).resolves.toBeUndefined();
  });

  it("lets the claim's read throw, so a failure never looks like an empty device", async () => {
    // The claim drops the guest token on the strength of this read.
    const mod = await blockedModule();
    await expect(mod.loadCollectionOrThrow()).rejects.toThrow("IndexedDB is disabled");
  });

  it("opens the database again after a failed open, rather than caching the rejection", async () => {
    // A real async refusal (VersionError); a sync throw would never reach the cached promise.
    const mod = await freshModule();
    const newer = await openDB("wwbh-cards", 3);
    await expect(mod.loadCollectionOrThrow()).rejects.toThrow();
    newer.close();
    await new Promise<void>((resolve, reject) => {
      const del = indexedDB.deleteDatabase("wwbh-cards");
      del.onsuccess = () => resolve();
      del.onerror = () => reject(del.error);
    });
    await expect(mod.loadCollectionOrThrow()).resolves.toEqual({});
  });
});

describe("on the server", () => {
  it("returns empty defaults without touching storage", async () => {
    const mod = await serverModule();
    expect(await mod.loadCollection()).toEqual({});
    expect(await mod.loadCollectionOrThrow()).toEqual({});
    expect(await mod.loadPackState()).toBeNull();
    expect(await mod.loadUnrecorded()).toBeNull();
    await expect(mod.collectCard(CARD_A, "base")).resolves.toBeUndefined();
  });
});
