// The one place an admin drives the live timer. The dangerous state is the
// selected participant id: a realtime roster update can remove that athlete
// while the picker still holds their id, and starting a run against a ghost row
// used to crash inside a silent catch and leave an orphaned local timer.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createQueryWrapper } from "@/test/query";
import { makeBundle, makeParticipant, resetFixtureIds, uuid } from "@/test/fixtures";
import type { FixtureParticipant } from "@/test/fixtures";
import { OUT_OF_FIELD_MESSAGE } from "@/lib/current-athlete";
import { ACTIVE_RUN_VERSION } from "@/lib/active-run";

const setParticipantStatus = vi.hoisted(() => vi.fn());
const resetParticipantRuns = vi.hoisted(() => vi.fn());
const takeOffClock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/admin-write.functions", () => ({
  setParticipantStatus: (...args: unknown[]) => setParticipantStatus(...args),
  resetParticipantRuns: (...args: unknown[]) => resetParticipantRuns(...args),
  takeOffClock: (...args: unknown[]) => takeOffClock(...args),
}));

const useServerFn = vi.hoisted(() => vi.fn((fn: unknown) => fn));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn,
}));

const toastError = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: { error: toastError, success: toastSuccess },
}));

const loadActiveRun = vi.hoisted(() => vi.fn());
const saveActiveRun = vi.hoisted(() => vi.fn());
const clearActiveRun = vi.hoisted(() => vi.fn());
vi.mock("@/lib/active-run", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/active-run")>()),
  loadActiveRun,
  saveActiveRun,
  clearActiveRun,
}));

const newClientKey = vi.hoisted(() => vi.fn(() => "ck-test"));
vi.mock("@/lib/format", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/format")>()),
  newClientKey,
}));

const useEventBundle = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-event-bundle", () => ({ useEventBundle }));

const finish = vi.hoisted(() => vi.fn());
const retry = vi.hoisted(() => vi.fn());
const reset = vi.hoisted(() => vi.fn());
const asFinishedRun = vi.hoisted(() => vi.fn(() => null));
vi.mock("@/hooks/use-finish-save", () => ({
  asFinishedRun,
  useFinishSave: () => ({ state: "idle", error: null, finish, retry, reset }),
}));

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";

function setupBundle(participants: ReturnType<typeof makeParticipant>[]) {
  return {
    event: { id: EVENT_ID, name: "Draft Combine", year: 2026, active: true },
    bundle: makeBundle({ participants, stations: [] }),
    loading: false,
    error: null,
    failedTables: [],
    realtimeDegraded: false,
    refetch: vi.fn(),
  };
}

beforeEach(() => {
  resetFixtureIds();
  setParticipantStatus.mockReset().mockResolvedValue({ ok: true });
  resetParticipantRuns.mockReset().mockResolvedValue({ clearedRuns: 1 });
  takeOffClock.mockReset().mockResolvedValue({ ok: true, cleared: true });
  loadActiveRun.mockReset().mockResolvedValue(null);
  saveActiveRun.mockReset().mockResolvedValue(undefined);
  clearActiveRun.mockReset().mockResolvedValue(undefined);
  finish.mockReset().mockResolvedValue(undefined);
  retry.mockReset().mockResolvedValue(undefined);
  reset.mockReset();
  toastError.mockReset();
  toastSuccess.mockReset();
  asFinishedRun.mockReset().mockReturnValue(null);
});

type Athlete = ReturnType<typeof makeParticipant>;
type Console = Awaited<ReturnType<typeof mount>>["result"];

/** An athlete on the roster, by name, with whatever roster fields the case needs. */
const athlete = (name: string, over: Partial<FixtureParticipant> = {}) =>
  makeParticipant({ participant: { id: uuid(), name, nickname: null }, ...over });

function station(over: Record<string, unknown> = {}) {
  return {
    id: uuid(),
    event_id: EVENT_ID,
    name: "Sled",
    short_name: null,
    station_order: 1,
    active: true,
    split_enabled: true,
    penalty_amount_ms: 0,
    ...over,
  };
}

