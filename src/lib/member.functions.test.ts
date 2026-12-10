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
const NAMED = { "participants.select": { data: { name: "Doug" }, error: null } };
const RIGHT = { participantId: PARTICIPANT_ID, code: CODE };
const WRONG = { participantId: PARTICIPANT_ID, code: "WRONG7" };
const asGuest = () => guestHeaders(signGuestToken(GUEST_ID).token);
const asAdmin = () => adminHeaders(signAdminToken(EVENT_ID).token);
const rpcNames = () => mock.client.rpc.mock.calls.map((c) => c[0] as string);

describe("claimPlayer", () => {
  async function claim(data: unknown, headers?: Record<string, string>) {
    const { claimPlayer } = await import("./member.functions");
    return callServerFn(claimPlayer, { data, headers });
  }

  it("carries a guest's secrets onto the player they claim, by the token's guest id", async () => {
    // Pulling a card as a guest and then claiming has to keep the card, or
    // letting guests pull at all is a trap. The guest id comes from the token,
    // never the payload: otherwise claiming your own player would be a way to
    // harvest somebody else's cards by naming their guest id.
    withDb({
      "member_codes.select": codeRow(),
      ...NAMED,
      "rpc.attach_device_to_player": { data: { name: "Doug", secrets: 2 } },
    });
    await claim({ ...RIGHT, guestId: OTHER_ID }, asGuest());
    expect(mock.client.rpc).toHaveBeenCalledWith("attach_device_to_player", {
      _participant_id: PARTICIPANT_ID,
      _guest_id: GUEST_ID,
    });
  });

  it("does not reach for guest secrets when the device never had a guest session", async () => {
    withDb({ "member_codes.select": codeRow(), ...NAMED });
    await claim(RIGHT);
    // Named, not "no rpc at all": the attempt limiter legitimately calls its
    // own rpcs on every claim — what must not fire without a guest session is
    // anything that carries guest secrets.
    expect(rpcNames().filter((n) => !n.includes("auth_attempt"))).toEqual([]);
  });

  it("fails loudly when carrying the guest data over fails", async () => {
    // The migration is atomic, so a failure means nothing moved. Codes stay
    // valid after a claim, so surfacing it lets the player simply retry —
    // pretending it worked is how milestone claims got stranded on a dead
    // guest id and paid a second time.
    withDb({
      "member_codes.select": codeRow(),
      ...NAMED,
      "rpc.attach_device_to_player": { error: { message: "boom" } },
    });
    await expect(claim(RIGHT, asGuest())).rejects.toThrow(/boom/);
  });

  it("reports a claim stamp that did not land rather than a success", async () => {
    // claimed_at is what makes a player reachable for trade offers. Swallowed,
    // a failed first stamp handed out a working token for a player nobody could
    // send an offer to — and nothing on screen said why.
    withDb({
      "member_codes.select": codeRow(),
      "member_codes.update": { error: { message: "connection lost" } },
      ...NAMED,
    });
    await expect(claim(RIGHT, asGuest())).rejects.toThrow(/connection lost/);
    // Thrown before anything moves, so a retry starts from where this one did.
    expect(rpcNames()).not.toContain("attach_device_to_player");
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
      ...NAMED,
    });
    expect(await claim(RIGHT)).toMatchObject({ ok: true });
  });

  it("issues a member token for the right code, with no session of its own", async () => {
    // Claiming is how a device gets a session, so it needs none to start.
    withDb({ "member_codes.select": codeRow(), ...NAMED });
    const res = (await claim(RIGHT)) as { ok: true; token: string; name: string };
    expect(res.ok).toBe(true);
    expect(res.name).toBe("Doug");
    expect(verifyMemberToken(res.token)?.participantId).toBe(PARTICIPANT_ID);
  });

  it.each([
    // Codes are handed out on paper and typed on a phone.
    ["a code typed in lower case with stray spaces", {}, " acdef4 "],
    [
      "a claim while the limiter itself is down: it fails open",
      { "rpc.note_auth_attempt": { data: null, error: { message: "boom" } } },
      CODE,
    ],
  ] satisfies [string, SupabaseResponses, string][])("accepts %s", async (_, extra, code) => {
    withDb({ ...extra, "member_codes.select": codeRow(), ...NAMED });
    expect(await claim({ participantId: PARTICIPANT_ID, code })).toMatchObject({ ok: true });
  });

  it("answers a wrong code and a missing code alike, and writes nothing", async () => {
    // Otherwise the endpoint enumerates which players have codes issued.
    withDb({ "member_codes.select": codeRow() });
    const wrongCode = await claim(WRONG);
    expect(mock.callsFor("member_codes", "update")).toHaveLength(0);

    withDb({ "member_codes.select": { data: null, error: null } });
    const noRow = await claim(RIGHT);

    expect(wrongCode).toEqual({ ok: false, reason: "bad_code" });
    expect(noRow).toEqual(wrongCode);
  });

  it("locks the claim after too many attempts, before reading the code row", async () => {
    // Even the right code bounces during a lockout, and the code row is never
    // read. The limiter fires before the lookup so a player with no code issued
    // rate-limits exactly like one with a wrong code — the limiter must not
    // become the enumeration channel bad_code closes.
    withDb({ "rpc.note_auth_attempt": { data: false }, "member_codes.select": codeRow() });
    expect(await claim(RIGHT)).toEqual({ ok: false, reason: "too_many_attempts" });
    expect(mock.callsFor("member_codes", "select")).toHaveLength(0);
  });

  it("counts attempts against the claimed player; only a right code clears them", async () => {
    const argsOf = (name: string) => mock.client.rpc.mock.calls.find((c) => c[0] === name)?.[1];
    withDb({ "member_codes.select": codeRow() });
    await claim(WRONG);
    expect(argsOf("note_auth_attempt")).toMatchObject({ _kind: "claim", _key: PARTICIPANT_ID });
    expect(rpcNames()).not.toContain("clear_auth_attempts");

    withDb({ "member_codes.select": codeRow(), ...NAMED });
    await claim(RIGHT);
    expect(argsOf("clear_auth_attempts")).toMatchObject({ _kind: "claim", _key: PARTICIPANT_ID });
  });

  async function claimStamp(row: Record<string, unknown>) {
    withDb({ "member_codes.select": codeRow(row), ...NAMED });
    await claim(RIGHT);
    return mock.callsFor("member_codes", "update")[0].payload as Record<string, unknown>;
  }

  it("stamps claimed_at on the first claim", async () => {
    const payload = await claimStamp({ claimed_at: null });
    expect(payload.claimed_at).toBeTruthy();
    expect(payload.claimed_at).toBe(payload.last_claimed_at);
    expect(payload.claim_count).toBe(1);
  });

  it("keeps the original claimed_at on a re-claim and bumps the counter", async () => {
    // People get new phones and clear browsers; a code stays valid on purpose.
    const first = "2026-07-01T10:00:00.000Z";
    const payload = await claimStamp({ claimed_at: first, claim_count: 2 });
    expect(payload.claimed_at).toBe(first);
    expect(payload.last_claimed_at).not.toBe(first);
    expect(payload.claim_count).toBe(3);
  });

  it("throws when the code lookup errors, rather than answering bad_code", async () => {
    withDb({ "member_codes.select": { data: null, error: { message: "db down" } } });
    await expect(claim(RIGHT)).rejects.toMatchObject({ message: "db down" });
    expect(rpcNames()).not.toContain("clear_auth_attempts");
  });

  it("throws when the name lookup errors, rather than signing in as Player", async () => {
    withDb({
      "member_codes.select": codeRow(),
      "participants.select": { data: null, error: { message: "db down" } },
    });
    await expect(claim(RIGHT)).rejects.toMatchObject({ message: "db down" });
  });

  it("falls back to a generic name when the participant row is missing", async () => {
    withDb({
      "member_codes.select": codeRow(),
      "participants.select": { data: null, error: null },
    });
    expect(await claim(RIGHT)).toMatchObject({ name: "Player" });
  });

  it.each([
    { participantId: "nope", code: CODE },
    { participantId: PARTICIPANT_ID, code: "abc" },
    { participantId: PARTICIPANT_ID, code: "x".repeat(17) },
  ])("refuses malformed input %o", async (data) => {
    await expect(claim(data)).rejects.toThrow();
  });
});

