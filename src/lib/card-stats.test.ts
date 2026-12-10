// Per-station comparison maths behind the card back and the player breakdown.
import { beforeEach, describe, expect, it } from "vitest";
import { bestTimesByParticipant, cardStats, median, stationSplitStats } from "./card-stats";
import {
  makeBundle,
  makeFieldBundle,
  makeParticipant,
  makeRun,
  makeSplit,
  makeStation,
  resetFixtureIds,
} from "@/test/fixtures";

beforeEach(resetFixtureIds);

describe("median", () => {
  it.each([
    ["is null for an empty list", [], null],
    ["is the single value of a one-element list", [42], 42],
    ["takes the middle of an odd-length list", [3, 1, 2], 2],
    ["averages the middle pair of an even-length list", [1, 2, 3, 4], 2.5],
    // [9, 10, 100] sorts to ["10", "100", "9"] under the default comparator.
    ["sorts numerically, not lexicographically", [100, 9, 10], 10],
  ] satisfies [string, number[], number | null][])("%s", (_, values, expected) => {
    const before = [...values];
    expect(median(values)).toBe(expected);
    // And never mutates its input.
    expect(values).toEqual(before);
  });
});

/**
 * One station and a field that ran it in these segment times, the first
 * fastest overall. `ladder(i)` is the i-th runner's row for that station.
 */
function oneStation(segments: (number | null)[]) {
  const station = makeStation();
  const people = segments.map(() => makeParticipant());
  const runs = people.map((person, i) =>
    makeRun({ participant_id: person.participant_id, official_time_ms: (i + 1) * 10_000 }),
  );
  const bundle = makeBundle({
    stations: [station],
    runs,
    splits: runs.map((run, i) =>
      makeSplit({ run_id: run.id, station_id: station.id, segment_time_ms: segments[i] }),
    ),
  });
  const ladder = (i: number) => cardStats(bundle, people[i].participant_id).ladder[0];
  return { station, people, bundle, ladder };
}

describe("bestTimesByParticipant", () => {
  it("is empty when nobody has an official time", () => {
    const p = makeParticipant();
    const bundle = makeBundle({
      runs: [makeRun({ participant_id: p.participant_id, is_official: false })],
    });
    expect(bestTimesByParticipant(bundle).size).toBe(0);
  });

  it("keeps each participant's fastest official run", () => {
    const p = makeParticipant();
    const bundle = makeBundle({
      runs: [
        makeRun({ participant_id: p.participant_id, official_time_ms: 30_000 }),
        makeRun({ participant_id: p.participant_id, official_time_ms: 20_000 }),
        makeRun({ participant_id: p.participant_id, official_time_ms: 40_000 }),
      ],
    });
    const best = bestTimesByParticipant(bundle);
    expect(best.size).toBe(1);
    expect(best.get(p.participant_id)).toBe(20_000);
  });

  it("skips runs with no recorded time", () => {
    const p = makeParticipant();
    const bundle = makeBundle({
      runs: [
        makeRun({ participant_id: p.participant_id, official_time_ms: null }),
        makeRun({ participant_id: p.participant_id, official_time_ms: 25_000 }),
      ],
    });
    expect(bestTimesByParticipant(bundle).get(p.participant_id)).toBe(25_000);
  });
});

