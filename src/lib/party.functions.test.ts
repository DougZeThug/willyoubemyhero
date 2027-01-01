// A party's list. The code on the wall is as good as an invitation, so who may read it comes first;
// what being on the list is worth is Postgres's, and tested there (tests/db/party-sets.test.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, guestHeaders, memberHeaders } from "@/test/server-fn";
import type { Party } from "./party";
import { signAdminToken, signGuestToken, signMemberToken } from "./session.server";

let mock = createSupabaseMock();
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";
const OTHER_EVENT = "00000000-0000-4000-8000-0000000000fe";
const ALICE = "00000000-0000-4000-8000-0000000000aa";
const BOB = "00000000-0000-4000-8000-0000000000bb";
const GUEST = "00000000-0000-4000-8000-0000000000e1";
const ROW = "00000000-0000-4000-8000-0000000000c1";

function withDb(responses: SupabaseResponses = {}) {
  mock = createSupabaseMock({ "events.select": { data: { id: EVENT_ID } }, ...responses });
}

type Mod = typeof import("./party.functions");
async function call<T = unknown>(name: keyof Mod, headers: Record<string, string>, data?: unknown) {
  const mod = await import("./party.functions");
  return callServerFn<T>(mod[name] as Parameters<typeof callServerFn>[0], { data, headers });
}
const admin = () => adminHeaders(signAdminToken(EVENT_ID).token);
const member = () => memberHeaders(signMemberToken(ALICE).token);

beforeEach(() => withDb());

describe("who may touch the list", () => {
  const inputs = {
    getParties: undefined,
    addPartyGuest: { set: "party", participantId: ALICE },
    removePartyGuest: { id: ROW },
    keepPartyOpen: { set: "party" },
  } satisfies Partial<Record<keyof Mod, unknown>>;
  const callers = [
    ["an anonymous caller", {}],
    ["a member", member()],
    ["a PIN for some other event", adminHeaders(signAdminToken(OTHER_EVENT).token)],
  ] as const;

  it.each(
    (Object.keys(inputs) as (keyof typeof inputs)[]).flatMap((name) =>
      callers.map(([who, headers]) => [name, who, headers] as const),
    ),
  )("%s refuses %s", async (name, _, headers) => {
    await expect(call(name, headers, inputs[name])).rejects.toThrow("Admin PIN required");
    expect(mock.calls.filter((c) => c.table !== "events" && c.table !== "member_codes")).toEqual(
      [],
    );
    expect(mock.client.rpc).not.toHaveBeenCalled();
  });
});

