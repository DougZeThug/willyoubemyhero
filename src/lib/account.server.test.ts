// Adopting an identity rather than minting one: signing in must never leave a device's collection
// behind. The first sign-in adopts the phone's ids; later ones fold stray guest ids in.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSupabaseMock,
  type RecordedCall,
  type SupabaseResponses,
} from "@/test/supabase-mock";
import { verifyGuestToken, verifyMemberToken } from "./session.server";

let mock = createSupabaseMock();

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const USER = "10000000-0000-4000-8000-000000000001";
const PLAYER = "00000000-0000-4000-8000-0000000000aa";
const GUEST_ACCOUNT = "00000000-0000-4000-8000-0000000000e1";
const GUEST_DEVICE = "00000000-0000-4000-8000-0000000000e2";
const OTHER_PLAYER = "00000000-0000-4000-8000-0000000000bb";

function withDb(responses: SupabaseResponses = {}) {
  mock = createSupabaseMock(responses);
}

/** Two reads share this key: the account's own row via maybeSingle, and a list of the device's ids
 * owned elsewhere, which must get a list back. */
function identitySelect(
  row: { participant_id?: string | null; guest_id?: string | null },
  ownedByOthers: string[] = [],
) {
  return (call: RecordedCall) =>
    call.terminal === "await"
      ? { data: ownedByOthers.map((guest_id) => ({ guest_id })) }
      : { data: { user_id: USER, participant_id: null, guest_id: null, ...row } };
}

function identityRow(
  row: { participant_id?: string | null; guest_id?: string | null },
  ownedByOthers: string[] = [],
) {
  return { ...existing(row), "account_identities.select": identitySelect(row, ownedByOthers) };
}

function existing(row: { participant_id?: string | null; guest_id?: string | null }) {
  return {
    "account_identities.select": identitySelect(row),
    "participants.select": { data: { name: "Alice" } },
    // The guarded guest -> member upgrade reads back the rows it changed.
    "account_identities.update": { data: [{ user_id: USER }] },
  } satisfies SupabaseResponses;
}

async function sync(device: { memberId: string | null; guestId: string | null }) {
  const { syncAccount } = await import("./account.server");
  return syncAccount(USER, {
    memberId: device.memberId,
    guestIds: device.guestId ? [device.guestId] : [],
  });
}

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  withDb();
});

/** The device's collection was moved by exactly one statement, this one. */
function mergedOnce(rpc: string, args: Record<string, string>) {
  expect(mock.client.rpc).toHaveBeenCalledTimes(1);
  expect(mock.client.rpc).toHaveBeenCalledWith(rpc, args);
}
const intoGuest = { _into_guest: GUEST_ACCOUNT, _from_guest: GUEST_DEVICE };
const intoPlayer = { _participant_id: PLAYER, _guest_id: GUEST_DEVICE };
/** The device's guest id is already some other account's. */
const heldElsewhere = () =>
  withDb({
    "account_identities.select": (call: RecordedCall) =>
      call.terminal === "await" ? { data: [{ guest_id: GUEST_DEVICE }] } : { data: null },
  });

