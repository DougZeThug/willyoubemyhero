// Claiming a player, and the commissioner side of issuing codes.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, guestHeaders, memberHeaders } from "@/test/server-fn";
import {
  hashCode,
  signAdminToken,
  signGuestToken,
  signMemberToken,
  verifyMemberToken,
} from "./session.server";

let mock = createSupabaseMock();

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";
const PARTICIPANT_ID = "00000000-0000-4000-8000-0000000000aa";
const OTHER_ID = "00000000-0000-4000-8000-0000000000bb";
const SALT = "code-salt";
const CODE = "ACDEF4";

function withDb(responses: SupabaseResponses) {
  mock = createSupabaseMock(responses);
}

function codeRow(over: Record<string, unknown> = {}) {
  return {
    data: {
      participant_id: PARTICIPANT_ID,
      code_salt: SALT,
      code_hash: hashCode(SALT, CODE),
      claimed_at: null,
      claim_count: 0,
      ...over,
    },
    error: null,
  };
}

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  withDb({});
});

const GUEST_ID = "00000000-0000-4000-8000-0000000000e1";

describe("claimPlayer", () => {
  async function claim(data: unknown, headers?: Record<string, string>) {
    const { claimPlayer } = await import("./member.functions");
    return callServerFn(claimPlayer, { data, headers });
  }

  it("carries a guest's secrets onto the player they claim", async () => {
    // Pulling a card as a guest and then claiming has to keep the card, or
    // letting guests pull at all is a trap.
    withDb({
      "member_codes.select": codeRow(),
      "participants.select": { data: { name: "Doug" }, error: null },
      "rpc.attach_device_to_player": { data: { name: "Doug", secrets: 2 } },
    });
    await claim(
      { participantId: PARTICIPANT_ID, code: CODE },
      guestHeaders(signGuestToken(GUEST_ID).token),
    );
    expect(mock.client.rpc).toHaveBeenCalledWith("attach_device_to_player", {
      _participant_id: PARTICIPANT_ID,
      _guest_id: GUEST_ID,
    });
  });

  it("takes the guest id from the token, never from the payload", async () => {
    // Otherwise claiming your own player would be a way to harvest somebody
    // else's cards by naming their guest id.
    withDb({
      "member_codes.select": codeRow(),
      "participants.select": { data: { name: "Doug" }, error: null },
      "rpc.attach_device_to_player": { data: { name: "Doug", secrets: 0 } },
    });
    await claim(
      { participantId: PARTICIPANT_ID, code: CODE, guestId: OTHER_ID },
      guestHeaders(signGuestToken(GUEST_ID).token),
    );
    expect(mock.client.rpc).toHaveBeenCalledWith(
      "attach_device_to_player",
      expect.objectContaining({ _guest_id: GUEST_ID }),
    );
  });

  it("does not reach for guest secrets when the device never had a guest session", async () => {
    withDb({
      "member_codes.select": codeRow(),
      "participants.select": { data: { name: "Doug" }, error: null },
    });
    await claim({ participantId: PARTICIPANT_ID, code: CODE });
    // Named, not "no rpc at all": the attempt limiter legitimately calls its
    // own rpcs on every claim — what must not fire without a guest session is
    // anything that carries guest secrets.
    const names = mock.client.rpc.mock.calls.map((c) => c[0] as string);
    expect(names.filter((n) => !n.includes("auth_attempt"))).toEqual([]);
  });

  it("fails loudly when carrying the guest data over fails", async () => {
    // The migration is atomic, so a failure means nothing moved. Codes stay
    // valid after a claim, so surfacing it lets the player simply retry —
    // pretending it worked is how milestone claims got stranded on a dead
    // guest id and paid a second time.
    withDb({
      "member_codes.select": codeRow(),
      "participants.select": { data: { name: "Doug" }, error: null },
      "rpc.attach_device_to_player": { error: { message: "boom" } },
    });
    await expect(
      claim(
        { participantId: PARTICIPANT_ID, code: CODE },
        guestHeaders(signGuestToken(GUEST_ID).token),
      ),
    ).rejects.toThrow(/boom/);
  });

  it("reports a claim stamp that did not land rather than a success", async () => {
    // claimed_at is what makes a player reachable for trade offers. Swallowed,
    // a failed first stamp handed out a working token for a player nobody could
    // send an offer to — and nothing on screen said why.
    withDb({
      "member_codes.select": codeRow(),
      "member_codes.update": { error: { message: "connection lost" } },
      "participants.select": { data: { name: "Doug" }, error: null },
    });
    await expect(
      claim(
        { participantId: PARTICIPANT_ID, code: CODE },
        guestHeaders(signGuestToken(GUEST_ID).token),
      ),
    ).rejects.toThrow(/connection lost/);
    // Thrown before anything moves, so a retry starts from where this one did.
    const names = mock.client.rpc.mock.calls.map((c) => c[0] as string);
    expect(names).not.toContain("attach_device_to_player");
  });

  it("goes ahead when the stamp landed but its answer was lost", async () => {
    // The re-read is what tells the two apart: a write that committed and then
    // lost its response already made the player reachable.
    withDb({
      "member_codes.select": [
        codeRow(),
        { data: { claimed_at: "2026-09-24T10:00:00Z" }, error: null },
      ],
      "member_codes.update": { error: { message: "connection lost" } },
      "participants.select": { data: { name: "Doug" }, error: null },
    });
    const res = (await claim({ participantId: PARTICIPANT_ID, code: CODE })) as { ok: boolean };
    expect(res.ok).toBe(true);
  });

  it("issues a member token for the right code", async () => {
    withDb({
      "member_codes.select": codeRow(),
      "participants.select": { data: { name: "Doug" }, error: null },
    });
    const res = (await claim({ participantId: PARTICIPANT_ID, code: CODE })) as {
      ok: true;
      token: string;
      name: string;
    };
    expect(res.ok).toBe(true);
    expect(res.name).toBe("Doug");
    expect(verifyMemberToken(res.token)?.participantId).toBe(PARTICIPANT_ID);
  });

  it("accepts a code typed in lower case with stray spaces", async () => {
    // Codes are handed out on paper and typed on a phone.
    withDb({
      "member_codes.select": codeRow(),
      "participants.select": { data: { name: "Doug" }, error: null },
    });
    expect(await claim({ participantId: PARTICIPANT_ID, code: " acdef4 " })).toMatchObject({
      ok: true,
    });
  });

  it("returns the same failure for a wrong code and for no code at all", async () => {
    // Otherwise the endpoint enumerates which players have codes issued.
    withDb({ "member_codes.select": codeRow() });
    const wrongCode = await claim({ participantId: PARTICIPANT_ID, code: "WRONG7" });

    withDb({ "member_codes.select": { data: null, error: null } });
    const noRow = await claim({ participantId: PARTICIPANT_ID, code: CODE });

    expect(wrongCode).toEqual({ ok: false, reason: "bad_code" });
    expect(noRow).toEqual(wrongCode);
  });

  it("does not write anything when the code is wrong", async () => {
    withDb({ "member_codes.select": codeRow() });
    await claim({ participantId: PARTICIPANT_ID, code: "WRONG7" });
    expect(mock.callsFor("member_codes", "update")).toHaveLength(0);
  });

  it("locks the claim after too many attempts, before reading the code row", async () => {
    // Even the right code bounces during a lockout, and the code row is never
    // read. The limiter fires before the lookup so a player with no code issued
    // rate-limits exactly like one with a wrong code — the limiter must not
    // become the enumeration channel bad_code closes.
    withDb({
      "rpc.note_auth_attempt": { data: false },
      "member_codes.select": codeRow(),
    });
    expect(await claim({ participantId: PARTICIPANT_ID, code: CODE })).toEqual({
      ok: false,
      reason: "too_many_attempts",
    });
    expect(mock.callsFor("member_codes", "select")).toHaveLength(0);
  });

  it("counts the attempt against the player being claimed", async () => {
    withDb({ "member_codes.select": codeRow() });
    await claim({ participantId: PARTICIPANT_ID, code: "WRONG7" });
    const note = mock.client.rpc.mock.calls.find((c) => c[0] === "note_auth_attempt");
    expect(note?.[1]).toMatchObject({ _kind: "claim", _key: PARTICIPANT_ID });
  });

  it("fails open when the limiter itself is down", async () => {
    withDb({
      "rpc.note_auth_attempt": { data: null, error: { message: "boom" } },
      "member_codes.select": codeRow(),
      "participants.select": { data: { name: "Doug" }, error: null },
    });
    expect(await claim({ participantId: PARTICIPANT_ID, code: CODE })).toMatchObject({ ok: true });
  });

  it("a right code clears the counter; a wrong one leaves it standing", async () => {
    withDb({
      "member_codes.select": codeRow(),
      "participants.select": { data: { name: "Doug" }, error: null },
    });
    await claim({ participantId: PARTICIPANT_ID, code: CODE });
    const clear = mock.client.rpc.mock.calls.find((c) => c[0] === "clear_auth_attempts");
    expect(clear?.[1]).toMatchObject({ _kind: "claim", _key: PARTICIPANT_ID });

    withDb({ "member_codes.select": codeRow() });
    await claim({ participantId: PARTICIPANT_ID, code: "WRONG7" });
    expect(mock.client.rpc.mock.calls.some((c) => c[0] === "clear_auth_attempts")).toBe(false);
  });

  it("stamps claimed_at on the first claim", async () => {
    withDb({
      "member_codes.select": codeRow({ claimed_at: null }),
      "participants.select": { data: { name: "Doug" }, error: null },
    });
    await claim({ participantId: PARTICIPANT_ID, code: CODE });
    const [update] = mock.callsFor("member_codes", "update");
    const payload = update!.payload as Record<string, unknown>;
    expect(payload.claimed_at).toBeTruthy();
    expect(payload.claimed_at).toBe(payload.last_claimed_at);
    expect(payload.claim_count).toBe(1);
  });

  it("keeps the original claimed_at on a re-claim and bumps the counter", async () => {
    // People get new phones and clear browsers; a code stays valid on purpose.
    const first = "2026-07-01T10:00:00.000Z";
    withDb({
      "member_codes.select": codeRow({ claimed_at: first, claim_count: 2 }),
      "participants.select": { data: { name: "Doug" }, error: null },
    });
    await claim({ participantId: PARTICIPANT_ID, code: CODE });
    const payload = mock.callsFor("member_codes", "update")[0]!.payload as Record<string, unknown>;
    expect(payload.claimed_at).toBe(first);
    expect(payload.last_claimed_at).not.toBe(first);
    expect(payload.claim_count).toBe(3);
  });

  it("throws when the code lookup errors, rather than answering bad_code", async () => {
    withDb({ "member_codes.select": { data: null, error: { message: "db down" } } });
    await expect(claim({ participantId: PARTICIPANT_ID, code: CODE })).rejects.toMatchObject({
      message: "db down",
    });
    expect(mock.client.rpc.mock.calls.some((c) => c[0] === "clear_auth_attempts")).toBe(false);
  });

  it("throws when the name lookup errors, rather than signing in as Player", async () => {
    withDb({
      "member_codes.select": codeRow(),
      "participants.select": { data: null, error: { message: "db down" } },
    });
    await expect(claim({ participantId: PARTICIPANT_ID, code: CODE })).rejects.toMatchObject({
      message: "db down",
    });
  });

  it("falls back to a generic name when the participant row is missing", async () => {
    withDb({
      "member_codes.select": codeRow(),
      "participants.select": { data: null, error: null },
    });
    expect(await claim({ participantId: PARTICIPANT_ID, code: CODE })).toMatchObject({
      name: "Player",
    });
  });

  it("needs no session of its own — claiming is how you get one", async () => {
    withDb({
      "member_codes.select": codeRow(),
      "participants.select": { data: { name: "Doug" }, error: null },
    });
    expect(await claim({ participantId: PARTICIPANT_ID, code: CODE })).toMatchObject({ ok: true });
  });

  it("validates its input", async () => {
    await expect(claim({ participantId: "nope", code: CODE })).rejects.toThrow();
    await expect(claim({ participantId: PARTICIPANT_ID, code: "abc" })).rejects.toThrow();
    await expect(claim({ participantId: PARTICIPANT_ID, code: "x".repeat(17) })).rejects.toThrow();
  });
});

