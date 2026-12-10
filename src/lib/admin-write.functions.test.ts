// The commissioner's write surface. Every handler here runs as service_role
// with RLS out of the picture, so `requireAdmin` is the only thing between a
// request and the database.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, memberHeaders } from "@/test/server-fn";
import { signAdminToken, signMemberToken } from "./session.server";

let mock = createSupabaseMock();

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";
const OTHER_EVENT_ID = "00000000-0000-4000-8000-0000000000ee";
const PARTICIPANT_ID = "00000000-0000-4000-8000-0000000000aa";
const EVENT_PARTICIPANT_ID = "00000000-0000-4000-8000-000000000011";
const STATION_ID = "00000000-0000-4000-8000-000000000022";
const RUN_ID = "00000000-0000-4000-8000-000000000033";

/**
 * The row lookups the handlers make to prove a payload id belongs to the
 * authorized event. Present by default so each test can say what it is about;
 * a test that wants the foreign-row path overrides them with `{ data: null }`
 * or `{ data: [] }`.
 */
const IN_EVENT: SupabaseResponses = {
  // Two different reads land on this key: setParticipantStatus asks for one row
  // with `.maybeSingle()`, setRunningOrder asks which of a list belong to the
  // event with `.in("id", …)`. The list form echoes back whatever it was asked
  // about, so a reorder naming this event's rows passes.
  "event_participants.select": (query) =>
    query.terminal === "maybeSingle"
      ? { data: { participation_status: "queued" } }
      : {
          data: ((query.filters.find((f) => f.method === "in")?.args[1] as string[]) ?? []).map(
            (id) => ({ id }),
          ),
        },
  "event_participants.update": { data: [{ id: EVENT_PARTICIPANT_ID }] },
  "event_participants.delete": { data: [{ id: EVENT_PARTICIPANT_ID }] },
  // The station lookup asks which of a list belong to the event and the list
  // form echoes back whatever it was asked about, like the roster one above.
  "stations.select": (query) => ({
    data: ((query.filters.find((f) => f.method === "in")?.args[1] as string[]) ?? []).map((id) => ({
      id,
    })),
  }),
  "stations.update": { data: [{ id: STATION_ID }] },
  "stations.delete": { data: [{ id: STATION_ID }] },
  "runs.delete": { data: [{ id: RUN_ID }] },
};

function withDb(responses: SupabaseResponses = {}) {
  mock = createSupabaseMock({ ...IN_EVENT, ...responses });
}

const asAdmin = (eventId = EVENT_ID) => adminHeaders(signAdminToken(eventId).token);

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  withDb();
});

/**
 * A minimal valid payload per handler, so the auth sweep below reaches the
 * guard rather than tripping over its own input validation.
 *
 * Every exported handler must appear here. That is the point: a new write
 * endpoint added without an entry fails the completeness check, and one added
 * without `requireAdmin` fails the sweep.
 */
const VALID_PAYLOADS: Record<string, Record<string, unknown>> = {
  removeParticipantFromEvent: { eventId: EVENT_ID, eventParticipantId: EVENT_PARTICIPANT_ID },
  setParticipantStatus: {
    eventId: EVENT_ID,
    eventParticipantId: EVENT_PARTICIPANT_ID,
    status: "finished",
  },
  takeOffClock: { eventId: EVENT_ID, eventParticipantId: EVENT_PARTICIPANT_ID },
  setRunningOrder: {
    eventId: EVENT_ID,
    order: [{ id: EVENT_PARTICIPANT_ID, running_order: 1 }],
  },
  recordRandomization: {
    eventId: EVENT_ID,
    scope: "running_order",
    previous: [],
    resulting: [],
    seed: "seed",
  },
  addPlayerToRoster: { eventId: EVENT_ID, name: "Doug" },
  upsertStation: {
    eventId: EVENT_ID,
    name: "Sled Push",
    station_order: 1,
    split_enabled: true,
    penalty_amount_ms: 5_000,
    active: true,
  },
  swapStationOrder: { eventId: EVENT_ID, aId: STATION_ID, bId: RUN_ID },
  deleteStation: { eventId: EVENT_ID, id: STATION_ID },
  saveCompletedRun: {
    eventId: EVENT_ID,
    participantId: PARTICIPANT_ID,
    clientKey: "client-key-1",
    started_at: "2026-07-28T12:00:00.000Z",
    finished_at: "2026-07-28T12:01:00.000Z",
    raw_time_ms: 60_000,
  },
  recordDraftSelection: {
    eventId: EVENT_ID,
    participantId: PARTICIPANT_ID,
    draftPosition: 1,
  },
  undoLastDraftSelection: { eventId: EVENT_ID },
  updateEvent: { eventId: EVENT_ID, status: "live" },
  resetCombine: { eventId: EVENT_ID },
  resetParticipantRuns: { eventId: EVENT_ID, participantId: PARTICIPANT_ID },
  updateRunResult: {
    eventId: EVENT_ID,
    runId: RUN_ID,
    raw_time_ms: 61_000,
    splits: [{ stationId: STATION_ID, cumulative_time_ms: 20_000 }],
    penalties: [{ stationId: STATION_ID, penalty_ms: 5_000, reason: "Missed cone" }],
  },
  deleteRunResult: { eventId: EVENT_ID, runId: RUN_ID },
  createManualRun: {
    eventId: EVENT_ID,
    participantId: PARTICIPANT_ID,
    raw_time_ms: 61_000,
    splits: [{ stationId: STATION_ID, cumulative_time_ms: 20_000 }],
    penalties: [],
  },
};

