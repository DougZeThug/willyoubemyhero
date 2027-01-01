// Pre-claim packs are filed against the device, so those cards seem unowned and listing devices is
// the only repair. Built from secrets alone, the list missed partial merges.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, memberHeaders } from "@/test/server-fn";
import { signAccountAdminToken, signAdminToken, signMemberToken } from "./session.server";
import type { OwnershipAudit } from "./ownership-audit.functions";

let mock = createSupabaseMock();

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";
const ALICE = "00000000-0000-4000-8000-0000000000aa";
const GUEST_A = "00000000-0000-4000-8000-00000000de01";
const GUEST_B = "00000000-0000-4000-8000-00000000de02";
const GUEST_C = "00000000-0000-4000-8000-00000000de03";
const CARD = "00000000-0000-4000-8000-00000000ce01";
const OTHER_CARD = "00000000-0000-4000-8000-00000000ce02";

function withDb(responses: SupabaseResponses = {}) {
  mock = createSupabaseMock({
    "participants.select": { data: [{ id: ALICE, name: "Alice", is_collector: false }] },
    ...responses,
  });
}

const asAdmin = () => adminHeaders(signAdminToken(EVENT_ID).token);

async function audit() {
  const { getOwnershipAudit } = await import("./ownership-audit.functions");
  return callServerFn<OwnershipAudit>(getOwnershipAudit, {
    data: { eventId: EVENT_ID },
    headers: asAdmin(),
  });
}

/** A guest-held secret pull row, in the shape the handler selects. */
const pull = (guestId: string) => ({
  participant_id: null,
  guest_id: guestId,
  secret_card_id: CARD,
  granted: false,
  pulled_on: "2026-09-01",
});

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  withDb();
});

describe("the ownership audit's guard", () => {
  it("refuses a caller with no admin token", async () => {
    const { getOwnershipAudit } = await import("./ownership-audit.functions");
    await expect(callServerFn(getOwnershipAudit, { data: { eventId: EVENT_ID } })).rejects.toThrow(
      "Admin PIN required",
    );
  });

  it("refuses a member token", async () => {
    const { getOwnershipAudit } = await import("./ownership-audit.functions");
    await expect(
      callServerFn(getOwnershipAudit, {
        data: { eventId: EVENT_ID },
        headers: memberHeaders(signMemberToken(ALICE).token),
      }),
    ).rejects.toThrow("Admin PIN required");
  });
});

describe("what a player can actually put on the table", () => {
  /** A roster copy row, in the shape the handler selects. */
  const copy = (eventParticipantId: string) => ({
    participant_id: ALICE,
    event_participant_id: eventParticipantId,
  });

  it("counts the spares of a duplicated card, not every copy of it", async () => {
    // Two copies make one stakeable; counting both promised a trade the post would refuse.
    withDb({ "card_copies.select": { data: [copy(CARD), copy(CARD)] } });
    const res = await audit();
    expect(res.players[0]).toMatchObject({ rosterCopies: 2, tradeableRoster: 1 });
  });

  it("counts nothing tradeable in a roster of singles", async () => {
    withDb({ "card_copies.select": { data: [copy(CARD), copy(OTHER_CARD)] } });
    const res = await audit();
    expect(res.players[0]).toMatchObject({ rosterCopies: 2, tradeableRoster: 0 });
  });

  it("adds up the spares across several duplicated cards", async () => {
    // Three of one and two of another is two spares plus one, not five.
    withDb({
      "card_copies.select": {
        data: [copy(CARD), copy(CARD), copy(CARD), copy(OTHER_CARD), copy(OTHER_CARD)],
      },
    });
    const res = await audit();
    expect(res.players[0]).toMatchObject({ rosterCopies: 5, tradeableRoster: 3 });
  });
});