describe("getClaimRoster", () => {
  async function roster() {
    const { getClaimRoster } = await import("./member.functions");
    return callServerFn<Record<string, unknown>[]>(getClaimRoster);
  }

  const doug = { id: PARTICIPANT_ID, name: "Doug", nickname: null };
  const entry = (over: Record<string, unknown>) => ({
    ...doug,
    hasCode: true,
    claimed: false,
    isCollector: false,
    reachable: false,
    ...over,
  });

  it("reports who has a code and who has actually claimed", async () => {
    withDb({
      "participants.select": {
        data: [
          { ...doug, nickname: "Dougie" },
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
    expect(await roster()).toEqual([
      entry({ nickname: "Dougie", claimed: true, reachable: true }),
      // A code was issued but never redeemed.
      entry({ id: OTHER_ID, name: "Alice" }),
    ]);
  });

  it("counts a signed-in account as reachable even with no claimed code", async () => {
    // Doug's case in production: an account linked to his player, but the paper
    // code never redeemed. Trading has to reach him — create_trade_offer applies
    // the same OR server-side. `claimed` is unchanged: /claim still means the
    // paper code alone.
    withDb({
      "participants.select": { data: [doug] },
      "member_codes.select": { data: [{ participant_id: PARTICIPANT_ID, claimed_at: null }] },
      "account_identities.select": { data: [{ participant_id: PARTICIPANT_ID }] },
    });
    expect(await roster()).toEqual([entry({ claimed: false, reachable: true })]);
  });

  it("marks a player with no code row at all", async () => {
    withDb({ "participants.select": { data: [doug] }, "member_codes.select": { data: [] } });
    expect(await roster()).toEqual([entry({ hasCode: false })]);
  });

  it("never returns code material", async () => {
    withDb({
      "participants.select": { data: [doug] },
      "member_codes.select": { data: [{ participant_id: PARTICIPANT_ID, claimed_at: null }] },
    });
    for (const row of await roster()) {
      expect(Object.keys(row)).not.toContain("code_hash");
      expect(Object.keys(row)).not.toContain("code_salt");
    }
  });

  it("survives both queries returning nothing", async () => {
    expect(await roster()).toEqual([]);
  });
});

describe("generateMemberCodes", () => {
  type Issued = { ok: boolean; issued: { participantId: string; name: string; code: string }[] };

  async function generate(data: unknown, headers: Record<string, string> = asAdmin()) {
    const { generateMemberCodes } = await import("./member.functions");
    return callServerFn<Issued>(generateMemberCodes, { data, headers });
  }
  const names = (res: Issued) => res.issued.map((i) => i.name);
  const upserts = () => mock.callsFor("member_codes", "upsert");

  const DOUG = { data: [{ id: PARTICIPANT_ID, name: "Doug" }] };
  const BOTH = {
    data: [
      { id: PARTICIPANT_ID, name: "Doug" },
      { id: OTHER_ID, name: "Alice" },
    ],
  };
  const collectorFilter = () =>
    mock
      .callsFor("participants", "select")[0]
      .filters.find((f) => f.method === "eq" && f.args[0] === "is_collector")?.args;

  it.each([
    ["no admin token", () => ({})],
    ["an admin token for a different event", () => adminHeaders(signAdminToken(OTHER_ID).token)],
  ])("refuses %s", async (_, headers) => {
    await expect(generate({ eventId: EVENT_ID }, headers())).rejects.toThrow("Admin PIN required");
  });

  it("mints nothing, writes nothing and still succeeds when nobody is eligible", async () => {
    // The client's count and this target set still are not quite the same set —
    // the button counts one event's roster, this drops anyone inactive or
    // flagged a collector on top of that — so a tap can legitimately arrive with
    // nothing to do. That is a soft, successful nothing, and it must stay one:
    // the panel is what has to notice, and rotating a code nobody asked for
    // would kill a paper slip that is already in somebody's pocket.
    withDb({ "participants.select": { data: [] } });
    expect(await generate({ eventId: EVENT_ID })).toEqual({ ok: true, issued: [] });
    expect(upserts()).toHaveLength(0);
  });

  it("leaves already-claimed players out of an unclaimed re-issue", async () => {
    withDb({
      "participants.select": BOTH,
      "member_codes.select": {
        data: [{ participant_id: PARTICIPANT_ID, claimed_at: "2026-09-01T00:00:00.000Z" }],
      },
      "event_participants.select": {
        data: [{ participant_id: PARTICIPANT_ID }, { participant_id: OTHER_ID }],
      },
    });
    expect(names(await generate({ eventId: EVENT_ID, scope: "unclaimed" }))).toEqual(["Alice"]);
  });

  it("leaves a league player who is not on this combine's roster out of it too", async () => {
    // `participants` and `member_codes` are both league-wide; the panel that
    // calls this is one event, and the number in its confirm dialog is that
    // event's roster. Minting wider than the number the commissioner agreed to
    // rotates codes for players they were never shown — and their paper slips
    // are dead the moment it lands.
    withDb({
      "participants.select": BOTH,
      "member_codes.select": { data: [] },
      "event_participants.select": { data: [{ participant_id: OTHER_ID }] },
    });
    expect(names(await generate({ eventId: EVENT_ID, scope: "unclaimed" }))).toEqual(["Alice"]);
    const [written] = upserts()[0].payload as Record<string, string>[];
    expect(written.participant_id).toBe(OTHER_ID);
  });

  it.each([
    // The read filters the targets, so a failure and an empty combine look the
    // same from here: no targets, no writes, `{ ok: true, issued: [] }` — and a
    // panel that says everyone has already claimed. That is the one answer the
    // commissioner cannot act on, and it hides a broken read behind good news.
    [
      "roster",
      {
        "member_codes.select": { data: [] },
        "event_participants.select": { data: null, error: { message: "connection lost" } },
      },
    ],
    // The read that decides who is left alone. Coalesced to empty it says nobody
    // has claimed, and every on-roster player's code is rotated — claimed_at reset,
    // the paper slip in their pocket dead — by a re-issue meant for stragglers.
    [
      "claimed-players",
      {
        "member_codes.select": { data: null, error: { message: "connection lost" } },
        "event_participants.select": { data: [{ participant_id: PARTICIPANT_ID }] },
      },
    ],
  ] satisfies [string, SupabaseResponses][])(
    "surfaces a failed %s read instead of guessing who needs a code",
    async (_, reads) => {
      withDb({ "participants.select": DOUG, ...reads });
      await expect(generate({ eventId: EVENT_ID, scope: "unclaimed" })).rejects.toThrow(
        "connection lost",
      );
      expect(upserts()).toHaveLength(0);
    },
  );

  it("still re-issues for every player when the whole league is asked for", async () => {
    // "Re-issue ALL" promises no number, so it stays league-wide — and must not
    // pick up the roster filter the unclaimed branch just grew.
    withDb({
      "participants.select": BOTH,
      "event_participants.select": { data: [{ participant_id: OTHER_ID }] },
    });
    expect(names(await generate({ eventId: EVENT_ID, scope: "all" }))).toEqual(["Doug", "Alice"]);
  });

  it("issues a code per active participant, in one statement so a failure rotates nobody", async () => {
    // The loop this replaced threw on its first failure with earlier upserts
    // already committed. Those players held live codes nobody had ever seen —
    // the plaintext only exists inside the handler — so their paper slips were
    // dead with no recovery short of rotating again.
    withDb({ "participants.select": BOTH });
    const res = await generate({ eventId: EVENT_ID });
    expect(res.ok).toBe(true);
    expect(names(res)).toEqual(["Doug", "Alice"]);
    expect(upserts()).toHaveLength(1);
    expect(upserts()[0].payload).toHaveLength(2);
  });

  it("stores only a salted hash, resets the claim record and stamps the issue", async () => {
    // The plaintext is returned once. created_at is what stops tokens from
    // before this code renewing.
    withDb({ "participants.select": DOUG });
    const before = Date.now();
    const res = await generate({ eventId: EVENT_ID });
    const [upsert] = upserts();
    const [stored] = upsert.payload as Record<string, string>[];
    expect(stored.code_hash).not.toContain(res.issued[0].code);
    expect(stored.code_hash).toBe(hashCode(stored.code_salt, res.issued[0].code));
    expect(upsert.payload).toMatchObject([
      { claimed_at: null, last_claimed_at: null, claim_count: 0 },
    ]);
    expect(upsert.options).toEqual({ onConflict: "participant_id" });
    expect(Date.parse(stored.created_at)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(stored.created_at)).toBeLessThanOrEqual(Date.now());
  });

  it("reports a failed rotation rather than a list nothing was written for", async () => {
    withDb({
      "participants.select": DOUG,
      "member_codes.upsert": { error: { message: "connection lost" } },
    });
    await expect(generate({ eventId: EVENT_ID })).rejects.toThrow("connection lost");
  });

  it("issues distinct codes, only in characters people cannot misread off paper", async () => {
    withDb({
      "participants.select": {
        data: Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, name: `P${i}` })),
      },
    });
    const res = await generate({ eventId: EVENT_ID });
    expect(new Set(res.issued.map((i) => i.code)).size).toBe(20);
    for (const { code } of res.issued) {
      expect(code).toMatch(/^[ACDEFGHJKMNPQRTUVWXY34679]{6}$/);
      // 0/O, 1/I/L, 2/Z, 5/S and 8/B are all excluded.
      expect(code).not.toMatch(/[01258BILOSZ]/);
    }
  });

  it("targets only the named participants when given a list", async () => {
    withDb({ "participants.select": DOUG });
    await generate({ eventId: EVENT_ID, participantIds: [PARTICIPANT_ID] });
    const [select] = mock.callsFor("participants", "select");
    expect(select.filters.find((f) => f.method === "in")?.args).toEqual(["id", [PARTICIPANT_ID]]);
  });

  it.each([
    // The two branches drifted: the batch one dropped collectors from the day
    // the flag was added, the per-id one never did — and the admin panel's
    // per-row button is the only caller of the per-id branch, forwarding
    // whatever participant id the roster row carries.
    ["a per-player re-issue", { eventId: EVENT_ID, participantIds: [PARTICIPANT_ID] }],
    ["the whole-roster issue", { eventId: EVENT_ID }],
  ])("leaves collectors out of %s", async (_, data) => {
    withDb({ "participants.select": DOUG });
    await generate(data);
    expect(collectorFilter()).toEqual(["is_collector", false]);
  });

  it("caps the participant list at 64", async () => {
    const ids = Array.from({ length: 65 }, () => PARTICIPANT_ID);
    await expect(generate({ eventId: EVENT_ID, participantIds: ids })).rejects.toThrow();
  });
});

describe("listMemberClaims", () => {
  async function list(headers?: Record<string, string>) {
    const { listMemberClaims } = await import("./member.functions");
    return callServerFn(listMemberClaims, { data: { eventId: EVENT_ID }, headers });
  }

  it("refuses without an admin token", async () => {
    await expect(list()).rejects.toThrow("Admin PIN required");
  });

  it("selects claim status only, never code material", async () => {
    await list(asAdmin());
    const [call] = mock.callsFor("member_codes", "select");
    // The select list is the entire defence here — the handler runs as
    // service_role, so RLS will not save us if it asks for the hash.
    expect(call.filters).toHaveLength(0);
    expect(mock.client.from).toHaveBeenCalledWith("member_codes");
  });
});

describe("renewMemberSession", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const FOUND = { "participants.select": { data: { id: PARTICIPANT_ID }, error: null } };

  async function renew(headers?: Record<string, string>) {
    const { renewMemberSession } = await import("./member.functions");
    return callServerFn(renewMemberSession, { headers });
  }
  const asMember = (token = signMemberToken(PARTICIPANT_ID).token) => memberHeaders(token);

  function signedAt(at: number, participantId = PARTICIPANT_ID) {
    const spy = vi.spyOn(Date, "now").mockReturnValue(at);
    try {
      return signMemberToken(participantId).token;
    } finally {
      spy.mockRestore();
    }
  }

  it("re-signs the token for the same participant, for another ninety days", async () => {
    withDb(FOUND);
    // Sixty-five days into a ninety-day token: inside the renewal window.
    const old = signedAt(Date.now() - 65 * DAY);
    const res = (await renew(asMember(old))) as { ok: true; token: string; expiresAt: number };
    expect(res.ok).toBe(true);
    expect(res.token).not.toBe(old);
    expect(verifyMemberToken(res.token)?.participantId).toBe(PARTICIPANT_ID);
    expect(verifyMemberToken(res.token)?.expiresAt).toBe(res.expiresAt);
    expect(Math.abs(res.expiresAt - (Date.now() + 90 * DAY))).toBeLessThan(60_000);
  });

  it("looks up the participant named by the verified token", async () => {
    withDb({ "participants.select": { data: { id: OTHER_ID }, error: null } });
    await renew(asMember(signMemberToken(OTHER_ID).token));
    const [call] = mock.callsFor("participants", "select");
    expect(call.filters).toContainEqual(expect.objectContaining({ args: ["id", OTHER_ID] }));
  });

  it.each([
    ["a device with no member token", () => undefined],
    // A lapsed session goes back through the code.
    ["an expired token", () => asMember(signedAt(Date.now() - 91 * DAY))],
    [
      // Somebody else's id under this token's signature.
      "a forged token",
      () => {
        const [prefix, , exp, sig] = signMemberToken(PARTICIPANT_ID).token.split(".");
        return asMember(`${prefix}.${OTHER_ID}.${exp}.${sig}`);
      },
    ],
    ["a guest token presented as a member one", () => asMember(signGuestToken(GUEST_ID).token)],
    ["an admin token presented as a member one", () => asMember(signAdminToken(EVENT_ID).token)],
  ])("refuses %s, before touching the database", async (_, headers) => {
    await expect(renew(headers())).rejects.toThrow("Claim your player first");
    expect(mock.client.from).not.toHaveBeenCalled();
  });

  it("refuses to extend a token for a player who no longer exists", async () => {
    withDb({ "participants.select": { data: null, error: null } });
    expect(await renew(asMember())).toEqual({ ok: false, reason: "no_player" });
  });

  it.each([
    ["participant", { "participants.select": { data: null, error: { message: "boom" } } }],
    ["code", { ...FOUND, "member_codes.select": { data: null, error: { message: "boom" } } }],
  ] satisfies [string, SupabaseResponses][])(
    "surfaces a failed %s lookup rather than renewing on it",
    async (_, responses) => {
      withDb(responses);
      await expect(renew(asMember())).rejects.toThrow("boom");
    },
  );

  describe("across a code rotation", () => {
    const at = (ms: number) => new Date(ms).toISOString();
    const issued = Date.now() - 65 * DAY;
    const codeRowAt = (createdAt: number, claimedAt: number | null) => ({
      ...FOUND,
      "member_codes.select": {
        data: { created_at: at(createdAt), claimed_at: claimedAt === null ? null : at(claimedAt) },
        error: null,
      },
    });

    it.each([
      // Rotation is how the commissioner takes a player back from a handset;
      // the tokens already out there were left to run out, and renewal must not
      // take that away.
      ["a token signed before the current code was issued", issued + 60_000, issued + 120_000],
      // The legacy row: created_at is the first issue, long before the token,
      // but claimed_at — reset by the rotation, set by the next claim — is after.
      [
        "a token from a code rotated before created_at was stamped",
        issued - 30 * DAY,
        issued + 60_000,
      ],
      // claimed_at is null after a rotation until somebody types the new code,
      // so every token out there came from an older one.
      ["while the current code has never been claimed", issued - 30 * DAY, null],
    ])("refuses %s", async (_, createdAt, claimedAt) => {
      withDb(codeRowAt(createdAt, claimedAt));
      expect(await renew(asMember(signedAt(issued)))).toEqual({ ok: false, reason: "rotated" });
    });

    it.each([
      ["a token signed by the claim of the current code", codeRowAt(issued - 60_000, issued)],
      // Codes stay valid after the first claim; claimed_at keeps that first one.
      [
        "a token from a later re-claim of the same code",
        codeRowAt(issued - 20 * DAY, issued - 10 * DAY),
      ],
      [
        "a member with no code row at all, who has nothing to rotate",
        { ...FOUND, "member_codes.select": { data: null, error: null } },
      ],
    ] satisfies [string, SupabaseResponses][])("renews %s", async (_, responses) => {
      withDb(responses);
      expect(await renew(asMember(signedAt(issued)))).toMatchObject({ ok: true });
      const [call] = mock.callsFor("member_codes", "select");
      expect(call.filters).toContainEqual(
        expect.objectContaining({ args: ["participant_id", PARTICIPANT_ID] }),
      );
    });
  });
});