type Mod = typeof import("./admin-write.functions");

async function call<T = unknown>(
  name: keyof Mod,
  data: unknown = VALID_PAYLOADS[name],
  headers: Record<string, string> = asAdmin(),
) {
  const mod = await import("./admin-write.functions");
  return callServerFn<T>(mod[name] as Parameters<typeof callServerFn>[0], { data, headers });
}

describe("every write requires the commissioner", () => {
  it("covers every exported handler", async () => {
    // If this fails, a new endpoint was added without an entry above, and the
    // sweep below is therefore no longer checking it.
    const mod = await import("./admin-write.functions");
    expect(Object.keys(mod).sort()).toEqual(Object.keys(VALID_PAYLOADS).sort());
  });

  const names = Object.keys(VALID_PAYLOADS) as (keyof Mod)[];
  it.each(names)("%s refuses no token, a member token and another event's admin", async (name) => {
    await expect(call(name, undefined, {})).rejects.toThrow("Admin PIN required");
    expect(mock.calls).toHaveLength(0);
    const member = memberHeaders(signMemberToken(PARTICIPANT_ID).token);
    await expect(call(name, undefined, member)).rejects.toThrow("Admin PIN required");
    await expect(call(name, undefined, asAdmin(OTHER_EVENT_ID))).rejects.toThrow(
      "Admin PIN required",
    );
  });
});

/** The status setParticipantStatus and takeOffClock find on the row. */
function withStatus(participation_status: string | null) {
  withDb({
    "event_participants.select": (c) =>
      c.terminal === "maybeSingle"
        ? { data: participation_status == null ? null : { participation_status } }
        : { data: [] },
  });
}

const setStatus = (status: string) =>
  call("setParticipantStatus", { ...VALID_PAYLOADS.setParticipantStatus, status });
const firstUpdate = (table = "event_participants") => mock.callsFor(table, "update")[0];

describe("the crowd clock", () => {
  // /live counts up from event_participants.on_clock_since. Nothing else
  // records when somebody stepped up: the runs row is not written until the run
  // is over, so before this column the spectator timer just counted from
  // whenever the browser happened to load.
  it("starts the clock when somebody goes on it", async () => {
    await setStatus("running");
    const payload = firstUpdate().payload as Record<string, unknown>;
    expect(payload.participation_status).toBe("running");
    expect(Date.parse(payload.on_clock_since as string)).not.toBeNaN();
  });

  it("keeps the original stamp when an athlete already on the clock is started", async () => {
    // setOnClock and then Start both write "running". Re-stamping on the second
    // would drag the spectator clock forward to the Start tap and lose the
    // moment the athlete actually stepped up.
    withStatus("running");
    await setStatus("running");
    expect(firstUpdate().payload).toEqual({ participation_status: "running" });
  });

  it.each(["waiting", "queued", "finished", "scratched"])(
    "clears the clock on %s",
    async (status) => {
      await setStatus(status);
      expect(firstUpdate().payload).toEqual({ participation_status: status, on_clock_since: null });
    },
  );

  it("clears the clock when the combine is reset", async () => {
    withDb({ "runs.select": { data: [] } });
    await call("resetCombine");
    expect(firstUpdate().payload).toEqual({
      participation_status: "waiting",
      on_clock_since: null,
    });
  });
});

describe("taking somebody off the clock", () => {
  // The console's cleanup writes — Cancel, Discard, Reset timer, and the demote
  // before a new start. They went through setParticipantStatus, whose "waiting"
  // is also the roster's un-scratch, so a cancel after a scratch put the athlete
  // back in the field.
  it("puts the athlete on the clock back to waiting", async () => {
    withStatus("running");
    await expect(call("takeOffClock")).resolves.toEqual({ ok: true, cleared: true });
    const update = firstUpdate();
    expect(update.payload).toEqual({ participation_status: "waiting", on_clock_since: null });
    expect(mock.eqValue(update, "event_id")).toBe(EVENT_ID);
    // The filter, not just the read before it: a scratch landing between the
    // two has to win.
    expect(mock.eqValue(update, "participation_status")).toBe("running");
  });

  it.each(["scratched", "dq", "dnp", "absent", "finished", "waiting"])(
    "leaves a %s athlete exactly where they are",
    async (participation_status) => {
      withStatus(participation_status);
      await expect(call("takeOffClock")).resolves.toEqual({ ok: true, cleared: false });
      expect(mock.callsFor("event_participants", "update")).toHaveLength(0);
    },
  );

  it("refuses somebody outside the event", async () => {
    withStatus(null);
    await expect(call("takeOffClock")).rejects.toThrow("not part of this event");
    expect(mock.callsFor("event_participants", "update")).toHaveLength(0);
  });
});