describe("devices holding cards nobody can trade", () => {
  it("lists a device holding secrets", async () => {
    withDb({ "secret_card_pulls.select": { data: [pull(GUEST_A)] } });
    const res = await audit();
    expect(res.stranded.map((d) => d.guestId)).toEqual([GUEST_A]);
    expect(res.stranded[0]).toMatchObject({ secrets: 1, packOpens: 0, milestoneClaims: 0 });
  });

  it("lists a device whose secrets moved but whose packs did not", async () => {
    // The partial merge: the secrets that listed the device are exactly the rows that already
    // moved.
    withDb({
      "secret_card_pulls.select": { data: [] },
      "pack_opens.select": { data: [{ participant_id: null, guest_id: GUEST_B }] },
    });
    const res = await audit();
    expect(res.stranded.map((d) => d.guestId)).toEqual([GUEST_B]);
    expect(res.stranded[0]).toMatchObject({ secrets: 0, packOpens: 1 });
  });

  it("lists a device left holding nothing but a streak rung", async () => {
    // The harshest version of the same thing, and the costliest: a rung left on
    // a dead guest id reads as unclaimed on the new identity and pays again.
    withDb({
      "secret_card_pulls.select": { data: [] },
      "streak_milestone_claims.select": { data: [{ participant_id: null, guest_id: GUEST_C }] },
    });
    const res = await audit();
    expect(res.stranded.map((d) => d.guestId)).toEqual([GUEST_C]);
    expect(res.stranded[0]).toMatchObject({ secrets: 0, packOpens: 0, milestoneClaims: 1 });
  });

  it("counts one device once, however many tables it appears in", async () => {
    withDb({
      "secret_card_pulls.select": { data: [pull(GUEST_A), pull(GUEST_A)] },
      "pack_opens.select": { data: [{ participant_id: null, guest_id: GUEST_A }] },
      "streak_milestone_claims.select": { data: [{ participant_id: null, guest_id: GUEST_A }] },
    });
    const res = await audit();
    expect(res.stranded).toHaveLength(1);
    expect(res.stranded[0]).toMatchObject({ secrets: 2, packOpens: 1, milestoneClaims: 1 });
  });

  it("ignores rows that already belong to a player", async () => {
    // A row with a participant is filed. Listing it would send the commissioner
    // to re-attach a device that has nothing left on it.
    withDb({
      "secret_card_pulls.select": {
        data: [{ ...pull(GUEST_A), participant_id: ALICE, guest_id: null }],
      },
      "pack_opens.select": { data: [{ participant_id: ALICE, guest_id: null }] },
      "streak_milestone_claims.select": { data: [{ participant_id: ALICE, guest_id: null }] },
    });
    expect((await audit()).stranded).toEqual([]);
  });

  it("puts the fullest device at the top, counting everything it holds", async () => {
    // By secrets alone, a device with nothing but four packs sorted below every
    // device in the league — under the ones with nothing to do with it.
    withDb({
      "secret_card_pulls.select": { data: [pull(GUEST_A)] },
      "pack_opens.select": {
        data: Array.from({ length: 4 }, () => ({ participant_id: null, guest_id: GUEST_B })),
      },
    });
    const res = await audit();
    expect(res.stranded.map((d) => d.guestId)).toEqual([GUEST_B, GUEST_A]);
  });
});

describe("the audit's reads are complete and honest about failure", () => {
  it.each([
    "participants",
    "member_codes",
    "account_identities",
    "secret_card_pulls",
    "card_copies",
    "pack_opens",
    "streak_milestone_claims",
    "secret_cards",
  ])("throws when the %s read fails, rather than under-reporting", async (table) => {
    withDb({ [`${table}.select`]: { data: null, error: { message: "read failed" } } });
    await expect(audit()).rejects.toMatchObject({ message: "read failed" });
  });

  it("reads every page of a table past PostgREST's 1000-row cap", async () => {
    // 1,500 guest-held pulls, one device each: a plain SELECT would stop at 1,000
    // and the last 500 devices would simply not exist on the panel.
    const all = Array.from({ length: 1_500 }, (_, i) =>
      pull(`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`),
    );
    withDb({ "secret_card_pulls.select": { data: all } });
    const res = await audit();
    expect(res.stranded).toHaveLength(1_500);
  });
});

describe("who may move or restore a collection", () => {
  const USER = "00000000-0000-4000-8000-0000000000cc";
  const asAccount = () => adminHeaders(signAccountAdminToken(USER, EVENT_ID).token);
  const onTheList = { "admin_accounts.select": { data: { user_id: USER } } };

  async function run(name: "attachDeviceToPlayer" | "resolveCardRestore", headers: object) {
    const fns = await import("./ownership-audit.functions");
    const data =
      name === "attachDeviceToPlayer"
        ? { eventId: EVENT_ID, guestId: GUEST_A, participantId: ALICE }
        : {
            eventId: EVENT_ID,
            participantId: ALICE,
            eventParticipantId: CARD,
            restore: true,
          };
    return callServerFn(fns[name], { data, headers: headers as Record<string, string> });
  }

  it.each(["attachDeviceToPlayer", "resolveCardRestore"] as const)(
    "%s refuses an event PIN",
    async (name) => {
      await expect(run(name, asAdmin())).rejects.toThrow("Sign in with your admin account");
      expect(mock.client.rpc).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["attachDeviceToPlayer", "attach_device_to_player"],
    ["resolveCardRestore", "resolve_card_restore"],
  ] as const)("%s accepts an account on the admin list", async (name, rpc) => {
    withDb({ ...onTheList, [`rpc.${rpc}`]: { data: true } });
    await run(name, asAccount());
    expect(mock.client.rpc).toHaveBeenCalledWith(rpc, expect.anything());
  });

  it("tells the screen which kind of admin is looking", async () => {
    expect((await audit()).canRepair).toBe(false);
    withDb(onTheList);
    const { getOwnershipAudit } = await import("./ownership-audit.functions");
    const res = await callServerFn<OwnershipAudit>(getOwnershipAudit, {
      data: { eventId: EVENT_ID },
      headers: asAccount(),
    });
    expect(res.canRepair).toBe(true);
  });
});
