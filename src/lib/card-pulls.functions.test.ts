// The player-card pull count.
//
// The database suite proves a row count is a people count. What is checked here
// is that the writes can never be attributed to somebody other than the token
// holder, and that the public read never hands back a participant id — the
// aggregate is public, the rows behind it are not.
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
const ME = "00000000-0000-4000-8000-0000000000aa";
const THEM = "00000000-0000-4000-8000-0000000000bb";
const OTHER_EVENT = "00000000-0000-4000-8000-0000000000fe";
const CARD_A = "00000000-0000-4000-8000-00000000ca01";
const CARD_B = "00000000-0000-4000-8000-00000000ca02";

function withDb(responses: SupabaseResponses = {}) {
  mock = createSupabaseMock(responses);
}

const asMe = () => memberHeaders(signMemberToken(ME).token);

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  withDb();
});

type Headers = Record<string, string>;
type Mod = typeof import("./card-pulls.functions");

async function call<T = unknown>(name: keyof Mod, data?: unknown, headers: Headers = asMe()) {
  const mod = await import("./card-pulls.functions");
  return callServerFn<T>(mod[name] as Parameters<typeof callServerFn>[0], { data, headers });
}

const roster = (...ids: string[]) => ({
  "event_participants.select": { data: ids.map((id) => ({ id })) },
});
const pulled = (...cards: string[]) => ({
  "card_pulls.select": { data: cards.map((event_participant_id) => ({ event_participant_id })) },
});
/** The ledger read's `.in(...)`, which is what keeps it to one event's cards. */
const pullsScope = () =>
  mock.callsFor("card_pulls", "select")[0].filters.find((f) => f.method === "in")?.args;

describe("getCardPullCounts", () => {
  // Readable without a member token — the count is public, the rows are not.
  const counts = () => call<Record<string, number>>("getCardPullCounts", { eventId: EVENT_ID }, {});

  it("counts rows per card, because one row is one person, for anybody", async () => {
    withDb({ ...roster(CARD_A, CARD_B), ...pulled(CARD_A, CARD_A, CARD_B) });
    const res = await counts();
    expect(res).toEqual({ [CARD_A]: 2, [CARD_B]: 1 });
    // The leak guard. The aggregate is public; who packed what is not, and it
    // must not be in the response even in a shape nobody renders.
    expect(JSON.stringify(res)).not.toContain("participant_id");
    expect(Object.values(res).every((v) => typeof v === "number")).toBe(true);
  });

  it("scopes to the event's own cards, so it cannot enumerate another one", async () => {
    withDb({ ...roster(CARD_A), ...pulled() });
    await counts();
    expect(mock.eqValue(mock.callsFor("event_participants", "select")[0], "event_id")).toBe(
      EVENT_ID,
    );
    expect(pullsScope()).toEqual(["event_participant_id", [CARD_A]]);
  });

  it("does not touch the ledger at all for an event with no roster", async () => {
    withDb(roster());
    expect(await counts()).toEqual({});
    expect(mock.callsFor("card_pulls")).toHaveLength(0);
  });
});

describe("getMyCardStats", () => {
  type Stats = {
    packsOpened: number;
    firstPackOn: string | null;
    lastPackOn: string | null;
    cards: { eventParticipantId: string; pullCount: number; edition: string }[];
  };
  const stats = (data: object = {}, headers?: Headers) =>
    call<Stats>("getMyCardStats", { eventId: EVENT_ID, ...data }, headers);
  const twoPacks = { data: [{ opened_on: "2026-07-29" }, { opened_on: "2026-07-31" }] };
  const NOTHING_YET = { ...roster(CARD_A), "pack_opens.select": { data: [] }, ...pulled() };

  it("refuses an unclaimed caller, unlike its neighbours", async () => {
    // The private half of card_pulls. `getCardPullCounts` serves everyone because
    // it is an aggregate; this returns rows, so there has to be a member behind it.
    await expect(stats({}, {})).rejects.toThrow();
  });

  it("returns your packs and your cards", async () => {
    withDb({
      ...roster(CARD_A, CARD_B),
      "pack_opens.select": twoPacks,
      "card_pulls.select": {
        data: [
          { event_participant_id: CARD_A, pull_count: 3, edition: "platinum", first_pulled_at: "2026-07-29T10:00:00Z" }, // prettier-ignore
          { event_participant_id: CARD_B, pull_count: 1, edition: "standard", first_pulled_at: "2026-07-31T10:00:00Z" }, // prettier-ignore
        ],
      },
    });
    const res = await stats();
    expect(res.packsOpened).toBe(2);
    expect(res.firstPackOn).toBe("2026-07-29");
    expect(res.lastPackOn).toBe("2026-07-31");
    expect(res.cards).toHaveLength(2);
    expect(res.cards[0]).toEqual({
      eventParticipantId: CARD_A,
      pullCount: 3,
      edition: "platinum",
      firstPulledAt: "2026-07-29T10:00:00Z",
    });
    expect(res.cards[1].edition).toBe("standard");
  });

  it("reads only the token holder's rows for this event, finish included", async () => {
    // The finish column is the only record of a finish once the device forgets
    // it, so a select that drops it would silently reset everyone's collection to
    // standard the first time a merge ran. The `.in(...)` keeps it to this event,
    // so it cannot enumerate another one.
    withDb(NOTHING_YET);
    await stats({ participantId: THEM });
    const [pulls] = mock.callsFor("card_pulls", "select");
    expect(pulls.columns).toContain("edition");
    expect(mock.eqValue(pulls, "participant_id")).toBe(ME);
    expect(mock.eqValue(mock.callsFor("pack_opens", "select")[0], "participant_id")).toBe(ME);
    expect(pullsScope()).toEqual(["event_participant_id", [CARD_A]]);
  });

  it("still reports packs for an event with no roster", async () => {
    // The pack count is about the person, not the roster — an event stripped back
    // to nothing must not erase what they opened.
    withDb({ ...roster(), "pack_opens.select": twoPacks });
    expect(await stats()).toMatchObject({ packsOpened: 2, cards: [] });
    expect(mock.callsFor("card_pulls")).toHaveLength(0);
  });

  it("reports nothing rather than nulls for a member who has never opened a pack, and no total", async () => {
    // Exact keys, because of the rule from the header of card-pulls.ts: the
    // "of 18" a screen shows comes from the roster it already has, never from a
    // response.
    withDb(NOTHING_YET);
    expect(await stats()).toEqual({
      packsOpened: 0,
      firstPackOn: null,
      lastPackOn: null,
      cards: [],
    });
  });
});