it.each(["resetCombine", "resetParticipantRuns"] as const)(
  "%s throws when its runs read fails, and nobody goes back to waiting",
  async (name) => {
    // Read as "no runs", a failed SELECT skipped every delete and still flipped
    // the field back to waiting — old times left on the board, athletes ready to
    // be re-timed against them, and { ok: true } for the commissioner.
    withDb({ "runs.select": { data: null, error: { message: "boom" } } });
    await expect(call(name)).rejects.toMatchObject({ message: "boom" });
    expect(mock.callsFor("event_participants", "update")).toEqual([]);
  },
);

describe("saveCompletedRun", () => {
  const base = VALID_PAYLOADS.saveCompletedRun;
  const FOREIGN_RUN = "99999999-9999-4999-8999-999999999999";
  const SAVES: SupabaseResponses = {
    "runs.select": { count: 0 },
    "runs.upsert": { data: { id: RUN_ID } },
  };
  const save = (data: unknown = base) => call("saveCompletedRun", data);
  const runInserted = () => mock.callsFor("runs", "upsert")[0].payload as Record<string, unknown>;
  const nothingWritten = (table = "runs") => expect(mock.callsFor(table, "upsert")).toEqual([]);
  const penalty = (clientKey: string, stationId: string | null = null, penalty_ms = 1) => ({
    stationId,
    penalty_ms,
    reason: null,
    clientKey,
  });

  beforeEach(() => withDb(SAVES));

  it("saves a plain run: attempt 1 of this athlete at this event, official, keyed on its client key", async () => {
    // Keyed on the client key so a phone that loses signal mid-save and retries
    // does not create a second run for the same effort.
    await save();
    const [count] = mock.callsFor("runs", "select").filter((c) => c.terminal === "await");
    expect(mock.eqValue(count, "event_id")).toBe(EVENT_ID);
    expect(mock.eqValue(count, "participant_id")).toBe(PARTICIPANT_ID);
    expect(mock.callsFor("runs", "upsert")[0].options).toEqual({ onConflict: "client_key" });
    expect(runInserted()).toMatchObject({
      attempt_number: 1,
      client_key: "client-key-1",
      penalty_ms: 0,
      status: "official",
      is_official: true,
    });
    // No split or penalty writes at all when there are none.
    expect(mock.callsFor("splits")).toHaveLength(0);
    expect(mock.callsFor("penalties")).toHaveLength(0);
    // The athlete is finished and the crowd clock stops.
    const update = firstUpdate();
    expect(update.payload).toEqual({ participation_status: "finished", on_clock_since: null });
    expect(mock.eqValue(update, "participant_id")).toBe(PARTICIPANT_ID);
  });

  it("numbers the next attempt after the existing ones", async () => {
    withDb({ ...SAVES, "runs.select": { count: 2 } });
    await save();
    expect(runInserted().attempt_number).toBe(3);
  });

  it("keeps the attempt number a retry was already given", async () => {
    // The console's Retry button re-sends the same client_key. Renumbering it
    // would turn a first run into "attempt 2" purely because the phone had to
    // try twice.
    withDb({
      ...SAVES,
      "runs.select": [
        { data: { attempt_number: 1, event_id: EVENT_ID, participant_id: PARTICIPANT_ID } },
        { count: 1 },
      ],
    });
    await save();
    expect(runInserted().attempt_number).toBe(1);
    const lookup = mock.callsFor("runs", "select").find((c) => c.terminal === "maybeSingle")!;
    expect(mock.eqValue(lookup, "client_key")).toBe("client-key-1");
  });

  it.each([
    [
      // client_key is unique across every event, so upserting on it would
      // rewrite a run this admin token has no say over.
      "a client_key that already belongs to another event's run",
      {
        "runs.select": [
          { data: { attempt_number: 1, event_id: FOREIGN_RUN, participant_id: PARTICIPANT_ID } },
          { count: 0 },
        ],
      },
      "different result",
    ],
    [
      "a result for somebody not on this event's roster",
      { "event_participants.select": { data: null } },
      "not in this event",
    ],
    [
      // A failed read looks like "nothing saved yet". The upsert would then fall
      // through to count + 1 and overwrite the real run's number on the same key.
      "to number a run when the client_key lookup failed",
      { "runs.select": [{ error: { message: "read failed" } }, { count: 1 }] },
      "read failed",
    ],
    [
      "to number a run when the attempt count failed",
      { "runs.select": [{ data: null }, { error: { message: "count failed" } }] },
      "count failed",
    ],
  ] satisfies [string, SupabaseResponses, string][])(
    "refuses %s",
    async (_label, responses, error) => {
      withDb({ ...SAVES, ...responses });
      await expect(save()).rejects.toThrow(error);
      nothingWritten();
    },
  );

  it("totals the penalties onto the run", async () => {
    await save({
      ...base,
      penalties: [
        { ...penalty("p1", null, 5_000), reason: "cone" },
        penalty("p2", STATION_ID, 2_500),
      ],
    });
    expect(runInserted().penalty_ms).toBe(7_500);
  });

  it("writes splits and penalties against the saved run", async () => {
    const split = {
      stationId: STATION_ID,
      cumulative_time_ms: 20_000,
      segment_time_ms: 20_000,
      clientKey: "s1",
      recorded_at: "2026-07-28T12:00:20.000Z",
    };
    await save({ ...base, splits: [split], penalties: [penalty("p1", STATION_ID, 5_000)] });
    const splits = mock.callsFor("splits", "upsert")[0];
    expect((splits.payload as Record<string, unknown>[])[0]).toMatchObject({
      run_id: RUN_ID,
      station_id: STATION_ID,
      entry_method: "live_manual",
    });
    expect(splits.options).toEqual({ onConflict: "client_key" });
    expect(mock.callsFor("penalties", "upsert")[0].options).toEqual({ onConflict: "client_key" });
  });

  it("surfaces a failed run write rather than reporting a run id", async () => {
    withDb({ ...SAVES, "runs.upsert": { data: null, error: { message: "conflict" } } });
    await expect(save()).rejects.toMatchObject({ message: "conflict" });
  });

  it.each([
    ["a negative time", { raw_time_ms: -1 }],
    // No flow sends one, and it would shave the time.
    ["a negative penalty", { penalties: [penalty("p1", null, -5_000)] }],
    ["a client key too short to be unique", { clientKey: "short" }],
  ])("rejects %s", async (_label, over) => {
    await expect(save({ ...base, ...over })).rejects.toThrow();
  });

  describe("stations and keys from outside this event", () => {
    const FOREIGN_STATION = "00000000-0000-4000-8000-0000000000dd";
    const split = {
      stationId: STATION_ID,
      cumulative_time_ms: 20_000,
      segment_time_ms: 20_000,
      clientKey: "s1",
      recorded_at: "2026-07-28T12:00:20.000Z",
    };

    /** Only STATION_ID is this event's; anything else asked about is foreign. */
    const ownStationOnly: SupabaseResponses["stations.select"] = (c) => ({
      data: ((c.filters.find((f) => f.method === "in")?.args[1] as string[]) ?? [])
        .filter((id) => id === STATION_ID)
        .map((id) => ({ id })),
    });

    it("refuses a split or penalty on another event's station before writing anything, but not a station-less penalty", async () => {
      withDb({ ...SAVES, "stations.select": ownStationOnly });
      await expect(
        save({ ...base, splits: [{ ...split, stationId: FOREIGN_STATION }] }),
      ).rejects.toThrow("That station is not part of this event.");
      nothingWritten();
      nothingWritten("splits");
      await expect(save({ ...base, penalties: [penalty("p1", FOREIGN_STATION)] })).rejects.toThrow(
        "not part of this event",
      );
      nothingWritten();

      await save({ ...base, penalties: [penalty("p2")] });
      expect(mock.callsFor("penalties", "upsert")).toHaveLength(1);
    });

    it("asks about this event's stations only, once, however many are named", async () => {
      await save({
        ...base,
        splits: [split, { ...split, clientKey: "s2" }],
        penalties: [penalty("p1", STATION_ID)],
      });
      const lookups = mock.callsFor("stations", "select");
      expect(lookups).toHaveLength(1);
      expect(mock.eqValue(lookups[0], "event_id")).toBe(EVENT_ID);
      expect(lookups[0].filters.find((f) => f.method === "in")?.args[1]).toEqual([STATION_ID]);
    });

    it.each([
      ["split", "splits", { splits: [split] }],
      ["penalty", "penalties", { penalties: [penalty("p1")] }],
    ])("refuses a %s client_key that already belongs to another run", async (_l, table, over) => {
      // client_key is unique across every run and event, so the upsert would
      // rewrite that row onto this run rather than conflict.
      withDb({ ...SAVES, [`${table}.select`]: { data: [{ run_id: FOREIGN_RUN }] } });
      await expect(save({ ...base, ...over })).rejects.toThrow("different result");
      nothingWritten();
      nothingWritten(table);
    });

    it("lets a retry rewrite its own splits and penalties", async () => {
      withDb({
        ...SAVES,
        "splits.select": { data: [{ run_id: RUN_ID }] },
        "penalties.select": { data: [{ run_id: RUN_ID }] },
        "runs.select": [
          {
            data: {
              id: RUN_ID,
              attempt_number: 1,
              event_id: EVENT_ID,
              participant_id: PARTICIPANT_ID,
            },
          },
          { count: 1 },
        ],
      });
      await save({ ...base, splits: [split], penalties: [penalty("p1")] });
      expect(mock.callsFor("splits", "upsert")).toHaveLength(1);
      expect(mock.callsFor("penalties", "upsert")).toHaveLength(1);
    });

    it.each([
      ["splits", "keys unreadable"],
      ["stations", "stations unreadable"],
    ])("throws rather than writing when the %s lookup fails", async (table, message) => {
      withDb({ ...SAVES, [`${table}.select`]: { error: { message } } });
      await expect(save({ ...base, splits: [split] })).rejects.toMatchObject({ message });
      nothingWritten();
    });
  });
});