describe("checkInToParty", () => {
  it.each([
    ["a player", member(), { _participant_id: ALICE, _guest_id: null }],
    ["a guest", guestHeaders(signGuestToken(GUEST).token), { _participant_id: null, _guest_id: GUEST }], // prettier-ignore
  ])("puts %s on the list, by their token and nothing they send", async (_, headers, who) => {
    withDb({ "rpc.check_in_to_party": { data: { ok: true, lateCardIds: [] } } });
    const sent = { pass: "TESTC0DE99", participantId: BOB };
    expect(await call("checkInToParty", headers, sent)).toEqual({
      ok: true,
      lateCardIds: [],
      promise: null,
    });
    expect(mock.client.rpc).toHaveBeenCalledWith("check_in_to_party", {
      ...who,
      _code: "TESTC0DE99",
    });
  });

  it("needs somebody to put on it", async () => {
    await expect(call("checkInToParty", {}, { pass: "TESTC0DE99" })).rejects.toThrow();
    expect(mock.client.rpc).not.toHaveBeenCalled();
  });

  it("hands on what the database says about the code", async () => {
    withDb({ "rpc.check_in_to_party": { data: { ok: false, reason: "over" } } });
    expect(await call("checkInToParty", member(), { pass: "X" })).toEqual({
      ok: false,
      reason: "over",
    });
  });

  describe("with a pack to come that promises cards of the party", () => {
    const onIt = { data: { ok: true, lateCardIds: [] } };
    /** The set's cards, each by when it comes out. */
    const cards = (...out: (string | null)[]) => ({
      "secret_cards.select": { data: out.map((goes_live_at) => ({ goes_live_at })) },
    });
    const AT_12_01 = "2027-06-01T04:01:00+00:00";
    const planned = (over: SupabaseResponses = {}) =>
      withDb({
        "rpc.check_in_to_party": onIt,
        "party_sets.select": { data: { collection: "party" } },
        "special_packs.select": { data: [{ day: "2027-06-01", card_count: 5, promised_count: 2 }] },
        ...cards(AT_12_01, AT_12_01, AT_12_01),
        ...over,
      });

    it("tells whoever is on the list what it is set to, and changes nothing about it", async () => {
      vi.useFakeTimers({ now: new Date("2027-06-01T03:30:00Z"), toFake: ["Date"] });
      try {
        planned();
        const guest = guestHeaders(signGuestToken(GUEST).token);
        expect(await call("checkInToParty", guest, { pass: " testc0de99 " })).toEqual({
          ok: true,
          lateCardIds: [],
          promise: { day: "2027-06-01", cards: 5, promised: 2 },
        });
      } finally {
        vi.useRealTimers();
      }
      expect(mock.callsFor("party_sets", "select")[0]?.filters).toContainEqual({
        method: "eq",
        args: ["code", "TESTC0DE99"],
      });
      const [packs] = mock.callsFor("special_packs", "select");
      expect(packs?.filters).toContainEqual({ method: "eq", args: ["promised_set", "party"] });
      // By the league's day, which was still the one before.
      expect(packs?.filters).toContainEqual({ method: "gte", args: ["day", "2027-05-31"] });
      expect(mock.calls.filter((c) => c.op !== "select")).toEqual([]);
    });

    it.each([
      ["one card of it that is out", [null], 1],
      ["one that comes out when the pack opens", [AT_12_01], 1],
      ["a second one only in the evening", [AT_12_01, "2027-06-01T23:00:00+00:00"], 1],
      ["the other one the day after", [null, "2027-06-02T04:00:00+00:00"], 1],
      ["none before the day is over", ["2027-06-02T04:00:00+00:00"], null],
      ["none at all", [], null],
    ])("promises no more than the pack will find: %s", async (_, out, promised) => {
      vi.useFakeTimers({ now: new Date("2027-06-01T03:30:00Z"), toFake: ["Date"] });
      try {
        planned(cards(...out));
        const res = await call("checkInToParty", member(), { pass: "TESTC0DE99" });
        expect(res).toMatchObject({
          ok: true,
          promise: promised && { day: "2027-06-01", cards: 5, promised },
        });
      } finally {
        vi.useRealTimers();
      }
      // The cards open_pack draws from: switched on, with a picture and a weight.
      expect(mock.callsFor("secret_cards", "select")[0]?.filters).toEqual(
        expect.arrayContaining([
          { method: "eq", args: ["collection", "party"] },
          { method: "eq", args: ["active", true] },
          { method: "not", args: ["art_path", "is", null] },
          { method: "gt", args: ["weight", 0] },
        ]),
      );
    });

    it.each(["unknown", "over"])("does not look for somebody it is not for: %s", async (reason) => {
      planned({ "rpc.check_in_to_party": { data: { ok: false, reason } } });
      expect(await call("checkInToParty", member(), { pass: "X" })).toEqual({ ok: false, reason });
      expect(mock.calls.filter((c) => c.table !== "events" && c.table !== "member_codes")).toEqual(
        [],
      );
    });

    it.each(["party_sets.select", "special_packs.select", "secret_cards.select"])(
      "keeps them on the list when it cannot be read: %s",
      async (read) => {
        planned({ [read]: { data: null, error: { message: "down" } } });
        expect(await call("checkInToParty", member(), { pass: "TESTC0DE99" })).toEqual({
          ok: true,
          lateCardIds: [],
          promise: null,
        });
      },
    );
  });

  // An answer would be shown. A failure is asked again, by then as the player they have become.
  it("fails for a guest who has just become a player", async () => {
    withDb({ "rpc.check_in_to_party": { data: { ok: false, reason: "claimed" } } });
    await expect(call("checkInToParty", member(), { pass: "X" })).rejects.toThrow(/signing you in/);
  });
});