describe("getClaimRoster", () => {
  it("reports who has a code and who has actually claimed", async () => {
    withDb({
      "participants.select": {
        data: [
          { id: PARTICIPANT_ID, name: "Doug", nickname: "Dougie" },
          { id: OTHER_ID, name: "Alice", nickname: null },
        ],
        error: null,
      },
      "member_codes.select": {
        data: [
          { participant_id: PARTICIPANT_ID, claimed_at: "2026-07-01T10:00:00Z" },
          { participant_id: OTHER_ID, claimed_at: null },
        ],
        error: null,
      },
    });
    const { getClaimRoster } = await import("./member.functions");
    expect(await callServerFn(getClaimRoster)).toEqual([
      {
        id: PARTICIPANT_ID,
        name: "Doug",
        nickname: "Dougie",
        hasCode: true,
        claimed: true,
        isCollector: false,
        reachable: true,
      },
      // A code was issued but never redeemed.
      {
        id: OTHER_ID,
        name: "Alice",
        nickname: null,
        hasCode: true,
        claimed: false,
        isCollector: false,
        reachable: false,
      },
    ]);
  });

  it("counts a signed-in account as reachable even with no claimed code", async () => {
    // Doug's case in production: an account linked to his player, but the paper
    // code never redeemed. Trading has to reach him — create_trade_offer applies
    // the same OR server-side.
    withDb({
      "participants.select": { data: [{ id: PARTICIPANT_ID, name: "Doug", nickname: null }] },
      "member_codes.select": { data: [{ participant_id: PARTICIPANT_ID, claimed_at: null }] },
      "account_identities.select": { data: [{ participant_id: PARTICIPANT_ID }] },
    });
    const { getClaimRoster } = await import("./member.functions");
    expect(await callServerFn(getClaimRoster)).toEqual([
      {
        id: PARTICIPANT_ID,
        name: "Doug",
        nickname: null,
        hasCode: true,
        // Unchanged: /claim still means the paper code alone.
        claimed: false,
        isCollector: false,
        reachable: true,
      },
    ]);
  });

  it("marks a player with no code row at all", async () => {
    withDb({
      "participants.select": { data: [{ id: PARTICIPANT_ID, name: "Doug", nickname: null }] },
      "member_codes.select": { data: [] },
    });
    const { getClaimRoster } = await import("./member.functions");
    expect(await callServerFn(getClaimRoster)).toEqual([
      {
        id: PARTICIPANT_ID,
        name: "Doug",
        nickname: null,
        hasCode: false,
        claimed: false,
        isCollector: false,
        reachable: false,
      },
    ]);
  });

  it("never returns code material", async () => {
    withDb({
      "participants.select": { data: [{ id: PARTICIPANT_ID, name: "Doug", nickname: null }] },
      "member_codes.select": { data: [{ participant_id: PARTICIPANT_ID, claimed_at: null }] },
    });
    const { getClaimRoster } = await import("./member.functions");
    const rows = await callServerFn<Record<string, unknown>[]>(getClaimRoster);
    for (const row of rows) {
      expect(Object.keys(row)).not.toContain("code_hash");
      expect(Object.keys(row)).not.toContain("code_salt");
    }
  });

  it("survives both queries returning nothing", async () => {
    const { getClaimRoster } = await import("./member.functions");
    expect(await callServerFn(getClaimRoster)).toEqual([]);
  });
});