describe("draft selections", () => {
  // Both halves live in one Postgres statement now: numbering, the selection row
  // and the roster stamp. A stamp that failed after the insert used to leave a
  // square reading Open that UNIQUE(event_id, draft_position) refused forever,
  // and selection_order was count + 1 with no constraint behind it.
  const pick = (draftPosition: number) =>
    call("recordDraftSelection", {
      eventId: EVENT_ID,
      participantId: PARTICIPANT_ID,
      draftPosition,
    });

  it("takes the pick in one statement", async () => {
    withDb({ "rpc.record_draft_selection": { data: 5 } });
    expect(await pick(3)).toEqual({ ok: true, selectionOrder: 5 });
    expect(mock.rpcCalls("record_draft_selection")[0]).toEqual({
      _event_id: EVENT_ID,
      _participant_id: PARTICIPANT_ID,
      _draft_position: 3,
    });
    expect(mock.callsFor("draft_selections", "insert")).toHaveLength(0);
  });

  it("surfaces a refused pick", async () => {
    withDb({
      "rpc.record_draft_selection": { error: { message: "That athlete is not on this roster" } },
    });
    await expect(pick(3)).rejects.toThrow("not on this roster");
  });

  it("rejects a zero position before it reaches the database", async () => {
    await expect(pick(0)).rejects.toThrow();
    expect(mock.rpcCalls("record_draft_selection")).toEqual([]);
  });

  it.each([
    ["names the pick it gave back", PARTICIPANT_ID, { ok: true, participantId: PARTICIPANT_ID }],
    // This used to return ok, so the screen said "Undid last pick" over a draft
    // nobody had started.
    [
      "on an empty draft says so instead of claiming a success",
      null,
      { ok: false, reason: "nothing-to-undo" },
    ],
  ])("undo %s", async (_l, data, expected) => {
    withDb({ "rpc.undo_last_draft_selection": { data } });
    expect(await call("undoLastDraftSelection")).toEqual(expected);
  });
});

