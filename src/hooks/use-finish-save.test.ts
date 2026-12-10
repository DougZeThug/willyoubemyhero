// Saving a finished run. The property that matters most is that a retry sends
// the same time as the first attempt: the server upserts on client_key, so a
// second attempt carrying a recomputed clock would silently rewrite somebody's
// official time.
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACTIVE_RUN_VERSION, type ActiveRun } from "@/lib/active-run";
import type { FinishedRun } from "./use-finish-save";

const saveCompletedRun = vi.fn();

vi.mock("@/lib/admin-write.functions", () => ({
  saveCompletedRun: (...args: unknown[]) => saveCompletedRun(...args),
}));

// useServerFn only exists to bind a server function to the router; in a test the
// function itself is already callable.
vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useServerFn: (fn: unknown) => fn };
});

const EVENT_ID = "event-1";
const START = Date.parse("2026-07-28T12:00:00.000Z");

function makeFinished(over: Partial<FinishedRun> = {}): FinishedRun {
  return {
    v: ACTIVE_RUN_VERSION,
    clientKey: "ck-run",
    eventId: EVENT_ID,
    participantId: "participant-1",
    startedAtIso: "2026-07-28T12:00:00.000Z",
    startedAt: START,
    status: "finished" as const,
    finishedAt: START + 45_000,
    finishedAtIso: "2026-07-28T12:00:45.000Z",
    pauses: [],
    splits: [],
    penalties: [],
    ...over,
  };
}

function makeRunning(over: Partial<ActiveRun> = {}): ActiveRun {
  const { finishedAt: _a, finishedAtIso: _b, ...rest } = makeFinished();
  return { ...rest, status: "running", ...over };
}

beforeEach(() => {
  saveCompletedRun.mockReset().mockResolvedValue({ runId: "run-1" });
});

/** Runs one of the hook's actions to the end, inside act. */
const call = (action: () => Promise<void>) =>
  act(async () => {
    await action();
  });

/**
 * Holds the next save open. `begin` starts an action without waiting for it;
 * `answer` / `fail` settle the held request and let that action finish.
 */
function hold(once = false) {
  let resolve!: (value: unknown) => void;
  let reject!: (error: unknown) => void;
  const request = new Promise((done, refuse) => {
    resolve = done;
    reject = refuse;
  });
  if (once) saveCompletedRun.mockReturnValueOnce(request);
  else saveCompletedRun.mockReturnValue(request);
  let pending: Promise<void> = Promise.resolve();
  const settle = (how: () => void) =>
    act(async () => {
      how();
      await pending;
    });
  return {
    begin(action: () => Promise<void>) {
      act(() => {
        pending = action();
      });
    },
    answer: (value: unknown = { runId: "run-1" }) => settle(() => resolve(value)),
    fail: (error: unknown) => settle(() => reject(error)),
  };
}

describe("buildFinishPayload", () => {
  it("takes the recorded time from the run, not from the clock", async () => {
    const { buildFinishPayload } = await import("./use-finish-save");
    const run = makeFinished();
    const first = buildFinishPayload(run);
    vi.setSystemTime(new Date(START + 10 * 60_000));
    const later = buildFinishPayload(run);
    vi.useRealTimers();
    expect(later).toEqual(first);
    expect(first.raw_time_ms).toBe(45_000);
    expect(first.finished_at).toBe("2026-07-28T12:00:45.000Z");
    expect(first.eventId).toBe(EVENT_ID);
  });

  it("subtracts paused time and reports it separately", async () => {
    const { buildFinishPayload } = await import("./use-finish-save");
    const payload = buildFinishPayload(
      makeFinished({ pauses: [{ pausedAt: START + 10_000, resumedAt: START + 20_000 }] }),
    );
    expect(payload.raw_time_ms).toBe(35_000);
    expect(payload.paused_duration_ms).toBe(10_000);
  });

  it("carries every split and penalty with its own idempotency key", async () => {
    const { buildFinishPayload } = await import("./use-finish-save");
    const payload = buildFinishPayload(
      makeFinished({
        splits: [
          {
            clientKey: "ck-split",
            stationId: "st-1",
            cumulative_time_ms: 20_000,
            segment_time_ms: 20_000,
            recorded_at: "2026-07-28T12:00:20.000Z",
          },
        ],
        penalties: [{ clientKey: "ck-pen", stationId: "st-1", penalty_ms: 5_000, reason: "Cone" }],
      }),
    );
    expect(payload.splits).toEqual([
      {
        stationId: "st-1",
        cumulative_time_ms: 20_000,
        segment_time_ms: 20_000,
        clientKey: "ck-split",
        recorded_at: "2026-07-28T12:00:20.000Z",
      },
    ]);
    expect(payload.penalties).toEqual([
      { stationId: "st-1", penalty_ms: 5_000, reason: "Cone", clientKey: "ck-pen" },
    ]);
  });
});

