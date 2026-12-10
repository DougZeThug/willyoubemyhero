// Drives the finish celebration on /live and /tv. Firing on the initial load
// would replay every finish of the day at once; not firing on a new result
// means the room misses the moment.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useFinishWatcher } from "./use-finish-watcher";
import {
  type FixtureParticipant,
  type FixtureRun,
  makeBundle,
  makeParticipant,
  makeRun,
  resetFixtureIds,
} from "@/test/fixtures";

let alice: FixtureParticipant;
let bob: FixtureParticipant;
let aliceRun: FixtureRun;

// Built after the reset, so every test sees the same ids.
beforeEach(() => {
  resetFixtureIds();
  alice = makeParticipant({ participant: { id: "p1", name: "Alice", nickname: null } });
  bob = makeParticipant({ participant: { id: "p2", name: "Bob", nickname: null } });
  aliceRun = makeRun({ participant_id: alice.participant_id, official_time_ms: 50_000 });
});

const good = (runs: FixtureRun[]) => makeBundle({ participants: [alice, bob], runs });
const bobRun = (official_time_ms: number) =>
  makeRun({ participant_id: bob.participant_id, official_time_ms });

function watch(first: ReturnType<typeof makeBundle> | null) {
  const onFinish = vi.fn();
  const hook = renderHook(({ bundle }) => useFinishWatcher(bundle, onFinish), {
    initialProps: { bundle: first },
  });
  return { onFinish, ...hook };
}

describe("useFinishWatcher", () => {
  it("does nothing without a bundle", () => {
    expect(watch(null).onFinish).not.toHaveBeenCalled();
  });

  it("stays quiet on the first bundle, however many finishes it holds", () => {
    // Otherwise opening /live mid-event fires a celebration per finished run.
    expect(watch(good([aliceRun, bobRun(60_000)])).onFinish).not.toHaveBeenCalled();
  });

  it.each([
    ["the gap behind the leader for a run that appears after the first render", 62_500, 12_500],
    ["a zero gap when the new run takes the lead", 40_000, 0],
  ])("fires once with %s", (_, time, deltaMs) => {
    const { onFinish, rerender } = watch(good([aliceRun]));
    expect(onFinish).not.toHaveBeenCalled();

    const run = bobRun(time);
    rerender({ bundle: good([aliceRun, run]) });
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith({ runId: run.id, name: "Bob", timeMs: time, deltaMs });
  });

  it("does not re-fire when the same bundle renders again", () => {
    const { onFinish, rerender } = watch(good([]));
    rerender({ bundle: good([aliceRun]) });
    expect(onFinish).toHaveBeenCalledTimes(1);

    // A realtime invalidation refetches and hands back an equivalent bundle.
    rerender({ bundle: good([aliceRun]) });
    rerender({ bundle: good([aliceRun]) });
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it("ignores unofficial runs", () => {
    const { onFinish, rerender } = watch(good([]));
    rerender({
      bundle: good([makeRun({ participant_id: alice.participant_id, is_official: false })]),
    });
    expect(onFinish).not.toHaveBeenCalled();
  });

  it("falls back to a generic name for a run with no matching participant", () => {
    const { onFinish, rerender } = watch(good([]));
    const orphan = makeRun({ participant_id: "unknown", official_time_ms: 1_000 });
    rerender({ bundle: good([orphan]) });
    expect(onFinish).toHaveBeenCalledWith({
      runId: orphan.id,
      name: "Athlete",
      timeMs: 1_000,
      deltaMs: 0,
    });
  });

  it("fires for each of several new runs at once", () => {
    const { onFinish, rerender } = watch(good([]));
    rerender({ bundle: good([aliceRun, bobRun(60_000)]) });
    expect(onFinish).toHaveBeenCalledTimes(2);
  });

  describe("when the runs read has failed", () => {
    // A failed read is an empty list in the bundle, with the table named in
    // `failed`. Seeded from, it would leave "seen" empty and the next good bundle
    // would celebrate every old finish at once.
    const degraded = () => makeBundle({ participants: [alice, bob], runs: [], failed: ["runs"] });

    it("does not replay old finishes when the first bundle was degraded", () => {
      const { onFinish, rerender } = watch(degraded());
      rerender({ bundle: good([aliceRun]) });
      expect(onFinish).not.toHaveBeenCalled();
    });

    it("does not refire a known finish after a degraded refetch in between", () => {
      const { onFinish, rerender } = watch(good([aliceRun]));
      rerender({ bundle: degraded() });
      rerender({ bundle: good([aliceRun]) });
      expect(onFinish).not.toHaveBeenCalled();
    });

    it("still fires once for a genuinely new run after a degraded start", () => {
      const { onFinish, rerender } = watch(degraded());
      rerender({ bundle: good([aliceRun]) });
      const late = bobRun(62_500);
      rerender({ bundle: good([aliceRun, late]) });
      expect(onFinish).toHaveBeenCalledTimes(1);
      expect(onFinish).toHaveBeenCalledWith(expect.objectContaining({ runId: late.id }));
    });
  });
});