describe("grantCard", () => {
  // The only thing between a timed-out request, or a thumb on a phone in a
  // garden, and a real second copy used to be a per-row spinner — which does not
  // survive a reload, in a game whose whole economy is scarcity.
  const grant = (eventId = EVENT_ID) =>
    call(
      "grantCard",
      { eventId, participantId: ME, eventParticipantId: CARD_A, grantKey: "grant-key-1" },
      adminHeaders(signAdminToken(EVENT_ID).token),
    );

  it.each([
    ["a fresh copy", { copies: 2, repeat: false }],
    ["a replayed key rather than a fresh copy", { copies: 1, repeat: true }],
  ])(
    "carries the grant key and the token's event into the database, reporting %s",
    async (_, answer) => {
      // `requireAdmin(eventId)` proves the caller runs THIS combine and nothing
      // more. Dropping the event after that check left the RPC asking only whether
      // the two ids existed, so the token's whole point — one commissioner, one
      // event — stopped at the guard and never reached the write.
      withDb({ "rpc.grant_card_copy_once": { data: answer } });
      expect(await grant()).toMatchObject(answer);
      expect(mock.rpcCalls("grant_card_copy_once")[0]).toMatchObject({
        _grant_key: "grant-key-1",
        _participant_id: ME,
        _event_participant_id: CARD_A,
        _event_id: EVENT_ID,
      });
    },
  );

  it("takes the event from the token's own check, never from anywhere else", async () => {
    // Belt to the braces above: `data.eventId` is the value requireAdmin just
    // verified the token against, so an id in the payload can only ever be the
    // one the caller is already authorized for.
    withDb({ "rpc.grant_card_copy_once": { data: { copies: 1, repeat: false } } });
    await expect(grant(OTHER_EVENT)).rejects.toThrow("Admin PIN required");
    expect(mock.rpcCalls("grant_card_copy_once")).toHaveLength(0);
  });
});

describe("adoptCollection", () => {
  const adopt = (data: object, headers?: Headers) => call("adoptCollection", data, headers);

  it("adopts for the token holder and never sends a finish", async () => {
    // A phone from before the change still posts `editions` beside the ids.
    // Tolerated and dropped: the RPC files every adopted copy as standard, and
    // the handler must not hand it anything it could be tempted to read.
    withDb({ "rpc.adopt_card_copies": { data: 2 } });
    const res = await adopt({
      eventParticipantIds: [CARD_A, CARD_B],
      editions: ["platinum", "gold"],
    });
    expect(res).toEqual({ ok: true, adopted: 2 });
    expect(mock.client.rpc).toHaveBeenCalledWith("adopt_card_copies", {
      _participant_id: ME,
      _event_participant_ids: [CARD_A, CARD_B],
      _editions: null,
    });
  });

  const tooMany = Array.from(
    { length: 65 },
    (_, i) => `00000000-0000-4000-8000-0000000000${(i + 10).toString(16).padStart(2, "0")}`,
  );
  it.each([
    ["a caller with no member token", [CARD_A], {}, "Claim your player first"],
    ["an empty list", [], undefined, ""],
    ["a 65th card", tooMany, undefined, ""],
  ])("refuses %s before Postgres sees it", async (_, ids, headers, message) => {
    await expect(adopt({ eventParticipantIds: ids }, headers)).rejects.toThrow(message);
    expect(mock.client.rpc).not.toHaveBeenCalled();
  });

  it("surfaces the RPC's own message", async () => {
    withDb({ "rpc.adopt_card_copies": { error: { message: "nope" } } });
    await expect(adopt({ eventParticipantIds: [CARD_A] })).rejects.toThrow("nope");
  });
});