describe("setRunningOrder", () => {
  const twoRows = {
    eventId: EVENT_ID,
    order: [
      { id: EVENT_PARTICIPANT_ID, running_order: 2 },
      { id: STATION_ID, running_order: 1 },
    ],
  };

  it("gives every named row its new running order, scoped to the event", async () => {
    await call("setRunningOrder", twoRows);
    const written = mock.callsFor("event_participants", "update").map((c) => ({
      id: mock.eqValue(c, "id"),
      event: mock.eqValue(c, "event_id"),
      order: (c.payload as { running_order: number }).running_order,
    }));
    expect(written).toEqual(
      expect.arrayContaining([
        { id: EVENT_PARTICIPANT_ID, event: EVENT_ID, order: 2 },
        { id: STATION_ID, event: EVENT_ID, order: 1 },
      ]),
    );
  });

  it("accepts an empty reorder", async () => {
    await expect(call("setRunningOrder", { eventId: EVENT_ID, order: [] })).resolves.toEqual({
      ok: true,
    });
  });

  it("rejects when any update fails", async () => {
    withDb({
      "event_participants.update": [
        { data: null, error: null },
        { data: null, error: { message: "connection lost" } },
      ],
    });
    await expect(call("setRunningOrder", twoRows)).rejects.toThrow(
      "Failed to update running order",
    );
  });
});

describe("updateEvent", () => {
  const update = (fields: Record<string, unknown>) =>
    call("updateEvent", { eventId: EVENT_ID, ...fields });
  const payload = () => firstUpdate("events").payload;

  it("writes only the fields it was given, never eventId", async () => {
    await update({ results_locked: true, splits_enabled: false });
    expect(payload()).toEqual({ results_locked: true, splits_enabled: false });
    expect(mock.eqValue(firstUpdate("events"), "id")).toBe(EVENT_ID);
  });

  it("refuses the two lock flags nothing could ever set", async () => {
    // draft_locked and running_order_locked were accepted here and written by
    // nothing, and this handler has no caller in the app at all — so a "locked
    // draft" was a capability the league was told about and could not reach.
    await update({ draft_locked: true, running_order_locked: true });
    expect(payload()).toEqual({});
  });

  it.each([
    ["status", "setup"],
    ["status", "live"],
    ["status", "paused"],
    ["status", "drafting"],
    ["status", "complete"],
    ["timing_mode", "standard"],
    ["timing_mode", "split"],
  ])("accepts %s = %s", async (field, value) => {
    await update({ [field]: value });
    expect(payload()).toEqual({ [field]: value });
  });

  it.each([
    ["status", "archived"],
    ["status", ""],
    ["timing_mode", "stopwatch"],
  ])("refuses %s = %j before it reaches the column", async (field, value) => {
    await expect(update({ [field]: value })).rejects.toThrow();
    expect(mock.callsFor("events", "update")).toEqual([]);
  });
});

/**
 * The guard has to be as narrow as the write it protects.
 *
 * Each of these handlers checks the admin token against `data.eventId` and then
 * matched its row by that row's own id, with nothing tying the two together — so
 * an admin session for last year's combine could set a status, reorder the
 * field, rename or delete a station, or delete a run in this year's. Bounded
 * hard by one active event and a shared PIN today, which is exactly why it is
 * worth pinning: the deployment is the only thing holding it shut.
 */