describe("generateMemberCodes", () => {
  async function generate(data: unknown, headers?: Record<string, string>) {
    const { generateMemberCodes } = await import("./member.functions");
    return callServerFn(generateMemberCodes, { data, headers });
  }

  function adminOk() {
    return adminHeaders(signAdminToken(EVENT_ID).token);
  }

  it("refuses without an admin token", async () => {
    await expect(generate({ eventId: EVENT_ID })).rejects.toThrow("Admin PIN required");
  });

  it("refuses an admin token for a different event", async () => {
    const other = adminHeaders(signAdminToken(OTHER_ID).token);
    await expect(generate({ eventId: EVENT_ID }, other)).rejects.toThrow("Admin PIN required");
  });

  it("mints nothing, writes nothing and still succeeds when nobody is eligible", async () => {
    // The client's count and this target set still are not quite the same set —
    // the button counts one event's roster, this drops anyone inactive or
    // flagged a collector on top of that — so a tap can legitimately arrive with
    // nothing to do. That is a soft, successful nothing, and it must stay one:
    // the panel is what has to notice, and rotating a code nobody asked for
    // would kill a paper slip that is already in somebody's pocket.
    withDb({ "participants.select": { data: [] } });
    const res = (await generate({ eventId: EVENT_ID }, adminOk())) as {
      ok: boolean;
      issued: unknown[];
    };
    expect(res).toEqual({ ok: true, issued: [] });
    expect(mock.callsFor("member_codes", "upsert")).toHaveLength(0);
  });

  it("leaves already-claimed players out of an unclaimed re-issue", async () => {
    withDb({
      "participants.select": {
        data: [
          { id: PARTICIPANT_ID, name: "Doug" },
          { id: OTHER_ID, name: "Alice" },
        ],
      },
      "member_codes.select": {
        data: [{ participant_id: PARTICIPANT_ID, claimed_at: "2026-09-01T00:00:00.000Z" }],
      },
      "event_participants.select": {
        data: [{ participant_id: PARTICIPANT_ID }, { participant_id: OTHER_ID }],
      },
    });
    const res = (await generate({ eventId: EVENT_ID, scope: "unclaimed" }, adminOk())) as {
      issued: { name: string }[];
    };
    expect(res.issued.map((i) => i.name)).toEqual(["Alice"]);
  });

  it("leaves a league player who is not on this combine's roster out of it too", async () => {
    // `participants` and `member_codes` are both league-wide; the panel that
    // calls this is one event, and the number in its confirm dialog is that
    // event's roster. Minting wider than the number the commissioner agreed to
    // rotates codes for players they were never shown — and their paper slips
    // are dead the moment it lands.
    withDb({
      "participants.select": {
        data: [
          { id: PARTICIPANT_ID, name: "Doug" },
          { id: OTHER_ID, name: "Alice" },
        ],
      },
      "member_codes.select": { data: [] },
      "event_participants.select": { data: [{ participant_id: OTHER_ID }] },
    });
    const res = (await generate({ eventId: EVENT_ID, scope: "unclaimed" }, adminOk())) as {
      issued: { name: string }[];
    };
    expect(res.issued.map((i) => i.name)).toEqual(["Alice"]);
    const [written] = mock.callsFor("member_codes", "upsert")[0]!.payload as Record<
      string,
      string
    >[];
    expect(written!.participant_id).toBe(OTHER_ID);
  });

  it("surfaces a failed roster read instead of reporting nobody needs a code", async () => {
    // The read filters the targets, so a failure and an empty combine look the
    // same from here: no targets, no writes, `{ ok: true, issued: [] }` — and a
    // panel that says everyone has already claimed. That is the one answer the
    // commissioner cannot act on, and it hides a broken read behind good news.
    withDb({
      "participants.select": { data: [{ id: PARTICIPANT_ID, name: "Doug" }] },
      "member_codes.select": { data: [] },
      "event_participants.select": { data: null, error: { message: "connection lost" } },
    });
    await expect(generate({ eventId: EVENT_ID, scope: "unclaimed" }, adminOk())).rejects.toThrow(
      "connection lost",
    );
    expect(mock.callsFor("member_codes", "upsert")).toHaveLength(0);
  });

  it("surfaces a failed claimed-players read instead of rotating everyone", async () => {
    // The read that decides who is left alone. Coalesced to empty it says nobody
    // has claimed, and every on-roster player's code is rotated — claimed_at reset,
    // the paper slip in their pocket dead — by a re-issue meant for stragglers.
    withDb({
      "participants.select": { data: [{ id: PARTICIPANT_ID, name: "Doug" }] },
      "member_codes.select": { data: null, error: { message: "connection lost" } },
      "event_participants.select": { data: [{ participant_id: PARTICIPANT_ID }] },
    });
    await expect(generate({ eventId: EVENT_ID, scope: "unclaimed" }, adminOk())).rejects.toThrow(
      "connection lost",
    );
    expect(mock.callsFor("member_codes", "upsert")).toHaveLength(0);
  });

  it("still re-issues for every player when the whole league is asked for", async () => {
    // "Re-issue ALL" promises no number, so it stays league-wide — and must not
    // pick up the roster filter the unclaimed branch just grew.
    withDb({
      "participants.select": {
        data: [
          { id: PARTICIPANT_ID, name: "Doug" },
          { id: OTHER_ID, name: "Alice" },
        ],
      },
      "event_participants.select": { data: [{ participant_id: OTHER_ID }] },
    });
    const res = (await generate({ eventId: EVENT_ID, scope: "all" }, adminOk())) as {
      issued: { name: string }[];
    };
    expect(res.issued.map((i) => i.name)).toEqual(["Doug", "Alice"]);
  });

  it("issues a code per active participant", async () => {
    withDb({
      "participants.select": {
        data: [
          { id: PARTICIPANT_ID, name: "Doug" },
          { id: OTHER_ID, name: "Alice" },
        ],
      },
    });
    const res = (await generate({ eventId: EVENT_ID }, adminOk())) as {
      ok: boolean;
      issued: { participantId: string; name: string; code: string }[];
    };
    expect(res.ok).toBe(true);
    expect(res.issued.map((i) => i.name)).toEqual(["Doug", "Alice"]);
  });

  it("returns the plaintext once and stores only its salted hash", async () => {
    withDb({ "participants.select": { data: [{ id: PARTICIPANT_ID, name: "Doug" }] } });
    const res = (await generate({ eventId: EVENT_ID }, adminOk())) as {
      issued: { code: string }[];
    };
    const [stored] = mock.callsFor("member_codes", "upsert")[0]!.payload as Record<
      string,
      string
    >[];
    expect(stored!.code_hash).not.toContain(res.issued[0]!.code);
    expect(stored!.code_hash).toBe(hashCode(stored!.code_salt!, res.issued[0]!.code));
  });

  it("only emits characters people cannot misread off paper", async () => {
    withDb({
      "participants.select": {
        data: Array.from({ length: 20 }, (_, i) => ({ id: PARTICIPANT_ID, name: `P${i}` })),
      },
    });
    const res = (await generate({ eventId: EVENT_ID }, adminOk())) as {
      issued: { code: string }[];
    };
    for (const { code } of res.issued) {
      expect(code).toMatch(/^[ACDEFGHJKMNPQRTUVWXY34679]{6}$/);
      // 0/O, 1/I/L, 2/Z, 5/S and 8/B are all excluded.
      expect(code).not.toMatch(/[01258BILOSZ]/);
    }
  });

  it("resets the claim record when rotating a code", async () => {
    withDb({ "participants.select": { data: [{ id: PARTICIPANT_ID, name: "Doug" }] } });
    await generate({ eventId: EVENT_ID }, adminOk());
    const [upsert] = mock.callsFor("member_codes", "upsert");
    expect(upsert!.payload).toMatchObject([
      { claimed_at: null, last_claimed_at: null, claim_count: 0 },
    ]);
    expect(upsert!.options).toEqual({ onConflict: "participant_id" });
  });

  it("stamps when the new code was issued, so tokens from before it stop renewing", async () => {
    withDb({ "participants.select": { data: [{ id: PARTICIPANT_ID, name: "Doug" }] } });
    const before = Date.now();
    await generate({ eventId: EVENT_ID }, adminOk());
    const [upsert] = mock.callsFor("member_codes", "upsert");
    const [row] = upsert!.payload as { created_at: string }[];
    expect(Date.parse(row!.created_at)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(row!.created_at)).toBeLessThanOrEqual(Date.now());
  });

  it("writes the whole roster in one statement, so a failure rotates nobody", async () => {
    // The loop this replaced threw on its first failure with earlier upserts
    // already committed. Those players held live codes nobody had ever seen —
    // the plaintext only exists inside the handler — so their paper slips were
    // dead with no recovery short of rotating again.
    withDb({
      "participants.select": {
        data: [
          { id: PARTICIPANT_ID, name: "Doug" },
          { id: OTHER_ID, name: "Alice" },
        ],
      },
    });
    await generate({ eventId: EVENT_ID }, adminOk());
    const upserts = mock.callsFor("member_codes", "upsert");
    expect(upserts).toHaveLength(1);
    expect(upserts[0]!.payload).toHaveLength(2);
  });

  it("reports a failed rotation rather than a list nothing was written for", async () => {
    withDb({
      "participants.select": { data: [{ id: PARTICIPANT_ID, name: "Doug" }] },
      "member_codes.upsert": { error: { message: "connection lost" } },
    });
    await expect(generate({ eventId: EVENT_ID }, adminOk())).rejects.toThrow("connection lost");
  });

  it("issues distinct codes to distinct players", async () => {
    withDb({
      "participants.select": {
        data: Array.from({ length: 13 }, (_, i) => ({ id: `p${i}`, name: `P${i}` })),
      },
    });
    const res = (await generate({ eventId: EVENT_ID }, adminOk())) as {
      issued: { code: string }[];
    };
    expect(new Set(res.issued.map((i) => i.code)).size).toBe(13);
  });

  it("targets only the named participants when given a list", async () => {
    withDb({ "participants.select": { data: [{ id: PARTICIPANT_ID, name: "Doug" }] } });
    await generate({ eventId: EVENT_ID, participantIds: [PARTICIPANT_ID] }, adminOk());
    const [select] = mock.callsFor("participants", "select");
    expect(select!.filters.find((f) => f.method === "in")?.args).toEqual(["id", [PARTICIPANT_ID]]);
  });

  it("leaves collectors out of a per-player re-issue, as the whole-roster one does", async () => {
    // The two branches drifted: the batch one dropped collectors from the day
    // the flag was added, the per-id one never did — and the admin panel's
    // per-row button is the only caller of the per-id branch, forwarding
    // whatever participant id the roster row carries.
    withDb({ "participants.select": { data: [{ id: PARTICIPANT_ID, name: "Doug" }] } });
    await generate({ eventId: EVENT_ID, participantIds: [PARTICIPANT_ID] }, adminOk());
    const [select] = mock.callsFor("participants", "select");
    expect(
      select!.filters.find((f) => f.method === "eq" && f.args[0] === "is_collector")?.args,
    ).toEqual(["is_collector", false]);
  });

  it("leaves collectors out of the whole-roster issue too", async () => {
    withDb({ "participants.select": { data: [{ id: PARTICIPANT_ID, name: "Doug" }] } });
    await generate({ eventId: EVENT_ID }, adminOk());
    const [select] = mock.callsFor("participants", "select");
    expect(
      select!.filters.find((f) => f.method === "eq" && f.args[0] === "is_collector")?.args,
    ).toEqual(["is_collector", false]);
  });

  it("surfaces a write failure rather than reporting codes it never stored", async () => {
    withDb({
      "participants.select": { data: [{ id: PARTICIPANT_ID, name: "Doug" }] },
      "member_codes.upsert": { error: { message: "constraint violation" } },
    });
    await expect(generate({ eventId: EVENT_ID }, adminOk())).rejects.toBeTruthy();
  });

  it("caps the participant list at 64", async () => {
    const ids = Array.from({ length: 65 }, () => PARTICIPANT_ID);
    await expect(generate({ eventId: EVENT_ID, participantIds: ids }, adminOk())).rejects.toThrow();
  });
});