describe("syncAccount", () => {
  it("adopts the device's claimed player on a first sign-in", async () => {
    withDb({ "participants.select": { data: { name: "Alice" } } });
    const res = await sync({ memberId: PLAYER, guestId: null });

    expect(res).toMatchObject({ kind: "member", id: PLAYER, name: "Alice" });
    expect(verifyMemberToken(res.token)?.participantId).toBe(PLAYER);
    const [saved] = mock.callsFor("account_identities", "insert");
    expect(saved?.payload).toMatchObject({ user_id: USER, participant_id: PLAYER });
  });

  it("adopts the device's guest identity rather than minting a fresh one", async () => {
    // Minting here would silently abandon everything this phone had pulled.
    const res = await sync({ memberId: null, guestId: GUEST_DEVICE });

    expect(res).toMatchObject({ kind: "guest", id: GUEST_DEVICE });
    expect(verifyGuestToken(res.token)?.guestId).toBe(GUEST_DEVICE);
  });

  it("mints a guest identity for an account signing in on a blank device", async () => {
    const res = await sync({ memberId: null, guestId: null });
    expect(res.kind).toBe("guest");
    expect(verifyGuestToken(res.token)?.guestId).toBe(res.id);
  });

  it("returns the account's own identity on a second device", async () => {
    withDb(existing({ participant_id: PLAYER }));
    const res = await sync({ memberId: null, guestId: null });

    expect(res).toMatchObject({ kind: "member", id: PLAYER });
    expect(mock.callsFor("account_identities", "insert")).toHaveLength(0);
  });

  it("folds a stray guest id on this phone into the account's guest collection", async () => {
    withDb(existing({ guest_id: GUEST_ACCOUNT }));
    const res = await sync({ memberId: null, guestId: GUEST_DEVICE });

    expect(res.id).toBe(GUEST_ACCOUNT);
    // One RPC, so the destination cannot open a pack between the pulls and
    // the packs, and a failure cannot strand milestone claims on the dead id.
    mergedOnce("merge_guest_into_guest", intoGuest);
  });

  // Three RPCs once committed separately, leaving claims on a dead guest id to pay again;
  // merge_guest_into_collector does it all under one lock.

  // prettier-ignore
  it.each([
    ["an established member account", existing({ participant_id: PLAYER }), null],
    ["a member's first sign-in from a phone holding a guest", { "participants.select": { data: { name: "Alice" } } }, PLAYER],
  ] satisfies [string, SupabaseResponses, string | null][])("folds a stray guest into %s in one transaction", async (_, db, memberId) => {
    withDb(db);
    const res = await sync({ memberId, guestId: GUEST_DEVICE });
    expect(res).toMatchObject({ kind: "member", id: PLAYER });
    mergedOnce("merge_guest_into_collector", intoPlayer);
  });

  // The whole point of doing each of these in one statement: a failure has to
  // leave the device exactly where it was, with its token still good.

  // prettier-ignore
  it.each([
    ["a member identity when the merge fails", { participant_id: PLAYER }, "merge_guest_into_collector", null, GUEST_DEVICE],
    ["an identity when the upgrade fails", { guest_id: GUEST_ACCOUNT }, "bind_account_to_player", PLAYER, null],
    ["the device identity when a merge fails", { guest_id: GUEST_ACCOUNT }, "merge_guest_into_guest", null, GUEST_DEVICE],
  ] satisfies [string, { participant_id?: string; guest_id?: string }, string, string | null, string | null][])(
    "refuses to hand back %s",
    async (_, row, rpc, memberId, guestId) => {
      withDb({ ...existing(row), [`rpc.${rpc}`]: { error: { message: "nope" } } });
      await expect(sync({ memberId, guestId })).rejects.toMatchObject({ message: "nope" });
    },
  );

  it("does not merge a guest id into itself", async () => {
    withDb(existing({ guest_id: GUEST_ACCOUNT }));
    await sync({ memberId: null, guestId: GUEST_ACCOUNT });
    expect(mock.client.rpc).not.toHaveBeenCalled();
  });

  it("upgrades a guest account once the phone claims a roster player", async () => {
    withDb({
      ...existing({ guest_id: GUEST_ACCOUNT }),
      "rpc.bind_account_to_player": {
        data: { bound: true, boundParticipantId: PLAYER, boundName: "Alice", name: "Alice" },
      },
    });
    const res = await sync({ memberId: PLAYER, guestId: null });

    expect(res).toMatchObject({ kind: "member", id: PLAYER });
    // One statement: the upgrade and emptying the abandoned guest id commit together.
    expect(mock.client.rpc).toHaveBeenCalledWith("bind_account_to_player", {
      _user_id: USER,
      _participant_id: PLAYER,
      _guest_id: GUEST_ACCOUNT,
    });
    expect(mock.client.rpc).not.toHaveBeenCalledWith("claim_guest_secrets", expect.anything());
    expect(mock.callsFor("account_identities", "update")).toHaveLength(0);
  });

  // prettier-ignore
  it.each([
    // Two handsets claiming: the winner stands, but this device's guest collection must not be
    // left.
    ["takes the player another device bound first, rather than the one it asked for", { bound: false, boundParticipantId: OTHER_PLAYER, boundName: "Bob", name: "Alice" }, { kind: "member", id: OTHER_PLAYER }],
    ["stays a guest when the account turns out to be bound to nobody", { bound: false, boundParticipantId: null }, { kind: "guest", id: GUEST_ACCOUNT }],
  ])("%s", async (_, answer, identity) => {
    withDb({
      ...existing({ guest_id: GUEST_ACCOUNT }),
      "rpc.bind_account_to_player": { data: answer },
    });
    expect(await sync({ memberId: PLAYER, guestId: null })).toMatchObject(identity);
  });

  it("merges both the live and pre-auth guest identities", async () => {
    withDb(existing({ guest_id: GUEST_ACCOUNT }));
    const { syncAccount } = await import("./account.server");
    await syncAccount(USER, { memberId: null, guestIds: [GUEST_DEVICE, GUEST_ACCOUNT] });
    expect(mock.client.rpc).toHaveBeenCalledWith("merge_guest_into_guest", intoGuest);
  });

  it("mints rather than adopting, or merging, a guest id another account already holds", async () => {
    // The guest token survives sign-out, so a second account adopting it made two rows on one
    // guest.
    heldElsewhere();
    const res = await sync({ memberId: null, guestId: GUEST_DEVICE });

    expect(res.kind).toBe("guest");
    expect(res.id).not.toBe(GUEST_DEVICE);
    const [saved] = mock.callsFor("account_identities", "insert");
    expect(saved?.payload).toMatchObject({ user_id: USER, guest_id: res.id });
    // Nor merged: that would carry the first account's cards away rather than share a pointer.
    expect(mock.client.rpc).not.toHaveBeenCalled();
  });

  it("leaves a foreign guest id out of an established account's merge", async () => {
    withDb(identityRow({ guest_id: GUEST_ACCOUNT }, [GUEST_DEVICE]));
    const { syncAccount } = await import("./account.server");
    await syncAccount(USER, { memberId: null, guestIds: [GUEST_DEVICE] });

    expect(mock.client.rpc).not.toHaveBeenCalled();
  });

  it("still folds in an id whose owner has since become a member", async () => {
    // bind_account_to_player nulls guest_id on the upgrade, so nobody owns the
    // abandoned id any more and it is this device's to bring along.
    withDb(identityRow({ guest_id: GUEST_ACCOUNT }, []));
    await sync({ memberId: null, guestId: GUEST_DEVICE });

    expect(mock.client.rpc).toHaveBeenCalledWith("merge_guest_into_guest", intoGuest);
  });
});