describe("an admin token is only good for its own event", () => {
  it.each([
    ["setParticipantStatus", "event_participants", "update", {}, undefined],
    [
      "removeParticipantFromEvent",
      "event_participants",
      "delete",
      { "card_copies.select": { count: 0 }, "card_pulls.select": { count: 0 } },
      undefined,
    ],
    [
      "upsertStation",
      "stations",
      "update",
      {},
      { ...VALID_PAYLOADS.upsertStation, id: STATION_ID },
    ],
    [
      "deleteStation",
      "stations",
      "delete",
      { "splits.select": { count: 0 }, "penalties.select": { count: 0 } },
      undefined,
    ],
  ] as const)("scopes %s to the authorized event", async (name, table, op, responses, data) => {
    withDb(responses);
    await call(name, data);
    expect(mock.eqValue(mock.callsFor(table, op)[0], "event_id")).toBe(EVENT_ID);
  });

  it("refuses a status change for somebody outside the event", async () => {
    withStatus(null);
    await expect(setStatus("finished")).rejects.toThrow("not part of this event");
    expect(mock.callsFor("event_participants", "update")).toHaveLength(0);
  });

  it.each(["scratched", "dq", "dnp", "absent"])(
    "refuses to put a %s athlete back on the clock",
    async (participation_status) => {
      // The backstop under the Start card's stale selection. `status` is a bare
      // string here and the column has no CHECK constraint, so a request that
      // named somebody out of the field simply un-scratched them.
      withStatus(participation_status);
      await expect(setStatus("running")).rejects.toThrow("out of the field");
      expect(mock.callsFor("event_participants", "update")).toHaveLength(0);
    },
  );

  it.each([
    // Only "running" is refused. Undoing a scratch writes its own status, and
    // that has to keep working or there is no way back.
    ["a scratched athlete be put back in the field", "scratched", "waiting"],
    // resetParticipantRuns routes a re-time through "waiting" first, so finished
    // is not in the refused set.
    ["a finished athlete be re-timed", "finished", "running"],
  ])("still lets %s", async (_l, from, to) => {
    withStatus(from);
    await setStatus(to);
    expect(firstUpdate().payload).toMatchObject({ participation_status: to });
  });

  // The filter alone would affect nothing and return ok, which is the same shrug
  // as no guard at all — so these writes ask for their rows back.
  it("refuses to delete a station belonging to another event", async () => {
    withDb({
      "splits.select": { count: 0 },
      "penalties.select": { count: 0 },
      "stations.delete": { data: [] },
    });
    await expect(call("deleteStation")).rejects.toThrow("not part of this event");
  });

  it("refuses a reorder that names anybody outside the event", async () => {
    withDb({ "event_participants.select": { data: [] } });
    await expect(call("setRunningOrder")).rejects.toThrow("outside this event");
    expect(mock.callsFor("event_participants", "update")).toHaveLength(0);
  });
});

describe("delete guards", () => {
  // Deleting a station cascades to every split recorded at it, and a station
  // crown is computed from splits — so this delete can silently demote somebody's
  // stationKing card to base. The stations panel refuses it too; a check that
  // lives only in a screen is not a check.
  it.each([
    ["splits", { "splits.select": { count: 2 }, "penalties.select": { count: 0 } }],
    ["penalties", { "splits.select": { count: 0 }, "penalties.select": { count: 1 } }],
  ])("refuses to delete a station that has %s", async (_label, responses) => {
    withDb(responses);
    await expect(call("deleteStation")).rejects.toThrow("already has recorded times");
    expect(mock.callsFor("stations", "delete")).toHaveLength(0);
  });

  it("deletes a station nobody ever ran", async () => {
    withDb({ "splits.select": { count: 0 }, "penalties.select": { count: 0 } });
    await expect(call("deleteStation")).resolves.toEqual({ ok: true });
  });

  // The guards read "no copies" / "no recorded times" as a licence to cascade-delete.
  // A failed read must not look like either, so the delete never runs.
  const failed = { count: null, error: { message: "count failed" } };
  const zero = { count: 0 };

  it.each([
    ["card_copies", { "card_copies.select": failed, "card_pulls.select": zero }],
    ["card_pulls", { "card_copies.select": zero, "card_pulls.select": failed }],
  ])("keeps the athlete on the roster when %s cannot be counted", async (_table, responses) => {
    withDb(responses);
    await expect(call("removeParticipantFromEvent")).rejects.toMatchObject({
      message: "count failed",
    });
    expect(mock.callsFor("event_participants", "delete")).toEqual([]);
    expect(mock.callsFor("event_participants", "update")).toEqual([]);
  });

  it.each([
    ["splits", { "splits.select": failed, "penalties.select": zero }],
    ["penalties", { "splits.select": zero, "penalties.select": failed }],
  ])("keeps the station when %s cannot be counted", async (_table, responses) => {
    withDb(responses);
    await expect(call("deleteStation")).rejects.toMatchObject({ message: "count failed" });
    expect(mock.callsFor("stations", "delete")).toEqual([]);
  });
});