describe("cardStats", () => {
  it("returns the empty shape without a bundle or without a participant", () => {
    const empty = { bestRun: null, ladder: [], rank: null, fieldSize: 0 };
    expect(cardStats(null, "someone")).toEqual(empty);
    expect(cardStats(makeFieldBundle().bundle, null)).toEqual(empty);
  });

  it("ranks the fastest participant first", () => {
    const { bundle, alice } = makeFieldBundle();
    const stats = cardStats(bundle, alice.participant_id);
    expect(stats.rank).toBe(1);
    expect(stats.fieldSize).toBe(4);
    expect(stats.bestRun?.official_time_ms).toBe(50_000);
  });

  it("ranks by how many people are strictly faster", () => {
    const { bundle, carol } = makeFieldBundle();
    expect(cardStats(bundle, carol.participant_id).rank).toBe(4);
  });

  it("gives tied times the same rank", () => {
    const a = makeParticipant();
    const b = makeParticipant();
    const c = makeParticipant();
    const bundle = makeBundle({
      runs: [
        makeRun({ participant_id: a.participant_id, official_time_ms: 10_000 }),
        makeRun({ participant_id: b.participant_id, official_time_ms: 10_000 }),
        makeRun({ participant_id: c.participant_id, official_time_ms: 20_000 }),
      ],
    });
    expect(cardStats(bundle, a.participant_id).rank).toBe(1);
    expect(cardStats(bundle, b.participant_id).rank).toBe(1);
    expect(cardStats(bundle, c.participant_id).rank).toBe(3);
  });

  it("has no rank and no best run for someone who never ran", () => {
    const { bundle, dave } = makeFieldBundle();
    const stats = cardStats(bundle, dave.participant_id);
    expect(stats.rank).toBeNull();
    expect(stats.bestRun).toBeNull();
    // The ladder still lists every station, just with no times of their own, so
    // no delta and no place either.
    expect(stats.ladder).toHaveLength(2);
    expect(stats.ladder.every((row) => row.ms === null)).toBe(true);
    expect(stats.ladder[0].deltaMs).toBeNull();
    expect(stats.ladder[0].place).toBeNull();
  });

  it("uses the participant's best run, not their most recent", () => {
    const p = makeParticipant();
    const other = makeParticipant();
    const bundle = makeBundle({
      runs: [
        makeRun({ participant_id: p.participant_id, official_time_ms: 90_000 }),
        makeRun({ participant_id: p.participant_id, official_time_ms: 30_000 }),
        makeRun({ participant_id: other.participant_id, official_time_ms: 60_000 }),
      ],
    });
    const stats = cardStats(bundle, p.participant_id);
    expect(stats.bestRun?.official_time_ms).toBe(30_000);
    expect(stats.rank).toBe(1);
  });

  describe("ladder", () => {
    it("follows station_order, not insertion order", () => {
      const first = makeStation({ name: "First", station_order: 1 });
      const second = makeStation({ name: "Second", station_order: 2 });
      const third = makeStation({ name: "Third", station_order: 3 });
      const bundle = makeBundle({ stations: [third, first, second] });
      const runner = makeParticipant();
      expect(cardStats(bundle, runner.participant_id).ladder.map((row) => row.label)).toEqual([
        "First",
        "Second",
        "Third",
      ]);
    });

    it("prefers short_name for the label and falls back to name", () => {
      const { bundle, alice } = makeFieldBundle();
      expect(cardStats(bundle, alice.participant_id).ladder.map((row) => row.label)).toEqual([
        "SLED",
        "BEER",
      ]);

      const named = makeStation({ name: "Tyre Flip", short_name: null });
      const solo = makeBundle({ stations: [named] });
      expect(cardStats(solo, alice.participant_id).ladder[0].label).toBe("Tyre Flip");
    });

    it("reports each split's delta from the median, and its place in the field", () => {
      const { ladder } = oneStation([1_000, 2_000, 3_000]);
      // Median of [1000, 2000, 3000] is 2000.
      expect([0, 1, 2].map((i) => ladder(i).deltaMs)).toEqual([-1_000, 0, 1_000]);
      expect([0, 1, 2].map((i) => ladder(i).place)).toEqual([1, 2, 3]);
      expect(ladder(0).fieldCount).toBe(3);
    });

    it("flags the fastest split at a station as best", () => {
      const { bundle, carol, alice } = makeFieldBundle();
      const carolLadder = cardStats(bundle, carol.participant_id).ladder;
      // Carol owns station A (10s vs everyone else's 20s+).
      expect(carolLadder[0].best).toBe(true);
      expect(carolLadder[1].best).toBe(false);
      expect(cardStats(bundle, alice.participant_id).ladder[0].best).toBe(false);
    });

    it("calls a dead heat best for both, and shares the place", () => {
      const { ladder } = oneStation([5_000, 5_000]);
      expect([ladder(0), ladder(1)]).toMatchObject([
        { best: true, place: 1 },
        { best: true, place: 1 },
      ]);
    });

    it("does not let a participant's re-run skew the field median", () => {
      // One participant recording a second, much slower split at a station
      // would otherwise drag the median up and flatter everybody.
      const station = makeStation();
      const a = makeParticipant();
      const b = makeParticipant();
      const c = makeParticipant();
      const aRun = makeRun({ participant_id: a.participant_id, official_time_ms: 10_000 });
      const aRerun = makeRun({ participant_id: a.participant_id, official_time_ms: 99_000 });
      const bRun = makeRun({ participant_id: b.participant_id, official_time_ms: 20_000 });
      const cRun = makeRun({ participant_id: c.participant_id, official_time_ms: 30_000 });
      const bundle = makeBundle({
        stations: [station],
        runs: [aRun, aRerun, bRun, cRun],
        splits: [
          makeSplit({ run_id: aRun.id, station_id: station.id, segment_time_ms: 1_000 }),
          makeSplit({ run_id: aRerun.id, station_id: station.id, segment_time_ms: 90_000 }),
          makeSplit({ run_id: bRun.id, station_id: station.id, segment_time_ms: 2_000 }),
          makeSplit({ run_id: cRun.id, station_id: station.id, segment_time_ms: 3_000 }),
        ],
      });
      // One split per participant: [1000, 2000, 3000] → median 2000, not the
      // [1000, 2000, 3000, 90000] → 2500 a naive pass would produce.
      expect(cardStats(bundle, b.participant_id).ladder[0].deltaMs).toBe(0);
    });

    it("ignores splits with no recorded segment time", () => {
      const row = oneStation([null]).ladder(0);
      expect(row.ms).toBeNull();
      expect(row.deltaMs).toBeNull();
      expect(row.best).toBe(false);
    });
  });
});

describe("stationSplitStats", () => {
  it("is empty without a bundle or without any measured split", () => {
    expect(stationSplitStats(null)).toEqual([]);
    const st = makeStation();
    expect(
      stationSplitStats({
        stations: [st],
        splits: [makeSplit({ station_id: st.id, segment_time_ms: null })],
      }),
    ).toEqual([]);
  });

  it("averages and bests each station, skipping unmeasured splits", () => {
    const a = makeStation({ name: "Sled", station_order: 1 });
    const b = makeStation({ name: "Carry", station_order: 2 });
    const stats = stationSplitStats({
      stations: [a, b],
      splits: [
        makeSplit({ station_id: a.id, segment_time_ms: 10_000 }),
        makeSplit({ station_id: a.id, segment_time_ms: 20_000 }),
        makeSplit({ station_id: a.id, segment_time_ms: null }),
      ],
    });
    // Carry has no measured split, so it is absent rather than a 0.00s bar.
    expect(stats).toEqual([{ name: "Sled", avgSec: 15, bestSec: 10 }]);
  });

  it("keeps two stations that share a name apart", () => {
    const a = makeStation({ name: "Sled" });
    const b = makeStation({ name: "Sled" });
    const stats = stationSplitStats({
      stations: [a, b],
      splits: [
        makeSplit({ station_id: a.id, segment_time_ms: 10_000 }),
        makeSplit({ station_id: b.id, segment_time_ms: 30_000 }),
      ],
    });
    expect(stats.map((row) => row.bestSec)).toEqual([10, 30]);
  });
});