describe("bindParticipant", () => {
  async function bind(participantId = PLAYER) {
    const { bindParticipant } = await import("./account.server");
    return bindParticipant(USER, participantId);
  }

  it("binds and moves the collection in one statement", async () => {
    // This was once four separate transactions; a timeout left rungs on the guest id and no
    // rollback.
    withDb({
      "rpc.bind_account_to_player": { data: { bound: true, name: "Alice" } },
    });
    const res = await bind();

    expect(res).toEqual({ kind: "member", id: PLAYER, name: "Alice" });
    expect(mock.client.rpc).toHaveBeenCalledWith("bind_account_to_player", {
      _user_id: USER,
      _participant_id: PLAYER,
    });
    expect(mock.callsFor("account_identities", "insert")).toHaveLength(0);
    expect(mock.callsFor("account_identities", "update")).toHaveLength(0);
    expect(mock.client.rpc).not.toHaveBeenCalledWith("claim_guest_packs", expect.anything());
  });

  it("refuses an account already spoken for, and says by whom", async () => {
    // A named refusal, not a throw: the screen welcomed both while the account kept the old player.
    withDb({
      "rpc.bind_account_to_player": { data: { bound: false, boundName: "Bob", name: "Alice" } },
    });
    const { AccountAlreadyLinkedError } = await import("./account.server");
    await expect(bind()).rejects.toBeInstanceOf(AccountAlreadyLinkedError);
    await expect(bind()).rejects.toMatchObject({ reason: "already_linked", boundName: "Bob" });
  });

  it("writes nothing at all when the statement fails", async () => {
    withDb({ "rpc.bind_account_to_player": { error: { message: "nope" } } });
    await expect(bind()).rejects.toEqual({ message: "nope" });
    expect(mock.callsFor("account_identities", "insert")).toHaveLength(0);
    expect(mock.callsFor("account_identities", "update")).toHaveLength(0);
  });
});