describe("addPlayerToRoster", () => {
  const NEW_PERSON: SupabaseResponses = {
    "participants.select": { data: null },
    "participants.insert": { data: { id: PARTICIPANT_ID } },
    "event_participants.select": { data: null },
  };
  const add = (data: Record<string, unknown>) =>
    call("addPlayerToRoster", { eventId: EVENT_ID, ...data });

  it("reuses the person the league already knows rather than making a second", async () => {
    // Two writes from the screen with nothing tying them together meant a
    // failure between them left somebody created and off the roster — and
    // retyping the name created a duplicate, in a league of thirteen.
    withDb({
      "participants.select": { data: { id: PARTICIPANT_ID, nickname: "Dougie" } },
      "event_participants.select": { data: null },
    });
    expect(await add({ name: "doug" })).toMatchObject({
      participantId: PARTICIPANT_ID,
      created: false,
    });
    expect(mock.callsFor("participants", "insert")).toHaveLength(0);
    expect(mock.callsFor("event_participants", "insert")[0].payload).toMatchObject({
      event_id: EVENT_ID,
      participant_id: PARTICIPANT_ID,
      running_order: 1,
    });
  });

  it("creates the person when the league has never heard of them", async () => {
    withDb(NEW_PERSON);
    expect(await add({ name: "Alice", nickname: "Al" })).toMatchObject({
      created: true,
      alreadyOnRoster: false,
    });
    expect(mock.callsFor("participants", "insert")[0].payload).toEqual({
      name: "Alice",
      nickname: "Al",
    });
  });

  it("treats a name with LIKE metacharacters as literal text", async () => {
    // ilike is a PATTERN match: `_` and `%` are wildcards, so adding "AJ_"
    // would match an existing "AJX" and put that unrelated person on the roster
    // instead of creating the one that was asked for.
    withDb(NEW_PERSON);
    await add({ name: "AJ_%\\x" });
    const [lookup] = mock.callsFor("participants", "select");
    expect(lookup.filters.find((f) => f.method === "ilike")?.args).toEqual([
      "name",
      "AJ\\_\\%\\\\x",
    ]);
  });

  it("is a no-op for somebody already on this roster", async () => {
    // The double tap on a phone, which used to add a second roster row.
    withDb({
      "participants.select": { data: { id: PARTICIPANT_ID, nickname: null } },
      "event_participants.select": { data: { id: EVENT_PARTICIPANT_ID } },
    });
    expect(await add({ name: "Doug" })).toMatchObject({ alreadyOnRoster: true });
    expect(mock.callsFor("event_participants", "insert")).toHaveLength(0);
  });
});

describe("deleteRunResult", () => {
  const RUN_ROW = { data: { id: RUN_ID, participant_id: PARTICIPANT_ID } };
  const resets = () => mock.callsFor("event_participants", "update").length;

  it.each([
    [
      "sends an athlete back to waiting when that was their last run",
      [{ count: 1 }, { count: 0 }],
      0,
      1,
    ],
    [
      "leaves the athlete where they are when another run remains",
      [{ count: 2 }, { count: 1 }],
      1,
      0,
    ],
    // Two deletions of an athlete's last two runs each see a count of 2 beforehand.
    // Judged on that alone neither resets them, stranding the athlete in `finished`
    // with no run; the re-count sees the other delete land.
    [
      "trusts the count taken after the delete when a concurrent delete beat it",
      [{ count: 2 }, { count: 0 }],
      0,
      1,
    ],
    [
      "falls back to the count taken before when the re-count fails",
      [{ count: 2 }, { error: { message: "recount failed" } }],
      1,
      0,
    ],
  ])("%s", async (_l, counts, remainingRuns, resetCount) => {
    withDb({ "runs.select": [RUN_ROW, ...counts] });
    await expect(call("deleteRunResult")).resolves.toEqual({ ok: true, remainingRuns });
    expect(resets()).toBe(resetCount);
  });

  it.each(["penalties", "splits"] as const)(
    "stops before deleting the run when the %s delete fails",
    async (table) => {
      withDb({
        "runs.select": [RUN_ROW, { count: 1 }],
        [`${table}.delete`]: { error: { message: `${table} locked` } },
      });
      await expect(call("deleteRunResult")).rejects.toMatchObject({ message: `${table} locked` });
      expect(mock.callsFor("runs", "delete")).toEqual([]);
      expect(resets()).toBe(0);
    },
  );

  it("reports an audit row that could not be written instead of a clean delete", async () => {
    withDb({
      "runs.select": [RUN_ROW, { count: 1 }, { count: 0 }],
      "audit_logs.insert": { error: { message: "audit down" } },
    });
    await expect(call("deleteRunResult")).rejects.toMatchObject({ message: "audit down" });
  });

  it("destroys nothing when the run count cannot be read", async () => {
    // The count used to follow the delete and coalesce to 0, which put an athlete
    // who still had runs back to waiting. Throwing after the delete would have left
    // the run gone and the retry refused, so the read comes first and aborts clean.
    withDb({ "runs.select": [RUN_ROW, { error: { message: "count failed" } }] });
    await expect(call("deleteRunResult")).rejects.toMatchObject({ message: "count failed" });
    for (const table of ["runs", "splits", "penalties"]) {
      expect(mock.callsFor(table, "delete"), table).toEqual([]);
    }
    expect(resets()).toBe(0);
  });
});