describe("asFinishedRun", () => {
  it("accepts a stopped run and refuses everything else", async () => {
    const { asFinishedRun } = await import("./use-finish-save");
    const run = makeFinished();
    expect(asFinishedRun(run)).toBe(run);
    expect(asFinishedRun(null)).toBeNull();
    expect(asFinishedRun({ ...run, status: "running" })).toBeNull();
    // Without a finish anchor there is no time to re-send, so there is nothing
    // safe to retry — the console offers Discard only.
    expect(asFinishedRun({ ...run, finishedAt: undefined })).toBeNull();
    expect(asFinishedRun({ ...run, finishedAtIso: undefined })).toBeNull();
  });
});

describe("useFinishSave", () => {
  async function setup(onSaved = vi.fn()) {
    const onDraft = vi.fn();
    const { useFinishSave } = await import("./use-finish-save");
    const view = renderHook(() => useFinishSave({ onDraft, onSaved }));
    return { ...view, onSaved, onDraft };
  }

  it("walks idle → saving → idle and reports the run saved", async () => {
    const save = hold();
    const { result, onSaved } = await setup();

    expect(result.current.state).toBe("idle");
    save.begin(() => result.current.retry(makeFinished()));
    await waitFor(() => expect(result.current.state).toBe("saving"));
    await save.answer();
    expect(result.current.state).toBe("idle");
    expect(result.current.error).toBeNull();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("keeps the run and surfaces the reason when the save throws, until reset", async () => {
    saveCompletedRun.mockRejectedValue(new Error("Admin PIN required"));
    const { result, onSaved } = await setup();

    await call(() => result.current.retry(makeFinished()));
    expect(result.current.state).toBe("failed");
    expect(result.current.error).toMatch(/admin session expired/i);
    // The console clears local storage from onSaved, so it must not fire: this
    // is the only copy of the run left.
    expect(onSaved).not.toHaveBeenCalled();

    // Until reset clears the failure.
    act(() => result.current.reset());
    expect(result.current.state).toBe("idle");
    expect(result.current.error).toBeNull();
  });

  it("retries with a payload identical to the failed attempt", async () => {
    saveCompletedRun.mockRejectedValueOnce(new Error("offline"));
    const { result } = await setup();
    const run = makeFinished();

    await call(() => result.current.retry(run));
    expect(result.current.state).toBe("failed");

    saveCompletedRun.mockResolvedValueOnce({ runId: "run-1" });
    await call(() => result.current.retry(run));
    expect(result.current.state).toBe("idle");
    expect(saveCompletedRun).toHaveBeenCalledTimes(2);
    expect(saveCompletedRun.mock.calls[1][0]).toEqual(saveCompletedRun.mock.calls[0][0]);
  });

  it("ignores a second tap while a save is in flight", async () => {
    const save = hold();
    const { result } = await setup();
    const run = makeFinished();

    save.begin(() => result.current.retry(run));
    await call(() => result.current.retry(run));
    expect(saveCompletedRun).toHaveBeenCalledTimes(1);
    await save.answer();
  });

  it("stops the clock once, however many times Finish is tapped", async () => {
    // The bug this guards: two taps in one tick both hold the pre-finish run,
    // because React state has not committed between them. Each would stamp its
    // own finish time and race the other into the recovery record, and a Retry
    // after a partly written save would then send the loser's time under the
    // winner's client_key — quietly rewriting the official result.
    const save = hold();
    const { result, onDraft } = await setup();
    const running = makeRunning();

    save.begin(() => result.current.finish(running));
    await call(() => result.current.finish(running));

    // onDraft is called synchronously, before the record is written to this
    // phone; the request itself waits on that write.
    expect(onDraft).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(saveCompletedRun).toHaveBeenCalledTimes(1));
    await save.answer();
  });

  it("refuses to finish a run that has already stopped", async () => {
    const { result, onDraft } = await setup();
    await call(() => result.current.finish(makeFinished()));
    expect(onDraft).not.toHaveBeenCalled();
    expect(saveCompletedRun).not.toHaveBeenCalled();
  });

  it("hands the console the stopped record before the network sees it", async () => {
    // The console persists what it is given, so a save that throws still leaves
    // the run on the phone.
    saveCompletedRun.mockRejectedValue(new Error("offline"));
    const { result, onDraft } = await setup();
    await call(() => result.current.finish(makeRunning()));
    const draft = onDraft.mock.calls[0][0];
    expect(draft.status).toBe("finished");
    expect(draft.finishedAt).toBeTypeOf("number");
    expect(Date.parse(draft.finishedAtIso)).toBe(draft.finishedAt);
    expect(result.current.state).toBe("failed");
  });

  it("retries a failed finish with the time it was given, not a fresh one", async () => {
    saveCompletedRun.mockRejectedValueOnce(new Error("offline"));
    const { result, onDraft } = await setup();
    await call(() => result.current.finish(makeRunning()));
    expect(result.current.state).toBe("failed");

    saveCompletedRun.mockResolvedValueOnce({ runId: "run-1" });
    await call(() => result.current.retry(onDraft.mock.calls[0][0]));
    expect(saveCompletedRun.mock.calls[1][0]).toEqual(saveCompletedRun.mock.calls[0][0]);
  });

  it("saves against the event the run was actually run at", async () => {
    // A recovered run outlives the page that produced it. Taking the event from
    // whatever happens to be active when Retry is tapped would file an archived
    // event's time against the new one, and would disable recovery outright in
    // the window where no event is active at all.
    const { result } = await setup();
    await call(() => result.current.retry(makeFinished({ eventId: "event-from-last-year" })));
    expect(saveCompletedRun.mock.calls[0][0].data.eventId).toBe("event-from-last-year");
  });

  it("reports the run saved even if the caller's cleanup throws", async () => {
    // The row is written by that point; calling it unsaved would invite a retry
    // for a run that is already in the league.
    const onSaved = vi.fn().mockRejectedValue(new Error("IndexedDB is gone"));
    const { result } = await setup(onSaved);
    await call(() => result.current.retry(makeFinished()).catch(() => undefined));
    expect(result.current.state).toBe("idle");
  });

  it("does not report a save the run was thrown away during", async () => {
    // The console's onSaved clears the ACTIVE run — from IndexedDB and from
    // React — so an abandoned save calling it destroys whichever run has since
    // replaced the one it belonged to. reset() is how cancelRun says the run is
    // gone; the answer must not come back after it.
    const save = hold();
    const { result, onSaved } = await setup();

    save.begin(() => result.current.finish(makeRunning()));
    // The request waits on the record being written to this phone, so let it
    // actually leave before throwing the run away.
    await waitFor(() => expect(saveCompletedRun).toHaveBeenCalledTimes(1));
    act(() => result.current.reset());
    await save.answer();

    expect(onSaved).not.toHaveBeenCalled();
    expect(result.current.state).toBe("idle");
  });

  it("does not raise a failure against the run that replaced it either", async () => {
    const save = hold();
    const { result } = await setup();

    save.begin(() => result.current.finish(makeRunning()));
    await waitFor(() => expect(saveCompletedRun).toHaveBeenCalledTimes(1));
    act(() => result.current.reset());
    await save.fail(new Error("offline"));

    // "Finished — not saved" over a timer that is running is a lie about a run
    // nobody is holding any more.
    expect(result.current.state).toBe("idle");
    expect(result.current.error).toBeNull();
  });

  it("lets the next athlete finish while the abandoned save is still out", async () => {
    // reset() cleared the visible state but not the in-flight latch, so Finish
    // on the next run was an enabled button that early-returned and did
    // nothing until the old request happened to come back.
    const save = hold(true);
    const { result } = await setup();

    save.begin(() => result.current.finish(makeRunning()));
    await waitFor(() => expect(saveCompletedRun).toHaveBeenCalledTimes(1));

    act(() => result.current.reset());
    saveCompletedRun.mockResolvedValue({ runId: "run-2" });
    await call(() => result.current.finish(makeRunning({ clientKey: "ck-next" })));

    expect(saveCompletedRun).toHaveBeenCalledTimes(2);
    expect(saveCompletedRun.mock.calls[1]?.[0]?.data).toMatchObject({ clientKey: "ck-next" });

    // And the straggler still must not report anything.
    await save.answer();
  });
});
