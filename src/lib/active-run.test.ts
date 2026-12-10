// The in-progress timed run — the most safety-critical client state in the app.
// If this drifts, somebody's combine time is wrong and there is no recovering it
// after the fact.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACTIVE_RUN_VERSION,
  computeElapsedMs,
  migrateActiveRun,
  type ActiveRun,
} from "./active-run";

/** Epoch of 2026-07-28T12:00:00.000Z — the fixtures' start instant. */
const START = Date.parse("2026-07-28T12:00:00.000Z");

function makeRun(over: Partial<ActiveRun> = {}): ActiveRun {
  return {
    v: ACTIVE_RUN_VERSION,
    clientKey: "ck-1",
    eventId: "event-1",
    participantId: "participant-1",
    startedAtIso: "2026-07-28T12:00:00.000Z",
    startedAt: START,
    status: "running",
    pauses: [],
    splits: [],
    penalties: [],
    ...over,
  };
}

/** A record as v1 wrote it: every anchor a performance.now() reading. */
function makeLegacyRun(over: Record<string, unknown> = {}) {
  return {
    clientKey: "ck-1",
    eventId: "event-1",
    participantId: "participant-1",
    startedAtIso: "2026-07-28T12:00:00.000Z",
    startedAtPerf: 1_000,
    status: "running",
    pauses: [],
    splits: [],
    penalties: [],
    ...over,
  };
}

/** Migrates a v1 record, failing the test if it is refused. */
function migrate(over: Record<string, unknown> = {}) {
  const run = migrateActiveRun(makeLegacyRun(over));
  if (!run) throw new Error("the v1 record was refused");
  return run;
}

const at = (ms: number) => START + ms;
const paused = (from: number, to: number | null) => ({
  pausedAt: at(from),
  resumedAt: to === null ? null : at(to),
});

describe("computeElapsedMs", () => {
  // prettier-ignore
  it.each([
    ["is the raw delta when the run never paused", {}, 60_000, 60_000],
    ["is zero at the moment the clock starts", {}, 0, 0],
    ["subtracts a completed pause", { pauses: [paused(10_000, 20_000)] }, 60_000, 50_000],
    ["subtracts several completed pauses", { pauses: [paused(10_000, 15_000), paused(20_000, 25_000)] }, 60_000, 50_000],
    ["subtracts an open pause up to now, so a paused clock stops moving", { status: "paused", pauses: [paused(30_000, null)] }, 60_000, 30_000],
    // Ten more seconds of wall clock, still paused, still 30 seconds.
    ["keeps a paused clock still as the wall clock moves", { status: "paused", pauses: [paused(30_000, null)] }, 70_000, 30_000],
    ["freezes a finished run at its finish time", { status: "finished", finishedAt: at(45_000) }, 45_000, 45_000],
    // Time keeps passing; the recorded run does not.
    ["keeps a finished run frozen as time passes", { status: "finished", finishedAt: at(45_000) }, 999_000, 45_000],
    ["subtracts pauses from a finished run too", { status: "finished", finishedAt: at(60_000), pauses: [paused(10_000, 20_000)] }, 999_000, 50_000],
    ["falls back to live timing when a finished run has no finish anchor", { status: "finished" }, 60_000, 60_000],
    // A clock that reads backwards would render as a wildly negative time on
    // the HUD; clamping keeps it at zero instead.
    ["never returns a negative elapsed time on a clock that reads backwards", {}, -1_000, 0],
    ["never returns a negative elapsed time under an over-long pause", { pauses: [paused(0, 999_000)] }, 60_000, 0],
    ["returns whole milliseconds", { startedAt: at(0.6) }, 60_000.4, 59_999],
  ] as [string, Partial<ActiveRun>, number, number][])("%s", (_, over, now, elapsed) => {
    expect(computeElapsedMs(makeRun(over), at(now))).toBe(elapsed);
  });
});

describe("migrateActiveRun", () => {
  it("keeps a v1 run's elapsed time across a reload", () => {
    // The bug this schema bump exists for: performance.now() restarts at zero
    // on reload, so the old record read 00.00 sixty seconds into a live run and
    // then recorded that as the official time.
    const migrated = migrate();
    expect(migrated.v).toBe(ACTIVE_RUN_VERSION);
    expect(migrated.startedAt).toBe(START);
    expect(computeElapsedMs(migrated, at(60_000))).toBe(60_000);
  });

  it("converts completed pauses onto the epoch timeline", () => {
    const migrated = migrate({ pauses: [{ pausedAt: 11_000, resumedAt: 21_000 }] });
    expect(migrated.pauses).toEqual([paused(10_000, 20_000)]);
    expect(computeElapsedMs(migrated, at(60_000))).toBe(50_000);
  });

  it("keeps an open pause open, so a reload mid-pause stays paused", () => {
    const migrated = migrate({ status: "paused", pauses: [{ pausedAt: 31_000, resumedAt: null }] });
    expect(migrated.pauses[0].resumedAt).toBeNull();
    expect(computeElapsedMs(migrated, at(60_000))).toBe(30_000);
    expect(computeElapsedMs(migrated, at(70_000))).toBe(30_000);
  });

  it("preserves a finished run's recorded time exactly", () => {
    const migrated = migrate({
      status: "finished",
      finishedAtPerf: 46_000,
      finishedAtIso: "2026-07-28T12:00:45.000Z",
    });
    expect(migrated.finishedAt).toBe(at(45_000));
    expect(migrated.finishedAtIso).toBe("2026-07-28T12:00:45.000Z");
    expect(computeElapsedMs(migrated, at(999_000))).toBe(45_000);
  });

  it("falls back to finishedAtIso when the perf anchor is missing", () => {
    const migrated = migrate({ status: "finished", finishedAtIso: "2026-07-28T12:00:45.000Z" });
    expect(migrated.finishedAt).toBe(at(45_000));
  });

  it("is a no-op on a record that is already current", () => {
    const run = makeRun({ pauses: [paused(1_000, null)] });
    expect(migrateActiveRun(run)).toEqual(run);
  });

  const { startedAtPerf: _drop, ...noAnchor } = makeLegacyRun();
  // prettier-ignore
  it.each([
    // Without startedAtIso there is nothing to anchor the perf timeline to, and
    // a guessed start is worse than no clock at all.
    ["a v1 record whose start instant cannot be read", makeLegacyRun({ startedAtIso: "not a date" })],
    ["a v1 record with no perf anchor", noAnchor],
    // Only a newer build could have written it. Guessing at its clock is worse
    // than showing nothing; the record itself is left in storage for that build.
    ["a version it has never heard of", { ...makeRun(), v: 99 }],
    // Junk is refused rather than thrown on.
    ["null", null],
    ["a string", "nope"],
    ["an empty object", {}],
    ["a start that is not a number", { ...makeRun(), startedAt: "soon" }],
  ])("refuses %s", (_, record) => {
    expect(migrateActiveRun(record)).toBeNull();
  });
});