describe("getParties", () => {
  const guest = (id: string, participant_id: string | null, minute: number, by_hand = false) => ({
    id,
    participant_id,
    by_hand,
    arrived_at: `2026-06-01T20:0${minute}:00Z`,
  });

  it("names who is on the list in the order they came, and who can still be added", async () => {
    withDb({
      "party_sets.select": {
        data: [
          {
            collection: "party",
            code: "TESTC0DE99",
            closes_at: "2026-06-02T04:00:00Z",
            secret_collections: { label: "Garden Party" },
            party_guests: [guest("g2", BOB, 5, true), guest("g3", null, 3), guest("g1", ALICE, 1)],
          },
        ],
      },
      "participants.select": {
        data: [
          { id: ALICE, name: "Alice" },
          { id: BOB, name: "Bob" },
          { id: GUEST, name: "Carol" },
        ],
      },
    });
    expect(await call<Party[]>("getParties", admin())).toEqual([
      {
        set: "party",
        label: "Garden Party",
        code: "TESTC0DE99",
        closesAt: "2026-06-02T04:00:00Z",
        guests: [
          { id: "g1", name: "Alice", byHand: false },
          { id: "g2", name: "Bob", byHand: true },
        ],
        nameless: 1,
        others: [{ id: GUEST, name: "Carol" }],
      },
    ]);
  });

  // The code can be days ahead of a database that is changed by hand.
  it("has none on a database that has never heard of one, and says so of no other failure", async () => {
    withDb({ "party_sets.select": { error: { code: "PGRST205", message: "no such table" } } });
    expect(await call("getParties", admin())).toEqual([]);
    withDb({ "party_sets.select": { error: { code: "57014", message: "no luck" } } });
    await expect(call("getParties", admin())).rejects.toThrow("no luck");
  });
});

describe("the list by hand", () => {
  it("adds a player as added by hand", async () => {
    await call("addPartyGuest", admin(), { set: "party", participantId: BOB });
    expect(mock.client.rpc).toHaveBeenCalledWith("add_party_guest", {
      _collection: "party",
      _participant_id: BOB,
      _guest_id: null,
      _by_hand: true,
    });
  });

  it("takes one row off it", async () => {
    await call("removePartyGuest", admin(), { id: ROW });
    const [gone, ...more] = mock.callsFor("party_guests", "delete");
    expect(more).toEqual([]);
    expect(gone?.filters).toEqual([{ method: "eq", args: ["id", ROW] }]);
  });
});

describe("keepPartyOpen", () => {
  const HOUR = 60 * 60_000;
  it.each([
    ["on top of the time there is", 3, 27],
    ["from now, once it has stopped", -50, 24],
  ])("adds a day %s", async (_, closesIn, until) => {
    const now = Date.now();
    const closes_at = new Date(now + closesIn * HOUR).toISOString();
    withDb({
      "party_sets.select": { data: { closes_at } },
      "party_sets.update": { data: [{ collection: "party" }] },
    });
    const { closesAt } = await call<{ closesAt: string }>("keepPartyOpen", admin(), {
      set: "party",
    });
    expect(Math.abs(Date.parse(closesAt) - (now + until * HOUR))).toBeLessThan(10_000);
    const [update] = mock.callsFor("party_sets", "update");
    expect(update?.payload).toEqual({ closes_at: closesAt });
    expect(update?.filters.filter((f) => f.method === "eq").map((f) => f.args)).toEqual([
      ["collection", "party"],
      ["closes_at", closes_at],
    ]);
  });

  it("does not claim a day that somebody else's took the place of", async () => {
    withDb({
      "party_sets.select": { data: { closes_at: new Date().toISOString() } },
      "party_sets.update": { data: [] },
    });
    await expect(call("keepPartyOpen", admin(), { set: "party" })).rejects.toThrow(/Somebody else/);
  });

  it("says so when the party is gone", async () => {
    await expect(call("keepPartyOpen", admin(), { set: "party" })).rejects.toThrow(/is gone/);
    expect(mock.callsFor("party_sets", "update")).toEqual([]);
  });
});