async function mount(participants: Athlete[], stations: ReturnType<typeof station>[] = []) {
  useEventBundle.mockReturnValue({
    ...setupBundle(participants),
    bundle: makeBundle({ participants, stations }),
  });
  const { useRunConsole } = await import("./use-run-console");
  const { wrapper } = createQueryWrapper();
  return renderHook(() => useRunConsole(), { wrapper });
}

/** Pick an athlete (when given one), then tap Start. */
async function start(result: Console, picked?: Athlete, handed?: Athlete) {
  if (picked) act(() => result.current.setSelected(picked.participant_id));
  await act(async () => {
    await result.current.startRun(handed?.participant_id);
  });
}

const statusWrite = (a: Athlete, status = "running") => ({
  data: { eventId: EVENT_ID, eventParticipantId: a.id, status },
});
const offClock = (a: Athlete) => ({ data: { eventId: EVENT_ID, eventParticipantId: a.id } });
const statusesWritten = () =>
  setParticipantStatus.mock.calls.map((c: unknown[]) => (c[0] as { data: { status: string } }).data.status); // prettier-ignore

describe("useRunConsole", () => {
  it("starts a run and tells the server the athlete is running", async () => {
    const alice = athlete("Alice");
    const { result } = await mount([alice]);
    await start(result, alice);

    expect(result.current.run?.participantId).toBe(alice.participant_id);
    // startRun saves explicitly, then the run-change effect saves the same record again.
    expect(saveActiveRun).toHaveBeenCalledTimes(2);
    expect(setParticipantStatus).toHaveBeenCalledTimes(1);
    expect(setParticipantStatus).toHaveBeenCalledWith(statusWrite(alice));
  });

  it("starts the athlete it is handed, with nothing picked", async () => {
    // Live's bar never writes its default to the selection — it shows whoever is
    // next and hands that athlete over on the tap. Reading the selection alone
    // meant the common case, one tap on Start, wrote no run at all.
    const alice = athlete("Alice");
    const { result } = await mount([alice]);
    expect(result.current.selectedParticipantId).toBe("");
    await start(result, undefined, alice);

    expect(result.current.run?.participantId).toBe(alice.participant_id);
    expect(setParticipantStatus).toHaveBeenCalledWith(statusWrite(alice));
  });

  it("prefers the athlete it is handed over the one already picked", async () => {
    // The bar passes whatever its picker is showing, which IS the selection once
    // the commissioner has touched it — but if the two ever disagree, the one the
    // person is looking at wins.
    const [alice, bob] = [athlete("Alice"), athlete("Bob")];
    const { result } = await mount([alice, bob]);
    await start(result, alice, bob);
    expect(result.current.run?.participantId).toBe(bob.participant_id);
  });

  it("drops the selection when its athlete leaves the roster, so Start does nothing", async () => {
    // A realtime update removes Alice while the picker still holds her id.
    // Starting a run against that ghost row used to crash inside a silent catch
    // and leave an orphaned local timer.
    const [alice, bob] = [athlete("Alice"), athlete("Bob")];
    const { result, rerender } = await mount([alice, bob]);
    act(() => result.current.setSelected(alice.participant_id));
    expect(result.current.selectedParticipantId).toBe(alice.participant_id);

    useEventBundle.mockReturnValue(setupBundle([bob]));
    rerender();
    await waitFor(() => expect(result.current.selectedParticipantId).toBe(""));

    await start(result);
    expect(result.current.run).toBeNull();
    expect(saveActiveRun).not.toHaveBeenCalled();
    expect(setParticipantStatus).not.toHaveBeenCalled();
  });

  it("refuses to start an athlete who was scratched out from under the selection", async () => {
    // A scratch keeps the roster row, so the effect above never fires and the
    // selection stays pointing at them. Starting writes "running", which
    // un-scratches them and puts them back on the crowd clock — from a button
    // whose own card had already stopped listing them.
    const [alice, bob] = [athlete("Alice"), athlete("Bob")];
    const { result, rerender } = await mount([alice, bob]);
    act(() => result.current.setSelected(alice.participant_id));

    useEventBundle.mockReturnValue(setupBundle([{ ...alice, participation_status: "scratched" }, bob])); // prettier-ignore
    rerender();
    await start(result);

    expect(toastError).toHaveBeenCalledWith("That athlete is out of the field.");
    expect(result.current.selectedParticipantId).toBe("");
    expect(result.current.run).toBeNull();
    expect(saveActiveRun).not.toHaveBeenCalled();
    expect(setParticipantStatus).not.toHaveBeenCalled();
  });

  it.each(["finished", "dq", "dnp", "absent"])(
    "refuses to start a %s athlete named outright",
    async (status) => {
      // Live's bar passes the athlete explicitly rather than through the
      // selection, so the guard has to sit in startRun itself.
      const alice = athlete("Alice", { participation_status: status });
      const { result } = await mount([alice]);
      await start(result, undefined, alice);

      expect(setParticipantStatus).not.toHaveBeenCalled();
      expect(result.current.run).toBeNull();
    },
  );

  it.each([
    // The client check reads THIS device's last bundle, so another phone
    // scratching the athlete in between gets past it and the server refuses. The
    // timer is already running and saved by then — and a run left standing writes
    // the athlete to "finished" when it is finished, undoing the scratch through
    // a door the server guard does not cover.
    ["out of the field", "That athlete is out of the field.", "That athlete is out of the field."],
    // setParticipantStatus has two ways to refuse a start, and only one of them
    // says "out of the field". Deleting the athlete off the roster makes its
    // membership read come back empty, and that sentence used to fall through to
    // the network branch below — leaving a timer running for somebody who no
    // longer exists. The toast is startRun's own pre-flight sentence for the same
    // condition, rather than the server's wording about events, which means
    // nothing on this screen.
    ["no longer on the roster", "That athlete is not part of this event.", "That athlete is no longer on the roster."], // prettier-ignore
  ])("takes the local run back when the server refuses the start: %s", async (_, refusal, said) => {
    const alice = athlete("Alice");
    setParticipantStatus.mockRejectedValue(new Error(refusal));
    const { result } = await mount([alice]);
    await start(result, alice);

    expect(result.current.run).toBeNull();
    expect(clearActiveRun).toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith(said);
  });

  it("keeps the local run when the start write only failed on the network", async () => {
    // The other half of the same branch, and the reason it is a branch at all: a
    // commissioner is standing in a garden with somebody already running, and a
    // blip must not take the timer away.
    const alice = athlete("Alice");
    setParticipantStatus.mockRejectedValue(new Error("Failed to fetch"));
    const { result } = await mount([alice]);
    await start(result, alice);

    expect(result.current.run?.participantId).toBe(alice.participant_id);
    expect(result.current.run?.status).toBe("running");
    expect(clearActiveRun).not.toHaveBeenCalled();
  });

  it("pauses and resumes, records a split only while running, and undoes the last one", async () => {
    const sled = station();
    const alice = athlete("Alice");
    const { result } = await mount([alice], [sled]);
    await start(result, alice);

    act(() => result.current.togglePause());
    expect(result.current.run?.status).toBe("paused");
    act(() => result.current.recordSplit(sled.id));
    expect(result.current.run?.splits).toHaveLength(0);

    act(() => result.current.togglePause());
    expect(result.current.run?.status).toBe("running");
    expect(result.current.run?.pauses[0].resumedAt).toBeTypeOf("number");
    act(() => result.current.recordSplit(sled.id));
    expect(result.current.run?.splits).toHaveLength(1);
    expect(result.current.run?.splits[0].stationId).toBe(sled.id);

    act(() => result.current.undoLastSplit());
    expect(result.current.run?.splits).toHaveLength(0);
  });

  it("will not undo a split or add a penalty on a run that has already finished", async () => {
    // A run stopped but not yet saved — the failed-save window, where the console
    // shows Retry save and Discard and the Stations & Splits list stays on screen
    // underneath them. Retry save re-sends the record as it stands, and the splits
    // go up with `onConflict: "client_key"` — an upsert can add and update but
    // cannot delete a row by absence. So an undo here, after a save that
    // committed the splits and then failed, is dropped on the server while the
    // retry reports "Run saved". The console's Undo button stayed live through
    // that whole window. The penalty chip was disabled on the console and the
    // hook trusted it, which left the guard living in one of the two callers.
    const alice = athlete("Alice");
    loadActiveRun.mockResolvedValue({
      v: ACTIVE_RUN_VERSION,
      clientKey: "ck-run",
      eventId: EVENT_ID,
      participantId: alice.participant_id,
      startedAtIso: "2026-07-28T12:00:00.000Z",
      startedAt: Date.now() - 40_000,
      status: "finished",
      pauses: [],
      splits: [
        { clientKey: "ck-split", stationId: uuid(), cumulative_time_ms: 12_000, segment_time_ms: 12_000, recorded_at: "2026-07-28T12:00:12.000Z" }, // prettier-ignore
      ],
      penalties: [],
      finishedAtIso: "2026-07-28T12:00:40.000Z",
      finishedAt: Date.now(),
    });
    const { result } = await mount([alice]);
    await waitFor(() => expect(result.current.run?.status).toBe("finished"));

    act(() => result.current.undoLastSplit());
    act(() => result.current.addPenalty(null, 5_000, "Course cut"));

    expect(result.current.run?.splits).toHaveLength(1);
    expect(result.current.run?.penalties).toHaveLength(0);
    expect(result.current.finished).toBe(true);
  });

  it("still takes a split back while the run is merely paused", async () => {
    // The guard is `finished`, not "not running": pausing to argue about a
    // split is exactly when somebody wants to take it back.
    const sled = station({ penalty_amount_ms: 2_000 });
    const alice = athlete("Alice");
    const { result } = await mount([alice], [sled]);
    await start(result, alice);
    act(() => result.current.recordSplit(sled.id));
    act(() => result.current.togglePause());

    act(() => result.current.undoLastSplit());
    act(() => result.current.addPenalty(sled.id, 2_000, "Sled penalty"));

    expect(result.current.run?.splits).toHaveLength(0);
    expect(result.current.run?.penalties).toHaveLength(1);
  });

  it("finishes the active run and clears local storage on save", async () => {
    const alice = athlete("Alice");
    const { result } = await mount([alice]);
    await start(result, alice);
    // Simulate useFinishSave calling onSaved after a successful save.
    finish.mockImplementation(async () => {
      await clearActiveRun();
    });
    await act(async () => {
      await result.current.finishRun();
    });

    expect(finish).toHaveBeenCalledTimes(1);
    expect(clearActiveRun).toHaveBeenCalled();
  });

  // Cancel, Discard and Reset timer all land here, and used to write "waiting"
  // through setParticipantStatus — the roster's un-scratch. An athlete scratched
  // while their timer ran was put back in the field by the cancel, ready to be
  // timed again. The only status this console may write is the start's.
  it("cancels the run and takes the athlete off the clock, never through the un-scratch", async () => {
    const alice = athlete("Alice");
    const { result, rerender } = await mount([alice]);
    await start(result, undefined, alice);
    // Scratched from the roster panel while the clock was running.
    useEventBundle.mockReturnValue(setupBundle([{ ...alice, participation_status: "scratched" }]));
    rerender();
    await act(async () => {
      await result.current.cancelRun();
    });

    expect(statusesWritten()).toEqual(["running"]);
    expect(takeOffClock).toHaveBeenCalledWith(offClock(alice));
    expect(clearActiveRun).toHaveBeenCalled();
    expect(result.current.run).toBeNull();
  });

  it("clears the local run even when the server will not take them off the clock", async () => {
    const alice = athlete("Alice");
    takeOffClock.mockRejectedValue(new Error("Failed to fetch"));
    const { result } = await mount([alice]);
    await start(result, undefined, alice);
    await act(async () => {
      await result.current.cancelRun();
    });

    expect(result.current.run).toBeNull();
    expect(clearActiveRun).toHaveBeenCalled();
  });

  describe("with somebody already on the crowd's clock", () => {
    const pair = () => [
      athlete("Alice", { running_order: 1, participation_status: "running", on_clock_since: "2026-08-22T00:00:00.000Z" }), // prettier-ignore
      athlete("Bob", { running_order: 2 }),
    ];

    // Only one athlete is ever on the crowd's clock, and nothing below this hook
    // enforces it: the column has no CHECK and setParticipantStatus writes the one
    // row it is handed. setOnClock has always demoted before promoting; startRun
    // did not, so staging one athlete and starting another left two rows "running"
    // and the spectator screens reading the wrong one.
    it("takes them off it before starting somebody else", async () => {
      const [alice, bob] = pair();
      const { result } = await mount([alice, bob]);
      await start(result, bob);

      expect(takeOffClock).toHaveBeenCalledWith(offClock(alice));
      expect(setParticipantStatus).toHaveBeenCalledWith(statusWrite(bob));
      // The demote is not a status write: it cannot un-scratch anybody.
      expect(setParticipantStatus).toHaveBeenCalledTimes(1);
    });

    // The ordinary path: stage somebody, then start them. Demoting first would
    // clear on_clock_since and re-stamp it at the Start tap, throwing away the
    // moment they stepped up — which is the one thing setParticipantStatus goes
    // out of its way to preserve.
    it("leaves the clock alone when the athlete starting is the one already on it", async () => {
      const [alice] = pair();
      const { result } = await mount([alice]);
      await start(result, alice);

      expect(statusesWritten()).toEqual(["running"]);
      expect(takeOffClock).not.toHaveBeenCalled();
    });

    // The start is what the crowd is waiting on. A cleanup write that fails is a
    // stale name on the spectator screens; a start that fails with it is a stopped
    // clock for a run that is genuinely under way.
    it("still starts the run when taking the previous athlete off the clock fails", async () => {
      const [alice, bob] = pair();
      // The promote lands, the demote after it does not.
      takeOffClock.mockRejectedValue(new Error("offline"));
      const { result } = await mount([alice, bob]);
      await start(result, bob);

      expect(setParticipantStatus).toHaveBeenCalledWith(statusWrite(bob));
      expect(takeOffClock).toHaveBeenCalledTimes(1);
      expect(result.current.run?.participantId).toBe(bob.participant_id);
      expect(toastError).not.toHaveBeenCalled();
    });

    // The order is the point, not just that both writes happen. Demoting first
    // meant a refused start -- another phone scratching this athlete in the gap --
    // left the crowd's clock with NOBODY on it: the previous athlete already put
    // back to waiting and no replacement to show.
    it("leaves them on it when the start is refused", async () => {
      const [alice, bob] = pair();
      setParticipantStatus.mockRejectedValue(new Error(OUT_OF_FIELD_MESSAGE));
      const { result } = await mount([alice, bob]);
      await start(result, bob);

      // One write attempted -- the start -- and nothing said about Alice.
      expect(setParticipantStatus).toHaveBeenCalledTimes(1);
      expect(takeOffClock).not.toHaveBeenCalled();
      expect(result.current.run).toBeNull();
    });

    // Put on the clock for the crowd without starting the timer. The demote is the
    // same cleanup as startRun's and goes through the same door; the promote is a
    // real status write, which the server refuses for anybody out of the field.
    it("swaps who is on it without a status write for the one going off it", async () => {
      const [alice, bob] = pair();
      const { result } = await mount([alice, bob]);
      await act(async () => {
        await result.current.setOnClock(bob.participant_id);
      });

      expect(takeOffClock).toHaveBeenCalledWith(offClock(alice));
      expect(setParticipantStatus).toHaveBeenCalledTimes(1);
      expect(setParticipantStatus).toHaveBeenCalledWith(statusWrite(bob));
    });

    it("clears it through the same door", async () => {
      const [alice] = pair();
      const { result } = await mount([alice]);
      await act(async () => {
        await result.current.setOnClock(null);
      });

      expect(takeOffClock).toHaveBeenCalledWith(offClock(alice));
      expect(setParticipantStatus).not.toHaveBeenCalled();
    });
  });
});

describe("which stations the console offers", () => {
  it("skips a station with split recording switched off", async () => {
    // "Record a split here" saved faithfully and changed nothing: the panel wrote
    // split_enabled, the console filtered on `active` alone, and the switch was a
    // control that confirmed and lied.
    const { result } = await mount(
      [athlete("Alice")],
      [
        station({ name: "Sled", station_order: 1 }),
        station({ name: "Wall", station_order: 2, split_enabled: false }),
        station({ name: "Rings", station_order: 3, active: false }),
      ],
    );
    expect(result.current.stations.map((s) => s.name)).toEqual(["Sled"]);
  });
});