describe("persistence", () => {
  // Each test needs its own module instance: active-run caches the opened
  // database in a module-level promise, and fake-indexeddb is reset per test.
  async function freshModule() {
    vi.resetModules();
    const { resetIndexedDB } = await import("@/test/idb");
    resetIndexedDB();
    return import("./active-run");
  }

  /** A fresh module on a phone that has lost IndexedDB, as private mode can. */
  async function withoutIndexedDB() {
    vi.resetModules();
    vi.stubGlobal("indexedDB", {
      open: () => {
        throw new Error("IndexedDB is disabled");
      },
    });
    return import("./active-run");
  }

  const mirrored = () => JSON.parse(window.localStorage.getItem("wwbh-active-run") ?? "null");
  const mirror = (record: unknown) =>
    window.localStorage.setItem("wwbh-active-run", JSON.stringify(record));

  /** A loaded v1 record, brought up to the current version with its clock intact. */
  function expectMigrated(loaded: ActiveRun | null) {
    expect(loaded?.v).toBe(ACTIVE_RUN_VERSION);
    expect(loaded && computeElapsedMs(loaded, at(60_000))).toBe(60_000);
  }

  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("round-trips a run through IndexedDB, and mirrors it into localStorage", async () => {
    const mod = await freshModule();
    const run = makeRun({ splits: [], penalties: [] });
    await mod.saveActiveRun(run);
    expect(await mod.loadActiveRun()).toEqual(run);
    expect(mirrored()).toEqual(run);
  });

  it("falls back to the localStorage copy when IndexedDB is unavailable", async () => {
    // A phone in private mode can lose IndexedDB mid-combine. The run has to
    // survive that; it is the only copy of a time that was actually run.
    const run = makeRun({ status: "paused" });
    mirror(run);
    expect(await (await withoutIndexedDB()).loadActiveRun()).toEqual(run);
  });

  it("migrates a v1 record stored in IndexedDB", async () => {
    const mod = await freshModule();
    const { openDB } = await import("idb");
    const db = await openDB("wwbh-combine", 1, {
      upgrade(d) {
        if (!d.objectStoreNames.contains("active-run")) d.createObjectStore("active-run");
      },
    });
    await db.put("active-run", makeLegacyRun(), "current");
    expectMigrated(await mod.loadActiveRun());
  });

  it("migrates a v1 record stored in localStorage", async () => {
    mirror(makeLegacyRun());
    expectMigrated(await (await withoutIndexedDB()).loadActiveRun());
  });

  it("leaves an unreadable record in storage rather than dropping it", async () => {
    // loadActiveRun returning null must never mean "deleted": the record could
    // be the only copy of a run somebody actually did.
    const future = { ...makeRun(), v: 99 };
    mirror(future);
    expect(await (await withoutIndexedDB()).loadActiveRun()).toBeNull();
    expect(mirrored()).toEqual(future);
  });

  it("returns null when neither store has anything", async () => {
    expect(await (await freshModule()).loadActiveRun()).toBeNull();
  });

  it("returns null rather than throwing on corrupt localStorage", async () => {
    window.localStorage.setItem("wwbh-active-run", "{not json");
    expect(await (await withoutIndexedDB()).loadActiveRun()).toBeNull();
  });

  it("clears both stores", async () => {
    const mod = await freshModule();
    await mod.saveActiveRun(makeRun());
    await mod.clearActiveRun();
    expect(await mod.loadActiveRun()).toBeNull();
    expect(window.localStorage.getItem("wwbh-active-run")).toBeNull();
  });

  it("overwrites rather than accumulating runs", async () => {
    const mod = await freshModule();
    await mod.saveActiveRun(makeRun({ clientKey: "first" }));
    await mod.saveActiveRun(makeRun({ clientKey: "second" }));
    expect((await mod.loadActiveRun())?.clientKey).toBe("second");
  });

  it("no-ops on the server, where there is no window", async () => {
    vi.resetModules();
    vi.stubGlobal("window", undefined);
    const mod = await import("./active-run");
    expect(await mod.loadActiveRun()).toBeNull();
    await expect(mod.saveActiveRun(makeRun())).resolves.toBeUndefined();
    await expect(mod.clearActiveRun()).resolves.toBeUndefined();
  });
});