describe("listMemberClaims", () => {
  it("refuses without an admin token", async () => {
    const { listMemberClaims } = await import("./member.functions");
    await expect(callServerFn(listMemberClaims, { data: { eventId: EVENT_ID } })).rejects.toThrow(
      "Admin PIN required",
    );
  });

  it("selects claim status only, never code material", async () => {
    const { listMemberClaims } = await import("./member.functions");
    await callServerFn(listMemberClaims, {
      data: { eventId: EVENT_ID },
      headers: adminHeaders(signAdminToken(EVENT_ID).token),
    });
    const [call] = mock.callsFor("member_codes", "select");
    // The select list is the entire defence here — the handler runs as
    // service_role, so RLS will not save us if it asks for the hash.
    expect(call!.filters).toHaveLength(0);
    expect(mock.client.from).toHaveBeenCalledWith("member_codes");
  });
});

describe("renewMemberSession", () => {
  const DAY = 24 * 60 * 60 * 1000;

  async function renew(headers?: Record<string, string>) {
    const { renewMemberSession } = await import("./member.functions");
    return callServerFn(renewMemberSession, { headers });
  }

  function signedAt(at: number, participantId = PARTICIPANT_ID) {
    const spy = vi.spyOn(Date, "now").mockReturnValue(at);
    try {
      return signMemberToken(participantId).token;
    } finally {
      spy.mockRestore();
    }
  }

  it("re-signs the token for the same participant, for another ninety days", async () => {
    withDb({ "participants.select": { data: { id: PARTICIPANT_ID }, error: null } });
    // Sixty-five days into a ninety-day token: inside the renewal window.
    const old = signedAt(Date.now() - 65 * DAY);
    const res = (await renew(memberHeaders(old))) as {
      ok: true;
      token: string;
      expiresAt: number;
    };
    expect(res.ok).toBe(true);
    expect(res.token).not.toBe(old);
    expect(verifyMemberToken(res.token)?.participantId).toBe(PARTICIPANT_ID);
    expect(verifyMemberToken(res.token)?.expiresAt).toBe(res.expiresAt);
    expect(Math.abs(res.expiresAt - (Date.now() + 90 * DAY))).toBeLessThan(60_000);
  });

  it("looks up the participant named by the verified token", async () => {
    withDb({ "participants.select": { data: { id: OTHER_ID }, error: null } });
    await renew(memberHeaders(signMemberToken(OTHER_ID).token));
    const [call] = mock.callsFor("participants", "select");
    expect(call!.filters).toContainEqual(expect.objectContaining({ args: ["id", OTHER_ID] }));
  });

  it("refuses a device with no member token, before touching the database", async () => {
    await expect(renew()).rejects.toThrow("Claim your player first");
    expect(mock.client.from).not.toHaveBeenCalled();
  });

  it("refuses an expired token: a lapsed session goes back through the code", async () => {
    const expired = signedAt(Date.now() - 91 * DAY);
    await expect(renew(memberHeaders(expired))).rejects.toThrow("Claim your player first");
    expect(mock.client.from).not.toHaveBeenCalled();
  });

  it("refuses a forged token", async () => {
    const [prefix, , exp, sig] = signMemberToken(PARTICIPANT_ID).token.split(".");
    // Somebody else's id under this token's signature.
    const forged = `${prefix}.${OTHER_ID}.${exp}.${sig}`;
    await expect(renew(memberHeaders(forged))).rejects.toThrow("Claim your player first");
  });

  it("refuses a guest or admin token presented as a member one", async () => {
    await expect(renew(memberHeaders(signGuestToken(GUEST_ID).token))).rejects.toThrow(
      "Claim your player first",
    );
    await expect(renew(memberHeaders(signAdminToken(EVENT_ID).token))).rejects.toThrow(
      "Claim your player first",
    );
  });

  it("refuses to extend a token for a player who no longer exists", async () => {
    withDb({ "participants.select": { data: null, error: null } });
    expect(await renew(memberHeaders(signMemberToken(PARTICIPANT_ID).token))).toEqual({
      ok: false,
      reason: "no_player",
    });
  });

  describe("across a code rotation", () => {
    const at = (ms: number) => new Date(ms).toISOString();
    const issued = Date.now() - 65 * DAY;

    function codeRowAt(createdAt: number, claimedAt: number | null) {
      withDb({
        "participants.select": { data: { id: PARTICIPANT_ID }, error: null },
        "member_codes.select": {
          data: {
            created_at: at(createdAt),
            claimed_at: claimedAt === null ? null : at(claimedAt),
          },
          error: null,
        },
      });
    }

    it("refuses a token signed before the current code was issued", async () => {
      // Rotation is how the commissioner takes a player back from a handset;
      // the tokens already out there were left to run out, and renewal must not
      // take that away.
      codeRowAt(issued + 60_000, issued + 120_000);
      expect(await renew(memberHeaders(signedAt(issued)))).toEqual({
        ok: false,
        reason: "rotated",
      });
    });

    it("refuses a token from a code rotated before created_at was stamped", async () => {
      // The legacy row: created_at is the first issue, long before the token,
      // but claimed_at — reset by the rotation, set by the next claim — is after.
      codeRowAt(issued - 30 * DAY, issued + 60_000);
      expect(await renew(memberHeaders(signedAt(issued)))).toEqual({
        ok: false,
        reason: "rotated",
      });
    });

    it("refuses while the current code has never been claimed", async () => {
      // claimed_at is null after a rotation until somebody types the new code,
      // so every token out there came from an older one.
      codeRowAt(issued - 30 * DAY, null);
      expect(await renew(memberHeaders(signedAt(issued)))).toEqual({
        ok: false,
        reason: "rotated",
      });
    });

    it("renews a token signed by the claim of the current code", async () => {
      codeRowAt(issued - 60_000, issued);
      expect(await renew(memberHeaders(signedAt(issued)))).toMatchObject({ ok: true });
      const [call] = mock.callsFor("member_codes", "select");
      expect(call!.filters).toContainEqual(
        expect.objectContaining({ args: ["participant_id", PARTICIPANT_ID] }),
      );
    });

    it("renews a token from a later re-claim of the same code", async () => {
      // Codes stay valid after the first claim; claimed_at keeps that first one.
      codeRowAt(issued - 20 * DAY, issued - 10 * DAY);
      expect(await renew(memberHeaders(signedAt(issued)))).toMatchObject({ ok: true });
    });

    it("renews a member with no code row at all, who has nothing to rotate", async () => {
      withDb({
        "participants.select": { data: { id: PARTICIPANT_ID }, error: null },
        "member_codes.select": { data: null, error: null },
      });
      expect(await renew(memberHeaders(signedAt(issued)))).toMatchObject({ ok: true });
    });

    it("surfaces a failed code lookup rather than renewing on it", async () => {
      withDb({
        "participants.select": { data: { id: PARTICIPANT_ID }, error: null },
        "member_codes.select": { data: null, error: { message: "codes down" } },
      });
      await expect(renew(memberHeaders(signMemberToken(PARTICIPANT_ID).token))).rejects.toThrow(
        "codes down",
      );
    });
  });

  it("surfaces a failed lookup rather than treating it as either answer", async () => {
    withDb({ "participants.select": { data: null, error: { message: "boom" } } });
    await expect(renew(memberHeaders(signMemberToken(PARTICIPANT_ID).token))).rejects.toThrow(
      "boom",
    );
  });
});
