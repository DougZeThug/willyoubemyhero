// A save still out when the commissioner moves on. Separate from use-run-console.test.tsx, which
// mocks useFinishSave away; here the real hook and IndexedDB run, with only the network stubbed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createQueryWrapper } from "@/test/query";
import { makeBundle, makeParticipant, resetFixtureIds, uuid } from "@/test/fixtures";

const saveCompletedRun = vi.hoisted(() => vi.fn());
const setParticipantStatus = vi.hoisted(() => vi.fn());
const resetParticipantRuns = vi.hoisted(() => vi.fn());
const takeOffClock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/admin-write.functions", () => ({
  saveCompletedRun: (...args: unknown[]) => saveCompletedRun(...args),
  setParticipantStatus: (...args: unknown[]) => setParticipantStatus(...args),
  resetParticipantRuns: (...args: unknown[]) => resetParticipantRuns(...args),
  takeOffClock: (...args: unknown[]) => takeOffClock(...args),
}));

vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) => fn,
}));

const toastError = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError, success: toastSuccess } }));

const useEventBundle = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-event-bundle", () => ({ useEventBundle }));

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";

/** A deferred stand-in for the save request, released by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("cancelling a run while its save is still out", () => {
  /** A fresh module graph per test: active-run caches its database, so reset, swap the factory and
   * re-import everything downstream (as active-run.test.ts does). */
  async function freshConsole(participants: ReturnType<typeof makeParticipant>[]) {
    vi.resetModules();
    const { resetIndexedDB } = await import("@/test/idb");
    resetIndexedDB();
    const activeRun = await import("@/lib/active-run");
    const { useRunConsole } = await import("./use-run-console");

    useEventBundle.mockReturnValue({
      event: { id: EVENT_ID, name: "Draft Combine", year: 2026, active: true },
      bundle: makeBundle({ participants, stations: [] }),
      loading: false,
      error: null,
      failedTables: [],
      realtimeDegraded: false,
      refetch: vi.fn(),
    });

    const { wrapper } = createQueryWrapper();
    return { ...renderHook(() => useRunConsole(), { wrapper }), activeRun };
  }

  function athlete(name: string) {
    return makeParticipant({
      participation_status: "waiting",
      participant: { id: uuid(), name, nickname: null },
    });
  }

  beforeEach(() => {
    resetFixtureIds();
    saveCompletedRun.mockReset().mockResolvedValue({ runId: "run-1" });
    setParticipantStatus.mockReset().mockResolvedValue({ ok: true });
    resetParticipantRuns.mockReset().mockResolvedValue({ clearedRuns: 1 });
    takeOffClock.mockReset().mockResolvedValue({ ok: true, cleared: true });
    toastError.mockReset();
    toastSuccess.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not let the abandoned save wipe the athlete who replaced them", async () => {
    // The bug: reset() left the request running, and its onSaved cleared the next athlete's live
    // timer.
    const alice = athlete("Alice");
    const bob = athlete("Bob");
    const save = deferred<{ runId: string }>();
    saveCompletedRun.mockReturnValue(save.promise);

    const { result, activeRun } = await freshConsole([alice, bob]);

    await act(async () => {
      await result.current.startRun(alice.participant_id);
    });
    // Not awaited: the request is deliberately still out, which is the point.
    let saving!: Promise<void>;
    act(() => {
      saving = result.current.finishRun();
    });
    await waitFor(() => expect(saveCompletedRun).toHaveBeenCalledTimes(1));

    // Reset timer, then straight on to the next athlete.
    await act(async () => {
      await result.current.cancelRun();
    });
    await act(async () => {
      await result.current.startRun(bob.participant_id);
    });
    expect(result.current.run?.participantId).toBe(bob.participant_id);

    await act(async () => {
      save.resolve({ runId: "run-1" });
      await saving;
    });

    expect(result.current.run?.participantId).toBe(bob.participant_id);
    expect(await activeRun.loadActiveRun()).toMatchObject({
      participantId: bob.participant_id,
    });
    expect(toastSuccess).not.toHaveBeenCalledWith("Run saved");
  });

  it("lets the next athlete's Finish reach the server", async () => {
    // reset() left the in-flight latch set, so the next Finish did nothing.
    const alice = athlete("Alice");
    const bob = athlete("Bob");
    const save = deferred<{ runId: string }>();
    saveCompletedRun.mockReturnValue(save.promise);

    const { result } = await freshConsole([alice, bob]);

    await act(async () => {
      await result.current.startRun(alice.participant_id);
    });
    let saving!: Promise<void>;
    act(() => {
      saving = result.current.finishRun();
    });
    await waitFor(() => expect(saveCompletedRun).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.cancelRun();
    });
    saveCompletedRun.mockResolvedValue({ runId: "run-2" });
    await act(async () => {
      await result.current.startRun(bob.participant_id);
    });
    await act(async () => {
      await result.current.finishRun();
    });

    await waitFor(() => expect(saveCompletedRun).toHaveBeenCalledTimes(2));
    expect(saveCompletedRun.mock.calls[1]?.[0]?.data).toMatchObject({
      participantId: bob.participant_id,
    });

    await act(async () => {
      save.resolve({ runId: "run-1" });
      await saving;
    });
  });
});