describe("createManualRun", () => {
  const create = (over: Record<string, unknown> = {}) =>
    call("createManualRun", { ...VALID_PAYLOADS.createManualRun, ...over });
  const args = () => mock.rpcCalls("create_manual_run")[0] as Record<string, unknown>;

  beforeEach(() => withDb({ "rpc.create_manual_run": { data: RUN_ID } }));

  it("writes the whole result through one transactional RPC and returns its run id", async () => {
    await expect(create()).resolves.toEqual({ runId: RUN_ID });
    expect(mock.rpcCalls("create_manual_run")).toHaveLength(1);
    // Nothing is written from here any more; that is the point of the RPC.
    for (const table of ["runs", "splits", "penalties", "event_participants", "audit_logs"]) {
      expect(mock.callsFor(table, "insert"), table).toEqual([]);
      expect(mock.callsFor(table, "update"), table).toEqual([]);
    }
  });

  it("hands the RPC the event and athlete from the request, and the penalty total", async () => {
    await create({
      penalties: [
        { penalty_ms: 5_000, reason: "cone" },
        { stationId: STATION_ID, penalty_ms: 2_500 },
      ],
    });
    expect(args()).toMatchObject({
      _event_id: EVENT_ID,
      _participant_id: PARTICIPANT_ID,
      _raw_time_ms: 61_000,
      _penalty_ms: 7_500,
    });
    expect(args()._penalties).toEqual([
      { station_id: null, penalty_ms: 5_000, reason: "cone" },
      { station_id: STATION_ID, penalty_ms: 2_500, reason: null },
    ]);
  });

  it("orders the splits, differences the segments and anchors recorded_at to the back-dated start", async () => {
    const second = "00000000-0000-4000-8000-000000000044";
    await create({
      splits: [
        { stationId: second, cumulative_time_ms: 45_000 },
        { stationId: STATION_ID, cumulative_time_ms: 20_000 },
      ],
    });
    const started = Date.parse(args()._started_at as string);
    const at = (ms: number) => new Date(started + ms).toISOString();
    expect(Date.parse(args()._finished_at as string) - started).toBe(61_000);
    expect(args()._splits).toEqual([
      {
        station_id: STATION_ID,
        cumulative_time_ms: 20_000,
        segment_time_ms: 20_000,
        recorded_at: at(20_000),
      },
      {
        station_id: second,
        cumulative_time_ms: 45_000,
        segment_time_ms: 25_000,
        recorded_at: at(45_000),
      },
    ]);
  });

  it.each(["Player is not in this event", "That station is not part of this event."])(
    "surfaces the database's refusal: %s",
    async (message) => {
      withDb({ "rpc.create_manual_run": { error: { message } } });
      await expect(create()).rejects.toThrow(message);
    },
  );

  it("keeps the bounds: nothing negative, nothing over a day, at most 50 splits", async () => {
    await expect(create({ raw_time_ms: -1 })).rejects.toThrow();
    await expect(create({ raw_time_ms: 24 * 60 * 60 * 1000 + 1 })).rejects.toThrow();
    await expect(create({ penalties: [{ penalty_ms: -1 }] })).rejects.toThrow();
    const split = { stationId: STATION_ID, cumulative_time_ms: 1 };
    await expect(create({ splits: Array.from({ length: 51 }, () => split) })).rejects.toThrow();
    expect(mock.rpcCalls("create_manual_run")).toEqual([]);
  });
});

describe("updateRunResult", () => {
  const RUN_ROW = {
    data: { id: RUN_ID, event_id: EVENT_ID, started_at: "2026-07-28T12:00:00.000Z" },
  };
  const FOREIGN_STATION = "00000000-0000-4000-8000-0000000000dd";
  const update = (over: Record<string, unknown> = {}) =>
    call("updateRunResult", { ...VALID_PAYLOADS.updateRunResult, ...over });

  it.each([
    [
      "a split's",
      { splits: [{ stationId: FOREIGN_STATION, cumulative_time_ms: 1 }] },
      { data: [] },
    ],
    [
      "a penalty's",
      { penalties: [{ stationId: FOREIGN_STATION, penalty_ms: 1 }] },
      { data: [{ id: STATION_ID }] },
    ],
  ])("refuses %s station from another event before the RPC runs", async (_l, over, stations) => {
    withDb({ "runs.select": RUN_ROW, "stations.select": stations });
    await expect(update(over)).rejects.toThrow("not part of this event");
    expect(mock.rpcCalls("update_run_result")).toEqual([]);
  });

  it("passes the derived rows and keys to the RPC", async () => {
    withDb({ "runs.select": RUN_ROW });
    await expect(update()).resolves.toEqual({ ok: true, official_time_ms: 66_000 });
    const [rpc] = mock.rpcCalls("update_run_result") as Record<string, unknown>[];
    expect(rpc).toMatchObject({ _run_id: RUN_ID, _event_id: EVENT_ID, _penalty_ms: 5_000 });
    expect(rpc._splits).toEqual([
      {
        station_id: STATION_ID,
        cumulative_time_ms: 20_000,
        segment_time_ms: 20_000,
        recorded_at: "2026-07-28T12:00:20.000Z",
        client_key: `edit:${RUN_ID}:${STATION_ID}`,
      },
    ]);
    expect(rpc._penalties).toEqual([
      {
        station_id: STATION_ID,
        penalty_ms: 5_000,
        reason: "Missed cone",
        client_key: `edit:${RUN_ID}:0`,
      },
    ]);
  });
});
