// The Trading Post's handlers. Only one thing belongs here rather than in tests/db/trades.test.ts:
// the actor is always the token holder, never the payload.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { callServerFn, memberHeaders } from "@/test/server-fn";
import { bucketWith, extraFiles } from "@/test/layer-bucket";
import { signMemberToken } from "./session.server";
import { leagueDay } from "./league-day";
import { TRADE_UNDO_WINDOW_SECONDS, type TradeOfferView, type TradeSpares } from "./trades";

let mock = createSupabaseMock();

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

// Only the send is faked; `tradeNudgeTopic` stays real so the topic is the one nudge.server.ts
// broadcasts.
const sendTradeNudge = vi.fn<(participantId: string) => Promise<void>>();
vi.mock("./nudge.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./nudge.server")>()),
  sendTradeNudge: (participantId: string) => sendTradeNudge(participantId),
}));

/** Who got poked, in order. */
const nudged = () => sendTradeNudge.mock.calls.map(([pid]) => pid);

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";
const ME = "00000000-0000-4000-8000-0000000000aa";
const THEM = "00000000-0000-4000-8000-0000000000bb";
const SOMEBODY_ELSE = "00000000-0000-4000-8000-0000000000cc";
const CARD_A = "00000000-0000-4000-8000-000000000011";
const CARD_B = "00000000-0000-4000-8000-000000000012";
const OFFER_ID = "00000000-0000-4000-8000-000000000021";
const PULL_ID = "00000000-0000-4000-8000-000000000031";
const SECRET_ID = "00000000-0000-4000-8000-000000000041";
const COPY_1 = "00000000-0000-4000-8000-000000000051";
const COPY_2 = "00000000-0000-4000-8000-000000000052";
const COPY_3 = "00000000-0000-4000-8000-000000000053";

const ACTIVE_EVENT = { "events.select": { data: { id: EVENT_ID } } };

function withDb(responses: SupabaseResponses = {}) {
  mock = createSupabaseMock({ ...ACTIVE_EVENT, ...responses });
}

const asMe = () => memberHeaders(signMemberToken(ME).token);

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  sendTradeNudge.mockReset();
  sendTradeNudge.mockResolvedValue(undefined);
  withDb();
});

const copy = (cardCopyId: string) => ({ kind: "roster" as const, cardCopyId });
const secret = (secretPullId: string) => ({ kind: "secret" as const, secretPullId });

type Headers = Record<string, string>;
type Mod = typeof import("./trades.functions");

async function call<T = unknown>(name: keyof Mod, data?: unknown, headers: Headers = asMe()) {
  const mod = await import("./trades.functions");
  return callServerFn<T>(mod[name] as Parameters<typeof callServerFn>[0], { data, headers });
}

const spares = (participantId: string) => call<TradeSpares>("getTradeSpares", { participantId });

const copyRow = (
  id: string,
  card: string,
  edition: string,
  edition_asserted_by?: string | null,
  extra: object = {},
) => ({ id, event_participant_id: card, edition, edition_asserted_by, ...extra });
const pullRow = (id: string, card: string, tier: string, granted: boolean, pulled_on: string) => ({
  id,
  secret_card_id: card,
  tier,
  granted,
  pulled_on,
});
const secretCard = (id: string, name: string, art_path: string, collection: string) => ({
  id,
  name,
  art_path,
  collection,
});
/** The two roster cards, holding these copies. */
const holding = (...copies: object[]) => ({
  "event_participants.select": { data: [{ id: CARD_A }, { id: CARD_B }] },
  "card_copies.select": { data: copies },
});
/** No roster at all, so only the secret pulls matter. */
const pulls = (...rows: object[]) => ({
  "event_participants.select": { data: [] },
  "secret_card_pulls.select": { data: rows },
});
const OLD_DAY = "2026-01-02";

it.each([
  ["getTradeSpares", { participantId: THEM }],
  ["createTradeOffer", { recipientId: THEM, give: [copy(COPY_1)], want: [copy(COPY_2)] }],
  ["acceptTradeOffer", { offerId: OFFER_ID }],
  ["declineTradeOffer", { offerId: OFFER_ID }],
  ["cancelTradeOffer", { offerId: OFFER_ID }],
  ["reopenTradeOffer", { offerId: OFFER_ID }],
  ["getMyTradeOffers", undefined],
] satisfies [keyof Mod, unknown][])(
  "%s refuses a caller with no member token",
  async (name, data) => {
    await expect(call(name, data, {})).rejects.toThrow("Claim your player first");
  },
);

describe("getTradeSpares", () => {
  it("lists every copy of a card you hold more than one of, and every copy in ownedRoster", async () => {
    // Copies, not a count: choosing which to hand over is the point. A re-roll has no spare rule,
    // so the card held once, which `roster` omits, still lists.
    withDb(
      holding(
        copyRow(COPY_1, CARD_A, "platinum", "server"),
        copyRow(COPY_2, CARD_A, "standard", "server"),
        // Only one of CARD_B: not a spare, so it must not appear in `roster`.
        copyRow(COPY_3, CARD_B, "gold", "client"),
      ),
    );
    const res = await spares(ME);
    expect(res.roster).toEqual([
      { copyId: COPY_1, eventParticipantId: CARD_A, edition: "platinum", assertedBy: "server", viewerOwns: true }, // prettier-ignore
      { copyId: COPY_2, eventParticipantId: CARD_A, edition: "standard", assertedBy: "server", viewerOwns: true }, // prettier-ignore
    ]);
    expect(res.ownedRoster.map((r) => r.copyId).sort()).toEqual([COPY_1, COPY_2, COPY_3].sort());
    // And it carries the provenance, which is what the shop labels "unsettled".
    expect(res.ownedRoster.find((r) => r.copyId === COPY_3)?.assertedBy).toBe("client");
  });

  it("shows a counterparty's finishes, but keeps ownedRoster and blocked to yourself", async () => {
    // The finish is a deliberate widening: you cannot choose or judge a copy without it. Only the
    // public record must never carry one (asserted in tests/db/trades.test.ts).
    withDb(holding(copyRow(COPY_1, CARD_A, "platinum"), copyRow(COPY_2, CARD_A, "bronze")));
    const res = await spares(THEM);
    expect(res.roster.map((r) => r.edition)).toEqual(["platinum", "bronze"]);
    expect(res.ownedRoster).toEqual([]);
    expect(res.blocked).toEqual([]);
  });

  it("reports a copy with no server-decided finish as client-asserted", async () => {
    // Dust pays only for server-derived finishes; anything not literally 'server' under-promises.
    withDb(
      holding(
        copyRow(COPY_1, CARD_A, "platinum", "client"),
        copyRow(COPY_2, CARD_A, "standard", null),
      ),
    );
    expect((await spares(ME)).roster.map((r) => r.assertedBy)).toEqual(["client", "client"]);
  });

  it("falls an unrecognised finish back to standard rather than passing it through", async () => {
    withDb(holding(copyRow(COPY_1, CARD_A, "legendary"), copyRow(COPY_2, CARD_A, "gold")));
    expect((await spares(ME)).roster[0].edition).toBe("standard");
  });

  it("marks the copy today's pack minted, on your own list only", async () => {
    // "Sell for" burns exactly today's pulled copy, never a traded one or yesterday's at the same
    // finish.
    const copies = holding(
      copyRow(COPY_1, CARD_A, "gold", "server", { source: "pull", acquired_on: leagueDay() }),
      copyRow(COPY_2, CARD_A, "gold", "server", { source: "pull", acquired_on: OLD_DAY }),
      copyRow(COPY_3, CARD_A, "gold", "server", { source: "trade", acquired_on: null }),
    );
    withDb(copies);
    const mine = await spares(ME);
    expect(mine.roster.filter((r) => r.pulledToday).map((r) => r.copyId)).toEqual([COPY_1]);

    withDb(copies);
    const theirs = await spares(THEM);
    expect(theirs.roster.some((r) => "pulledToday" in r)).toBe(false);
  });

  it("asks about the participant in the payload, not the one holding the token", async () => {
    // The one id these handlers legitimately take from a request: you cannot
    // compose an offer without seeing what the other person has spare.
    withDb({ "event_participants.select": { data: [{ id: CARD_A }] } });
    await spares(THEM);
    expect(mock.eqValue(mock.callsFor("card_copies", "select")[0], "participant_id")).toBe(THEM);
    expect(mock.eqValue(mock.callsFor("secret_card_pulls", "select")[0], "participant_id")).toBe(
      THEM,
    );
  });

  it.each([
    [
      // THIS USED TO FILTER ON is_duplicate. A secret you own one of is still yours
      // to give; `lastCopy` is what makes that visible rather than surprising.
      "every copy, not just duplicates, flagging the last one",
      [
        pullRow(PULL_ID, SECRET_ID, "mythic", true, OLD_DAY),
        // Two of this one, so neither is anybody's last.
        pullRow("p2", "s2", "rare", true, OLD_DAY),
        pullRow("p3", "s2", "common", true, OLD_DAY),
      ],
      [
        [PULL_ID, true],
        ["p2", false],
        ["p3", false],
      ],
    ],
    [
      // Both are stakeable since 20260930120000, and both are counted: two copies
      // held means neither one is her last.
      "today's pull beside an older copy, calling neither the last",
      [
        pullRow(PULL_ID, SECRET_ID, "rare", false, OLD_DAY),
        pullRow("p2", SECRET_ID, "common", false, leagueDay()),
      ],
      [
        [PULL_ID, false],
        ["p2", false],
      ],
    ],
    [
      // Mirrors trade_item_is_spare, which accepts the day's pull now that open_pack gates on
      // pack_opens.
      "today's own pull the day it lands, blocking nothing for it",
      [pullRow(PULL_ID, SECRET_ID, "rare", false, leagueDay())],
      [[PULL_ID, true]],
    ],
    [
      // A milestone reward, a bought pull or a traded copy — offered the same
      // day, like every other copy.
      "a granted copy even on the day it landed",
      [pullRow(PULL_ID, SECRET_ID, "common", true, leagueDay())],
      [[PULL_ID, true]],
    ],
  ] satisfies [string, object[], [string, boolean][]][])("offers %s", async (_, rows, expected) => {
    withDb({ ...pulls(...rows), "secret_cards.select": { data: [] } });
    const res = await spares(ME);
    expect(
      mock.eqValue(mock.callsFor("secret_card_pulls", "select")[0], "is_duplicate"),
    ).toBeUndefined();
    expect(res.secrets.map((s) => [s.pullId, s.lastCopy])).toEqual(expected);
    expect(res.blocked).toEqual([]);
  });

  it("still shows you every face on your own side of the table", async () => {
    withDb({
      ...pulls(pullRow(PULL_ID, SECRET_ID, "rare", false, OLD_DAY)),
      "secret_cards.select": {
        data: [secretCard(SECRET_ID, "Gary the Grill", "secrets/gary.webp", "pets")],
      },
      "storage.createSignedUrl": { data: { signedUrl: "https://signed/gary" } },
    });
    expect((await spares(ME)).secrets).toEqual([
      {
        pullId: PULL_ID,
        cardId: SECRET_ID,
        name: "Gary the Grill",
        artUrl: "https://signed/gary",
        tier: "rare",
        collection: "pets",
        lastCopy: true,
        // Your own list, so nothing on it is ever concealed.
        viewerOwns: true,
      },
    ]);
  });

  it("never sends a secret's depth files or its film, even your own", async () => {
    const path = "secrets/spares-deep/art-1.webp";
    withDb({
      ...pulls(pullRow(PULL_ID, SECRET_ID, "rare", false, OLD_DAY)),
      "secret_cards.select": { data: [secretCard(SECRET_ID, "Gary", path, "pets")] },
      ...bucketWith(...extraFiles(path)),
    });
    const json = JSON.stringify(await spares(ME));
    expect(json).toContain(`https://signed/${path}`);
    expect(json).not.toMatch(/\.(maps|backdrop|intro)\.webp/);
  });

  it("hides the art but not the name or tier of a counterparty's secret you have never pulled", async () => {
    // Face concealed, but name and rarity travel so the slot says something; art URLs are signed
    // only for holders.
    withDb({
      "event_participants.select": { data: [] },
      "card_copies.select": { data: [] },
      "secret_card_pulls.select": [
        // Their spares: one card the asker holds too, one they have never seen.
        {
          data: [
            pullRow(PULL_ID, SECRET_ID, "mythic", true, OLD_DAY),
            pullRow("p2", "s2", "rare", true, OLD_DAY),
          ],
        },
        // The asker's own holdings: s2 and nothing else.
        { data: [{ secret_card_id: "s2" }] },
      ],
      "secret_cards.select": {
        data: [
          secretCard(SECRET_ID, "Gary the Grill", "secrets/gary-unowned.webp", "pets"),
          secretCard("s2", "Tucker", "secrets/tucker.webp", "wags"),
        ],
      },
      "storage.createSignedUrl": { data: { signedUrl: "https://signed/tucker" } },
    });
    expect((await spares(THEM)).secrets).toEqual([
      {
        pullId: PULL_ID,
        // The boundary: a concealed card has no id, or one unknown could be matched across lists
        // and counted.
        cardId: undefined,
        name: "Gary the Grill",
        artUrl: null,
        tier: "mythic",
        // Withheld too: a set sorts the unknowns into piles, a step towards counting them.
        collection: null,
        lastCopy: true,
        viewerOwns: false,
      },
      // Shown, so it is named, identified — and filed. A card you already hold
      // tells you nothing new by naming the shelf you took it off.
      { pullId: "p2", cardId: "s2", name: "Tucker", artUrl: "https://signed/tucker", tier: "rare", collection: "wags", lastCopy: true, viewerOwns: true }, // prettier-ignore
    ]);
  });

  it("returns nothing at all out of season", async () => {
    withDb({ "events.select": { data: null } });
    expect(await spares(ME)).toEqual({
      participantId: ME,
      ownedRoster: [],
      roster: [],
      secrets: [],
      blocked: [],
    });
  });
});

describe("createTradeOffer", () => {
  const valid = { recipientId: THEM, give: [copy(COPY_1)], want: [copy(COPY_2)] };
  const propose = (data: unknown) => call("createTradeOffer", data);
  const PROPOSED = { "rpc.create_trade_offer": { data: { ok: true, offerId: OFFER_ID } } };

  it("proposes as the token holder, in the server's event, and nudges only the recipient", async () => {
    // The nudge is the point: before it, a phone in a pocket learned about a new
    // offer only when its owner next unlocked it.
    withDb(PROPOSED);
    await propose({
      recipientId: THEM,
      give: [secret(PULL_ID)],
      want: [copy(COPY_2)],
      // Every one of these is ignored: the handler reads none of them.
      proposerId: SOMEBODY_ELSE,
      participantId: SOMEBODY_ELSE,
      _proposer_id: SOMEBODY_ELSE,
      eventId: "00000000-0000-4000-8000-0000000000e0",
    });
    // Both sides pass through untouched.
    expect(mock.client.rpc).toHaveBeenCalledWith("create_trade_offer", {
      _proposer_id: ME,
      _recipient_id: THEM,
      _event_id: EVENT_ID,
      _give: [{ kind: "secret", secretPullId: PULL_ID }],
      _want: [{ kind: "roster", cardCopyId: COPY_2 }],
    });
    expect(nudged()).toEqual([THEM]);
  });

  it("surfaces the RPC's own message, and nudges nobody", async () => {
    withDb({ "rpc.create_trade_offer": { error: { message: "You cannot trade with yourself" } } });
    await expect(propose(valid)).rejects.toThrow("You cannot trade with yourself");
    expect(nudged()).toEqual([]);
  });

  it("still puts the offer on the table when the nudge fails", async () => {
    // A trade must never fail because Realtime did. sendTradeNudge swallows its own
    // errors, and this is the assertion that keeps that true if it ever stops.
    withDb(PROPOSED);
    sendTradeNudge.mockRejectedValue(new Error("realtime down"));
    expect(await propose(valid)).toEqual({ ok: true, offerId: OFFER_ID });
  });

  it.each([
    ["an empty side", { ...valid, give: [] }],
    [
      "a fifth card on a side",
      { ...valid, give: [COPY_1, COPY_2, COPY_1, COPY_2, COPY_1].map(copy) },
    ],
    // The discriminated union is what stops `{kind:"roster", secretPullId}` — an
    // item that would satisfy neither half of the identity CHECK in the schema.
    [
      "an item naming the wrong id for its kind",
      { ...valid, give: [{ kind: "roster", secretPullId: PULL_ID }] },
    ],
    ["an item of no known kind", { ...valid, give: [{ kind: "wat", id: COPY_1 }] }],
    ["a recipient that is not a uuid", { ...valid, recipientId: "bob" }],
  ])("rejects %s before it reaches Postgres", async (_, data) => {
    await expect(propose(data)).rejects.toThrow();
    expect(mock.client.rpc).not.toHaveBeenCalled();
  });
});

describe("acceptTradeOffer", () => {
  const take = (data: unknown) => call("acceptTradeOffer", data);

  it("accepts as the token holder, and nudges the proposer it has to read back", async () => {
    // The RPC raises unless the caller is the recipient, and this line decides the caller. The
    // proposer is never sent; the RPC re-derives it.
    withDb({
      "rpc.accept_trade_offer": { data: { ok: true, tradeId: "t1" } },
      "trade_offers.select": { data: { proposer_id: THEM } },
    });
    await take({ offerId: OFFER_ID, recipientId: SOMEBODY_ELSE });
    expect(mock.client.rpc).toHaveBeenCalledWith("accept_trade_offer", {
      _offer_id: OFFER_ID,
      _recipient_id: ME,
    });
    expect(nudged()).toEqual([THEM]);
    // Scoped to the caller for the same reason every other read here is: an
    // unscoped lookup by offer id alone would answer for somebody else's offer.
    expect(mock.eqValue(mock.callsFor("trade_offers", "select")[0], "recipient_id")).toBe(ME);
  });

  it("nudges nobody when the offer cannot be read back after the swap", async () => {
    withDb({ "rpc.accept_trade_offer": { data: { ok: true, tradeId: "t1" } } });
    expect(await take({ offerId: OFFER_ID })).toEqual({ ok: true, tradeId: "t1" });
    expect(nudged()).toEqual([]);
  });

  // A refusal or a double-tap: the UI explains it, and nothing moved to nudge about.
  it.each(["voided", "resolved"])(
    "passes a soft %s refusal through and nudges nobody",
    async (reason) => {
      withDb({ "rpc.accept_trade_offer": { data: { ok: false, reason } } });
      expect(await take({ offerId: OFFER_ID })).toEqual({ ok: false, reason });
      expect(nudged()).toEqual([]);
    },
  );

  it("throws when the RPC does", async () => {
    withDb({ "rpc.accept_trade_offer": { error: { message: "Not your offer" } } });
    await expect(take({ offerId: OFFER_ID })).rejects.toThrow("Not your offer");
  });
});

describe("declineTradeOffer and cancelTradeOffer", () => {
  // These filters are the only guard, with no RPC behind them. The returning select names the
  // counterparty, so the nudge matches the resolution.
  it.each([
    ["declineTradeOffer", "recipient_id", "declined", "proposer_id"],
    ["cancelTradeOffer", "proposer_id", "cancelled", "recipient_id"],
  ] satisfies [keyof Mod, string, string, string][])(
    "%s resolves only your side's pending offer, and nudges the other side",
    async (name, mine, status, theirs) => {
      withDb({ "trade_offers.update": { data: { id: OFFER_ID, [theirs]: THEM } } });
      expect(await call(name, { offerId: OFFER_ID })).toEqual({ ok: true });
      const [update] = mock.callsFor("trade_offers", "update");
      expect(mock.eqValue(update, "id")).toBe(OFFER_ID);
      expect(mock.eqValue(update, mine)).toBe(ME);
      expect(mock.eqValue(update, "status")).toBe("pending");
      expect((update.payload as { status: string }).status).toBe(status);
      expect(nudged()).toEqual([THEM]);
    },
  );

  it.each(["declineTradeOffer", "cancelTradeOffer"] satisfies (keyof Mod)[])(
    "%s reports a no-op and nudges nobody when nothing matched",
    async (name) => {
      // An UPDATE matching no row is no error, so without the select a double-tap would report a
      // false decline.
      withDb({ "trade_offers.update": { data: null } });
      expect(await call(name, { offerId: OFFER_ID })).toEqual({ ok: false, reason: "resolved" });
      expect(nudged()).toEqual([]);
    },
  );
});

describe("reopenTradeOffer", () => {
  const reopen = (data: unknown) => call("reopenTradeOffer", data);

  it("names the token holder as the actor, and nudges the counterparty the RPC names", async () => {
    // Who may undo what is decided in the RPC from this id; passing a request value would let
    // anyone restore an offer declined at them.
    withDb({ "rpc.reopen_trade_offer": { data: { ok: true, counterpartyId: THEM } } });
    expect(await reopen({ offerId: OFFER_ID, actorId: SOMEBODY_ELSE })).toEqual({
      ok: true,
      counterpartyId: THEM,
    });
    expect(mock.rpcCalls("reopen_trade_offer")).toEqual([
      { _offer_id: OFFER_ID, _actor_id: ME, _within_seconds: TRADE_UNDO_WINDOW_SECONDS },
    ]);
    expect(nudged()).toEqual([THEM]);
  });

  // Three ways to miss, and none of them changed anything: poking the other
  // side about an offer that is still settled is worse than saying nothing.
  it.each(["resolved", "expired", "stale"])("nudges nobody when the undo is %s", async (reason) => {
    withDb({ "rpc.reopen_trade_offer": { data: { ok: false, reason } } });
    expect(await reopen({ offerId: OFFER_ID })).toEqual({ ok: false, reason });
    expect(nudged()).toEqual([]);
  });

  it("surfaces an RPC error as a thrown message", async () => {
    // "Not your offer" is a SQL raise from a hand-posted id, shown as an error toast.
    withDb({ "rpc.reopen_trade_offer": { error: { message: "Not your offer" } } });
    await expect(reopen({ offerId: OFFER_ID })).rejects.toThrow("Not your offer");
    expect(nudged()).toEqual([]);
  });
});

describe("getMyTradeOffers", () => {
  const offers = () =>
    call<{
      inbox: TradeOfferView[];
      outbox: TradeOfferView[];
      recent: TradeOfferView[];
      nudgeTopic: string | null;
    }>("getMyTradeOffers");

  const pendingIn = {
    id: OFFER_ID,
    event_id: EVENT_ID,
    proposer_id: THEM,
    recipient_id: ME,
    status: "pending",
    created_at: "2026-08-17T10:00:00Z",
    resolved_at: null,
  };
  const pendingOut = { ...pendingIn, id: "o2", proposer_id: ME, recipient_id: THEM };
  // Made first and settled last, the pair the old created_at sort got backwards. Both carry a real
  // resolved_at.
  const settled = {
    ...pendingIn,
    id: "o3",
    status: "declined",
    created_at: "2026-08-16T10:00:00Z",
    resolved_at: "2026-08-18T12:00:00Z",
  };
  const settledOut = {
    ...pendingOut,
    id: "o4",
    status: "accepted",
    created_at: "2026-08-17T10:00:00Z",
    resolved_at: "2026-08-17T12:00:00Z",
  };

  /** The four reads in Promise.all order. Spelled out because the mock repeats a drained queue's
   * last entry, which would quietly put one offer in two lists. */
  const offerReads = (
    liveOut: object[],
    liveIn: object[],
    doneOut: object[] = [],
    doneIn: object[] = [],
  ) => [{ data: liveOut }, { data: liveIn }, { data: doneOut }, { data: doneIn }];

  const item = (id: string, offer: string, side: string, ref: string, kind = "roster") => ({
    id,
    offer_id: offer,
    giver_side: side,
    kind,
    card_copy_id: kind === "roster" ? ref : null,
    secret_pull_id: kind === "secret" ? ref : null,
  });
  /** The reader's own holdings first — none — then the staked copies. */
  const stakedCopies = (...rows: object[]) => [{ data: [] }, { data: rows }];
  const COPY_A_GOLD = { id: COPY_1, event_participant_id: CARD_A, edition: "gold" };
  const COPY_B_STD = { id: COPY_2, event_participant_id: CARD_B, edition: "standard" };

  it("comes back empty but with the caller's nudge topic, without looking for items", async () => {
    // The topic is HMAC'd, so it rides this member-guarded, no-store response, keyed on the token
    // holder. A member with no offers needs the nudge most, so the empty path keeps it.
    const { tradeNudgeTopic } = await import("./nudge.server");
    withDb({ "trade_offers.select": { data: [] } });
    expect(await offers()).toEqual({
      inbox: [],
      outbox: [],
      recent: [],
      nudgeTopic: tradeNudgeTopic(ME),
    });
    expect(mock.callsFor("trade_offer_items")).toHaveLength(0);
  });

  it("scopes every read to the caller, live lists newest first, settled by settling and capped", async () => {
    // Live is split per side, and the carousel announces whatever is at index 0. Settled sorts by
    // resolution, capped in SQL because offers are never deleted.
    withDb({ "trade_offers.select": { data: [] } });
    await offers();
    const calls = mock.callsFor("trade_offers", "select");
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(mock.eqValue(c, "proposer_id") ?? mock.eqValue(c, "recipient_id")).toBe(ME);
    }
    const live = calls.filter((c) => mock.eqValue(c, "status") === "pending");
    expect(live).toHaveLength(2);
    for (const c of live) {
      expect(c.filters).toContainEqual({
        method: "order",
        args: ["created_at", { ascending: false }],
      });
    }
    const done = calls.filter((c) =>
      c.filters.some((f) => f.method === "neq" && f.args[0] === "status"),
    );
    expect(done).toHaveLength(2);
    for (const c of done) {
      expect(c.filters).toContainEqual({ method: "limit", args: [10] });
      // nullsFirst, because DESC puts nulls at the TOP in Postgres: one dateless
      // row would take the head of the shelf and push a real receipt off the end.
      expect(c.filters).toContainEqual({
        method: "order",
        args: ["resolved_at", { ascending: false, nullsFirst: false }],
      });
    }
  });

  it("splits pending offers by which way they point", async () => {
    withDb({
      "trade_offers.select": offerReads([pendingOut], [pendingIn], [], [settled]),
      "trade_offer_items.select": {
        data: [item("i1", OFFER_ID, "proposer", COPY_1), item("i2", OFFER_ID, "recipient", COPY_2)],
      },
      // Card and finish read off the copy, so they match the row that will move; both come back
      // face-down.
      "card_copies.select": stakedCopies(COPY_A_GOLD, COPY_B_STD),
    });
    const res = await offers();
    expect(res.inbox.map((o) => o.id)).toEqual([OFFER_ID]);
    expect(res.outbox.map((o) => o.id)).toEqual(["o2"]);
    expect(res.recent.map((o) => o.id)).toEqual(["o3"]);
    expect(res.inbox[0].proposerGives).toEqual([
      { kind: "roster", copyId: COPY_1, eventParticipantId: CARD_A, edition: "gold", viewerOwns: false }, // prettier-ignore
    ]);
    expect(res.inbox[0].recipientGives).toEqual([
      { kind: "roster", copyId: COPY_2, eventParticipantId: CARD_B, edition: "standard", viewerOwns: false }, // prettier-ignore
    ]);
  });

  it.each([
    // Sorted by creation, o3 hid behind an offer that settled earlier, and a decline went unseen.
    ["by resolution rather than by creation", settledOut, ["o3", "o4"]],
    // Unreachable today — every path sets it. The column is nullable and the
    // fallback is one `??`, which is cheaper than finding out the hard way.
    [
      "a settled row with no resolution date last",
      { ...settledOut, id: "o5", resolved_at: null },
      ["o3", "o5"],
    ],
  ])("orders the shelf %s", async (_, other, expected) => {
    withDb({ "trade_offers.select": offerReads([], [], [other], [settled]) });
    expect((await offers()).recent.map((o) => o.id)).toEqual(expected);
  });

  it("files a row that settled between the two reads as a receipt, not a live offer", async () => {
    // Four reads, so an offer answered mid-request appears twice; the settled one wins over a dead
    // Accept.
    const answered = { ...pendingIn, status: "declined", resolved_at: "2026-08-18T13:00:00Z" };
    withDb({
      "trade_offers.select": offerReads([], [pendingIn], [], [answered]),
      "trade_offer_items.select": { data: [] },
    });
    const res = await offers();
    expect(res.inbox).toEqual([]);
    expect(res.recent.map((o) => o.id)).toEqual([OFFER_ID]);
  });

  const stakedSecret = { data: [item("i1", OFFER_ID, "proposer", PULL_ID, "secret")] };

  it("shows a staked secret's face to the two people in the offer", async () => {
    // The scoped exception, and its scope: reachable only through an offer you
    // are party to. You cannot judge "a secret card" sight unseen.
    withDb({
      "trade_offers.select": offerReads([], [pendingIn]),
      "trade_offer_items.select": stakedSecret,
      // The reader's copies, the staked rows, then every row for those cards to work out
      // `lastCopy`.
      "secret_card_pulls.select": [
        { data: [] },
        {
          data: [{ id: PULL_ID, participant_id: THEM, secret_card_id: SECRET_ID, tier: "mythic" }],
        },
        { data: [{ participant_id: THEM, secret_card_id: SECRET_ID }] },
      ],
      "secret_cards.select": {
        data: [secretCard(SECRET_ID, "Gary the Grill", "secrets/offer-face/art.webp", "pets")],
      },
      "storage.createSignedUrl": { data: { signedUrl: "https://signed/offer-face" } },
    });
    expect((await offers()).inbox[0].proposerGives).toEqual([
      {
        kind: "secret",
        pullId: PULL_ID,
        cardId: SECRET_ID,
        name: "Gary the Grill",
        artUrl: "https://signed/offer-face",
        tier: "mythic",
        // Inside an offer nothing is concealed, so the set travels with the card.
        collection: "pets",
        // The proposer holds exactly one — they are offering their only Gary.
        lastCopy: true,
        // The reader has never pulled it, so the tile renders face-down.
        viewerOwns: false,
      },
    ]);
  });

  it("never sends the depth files or the film of a secret on the table", async () => {
    const path = "secrets/offer-deep/art-1.webp";
    withDb({
      "trade_offers.select": offerReads([], [pendingIn]),
      "trade_offer_items.select": stakedSecret,
      "secret_card_pulls.select": [
        { data: [{ secret_card_id: SECRET_ID }] },
        { data: [{ id: PULL_ID, participant_id: THEM, secret_card_id: SECRET_ID, tier: "rare" }] },
        { data: [{ participant_id: THEM, secret_card_id: SECRET_ID }] },
      ],
      "secret_cards.select": { data: [secretCard(SECRET_ID, "Gary", path, "pets")] },
      ...bucketWith(...extraFiles(path)),
    });
    const json = JSON.stringify(await offers());
    expect(json).toContain(`https://signed/${path}`);
    expect(json).not.toMatch(/\.(maps|backdrop|intro)\.webp/);
  });

  it("drops an item whose card has since gone rather than rendering a blank", async () => {
    withDb({
      "trade_offers.select": offerReads([], [pendingIn]),
      "trade_offer_items.select": stakedSecret,
      "secret_card_pulls.select": { data: [] },
    });
    expect((await offers()).inbox[0].proposerGives).toEqual([]);
  });

  it("keeps the face of a card an accepted swap put in your hands, once it has moved on", async () => {
    // The reported bug: a card since traded on went face-down beside the give side in full colour.
    // Scoped to accepted offers; milled or sold copies cascade away (both pinned in tests/db).
    withDb({
      "trade_offers.select": offerReads([], [], [], [{ ...settled, status: "accepted" }]),
      "trade_offer_items.select": {
        data: [item("i1", "o3", "proposer", COPY_1), item("i2", "o3", "recipient", COPY_2)],
      },
      // The reader holds neither card any more: they gave one away in this trade
      // and have since traded the other on to somebody else.
      "card_copies.select": stakedCopies(COPY_A_GOLD, COPY_B_STD),
    });
    const [receipt] = (await offers()).recent;
    // What came to them draws its face…
    expect(receipt.proposerGives[0].viewerOwns).toBe(true);
    // …and what they handed over does not pretend they still have it.
    expect(receipt.recipientGives[0].viewerOwns).toBe(false);
  });

  it("keeps a declined offer's cards face-down, because nothing moved", async () => {
    // Proves the scope: otherwise proposing and withdrawing an offer would reveal anybody's art.
    withDb({
      "trade_offers.select": offerReads([], [], [], [settled]),
      "trade_offer_items.select": { data: [item("i1", "o3", "proposer", COPY_1)] },
      "card_copies.select": stakedCopies(COPY_A_GOLD),
    });
    expect((await offers()).recent[0].proposerGives[0].viewerOwns).toBe(false);
  });
});

describe("getTradeFeed", () => {
  const feed = () => call("getTradeFeed", { eventId: EVENT_ID }, {});

  it("is readable without a session — a completed trade is an announcement", async () => {
    withDb({
      "trades.select": {
        data: [
          {
            id: "t1",
            proposer_id: ME,
            recipient_id: THEM,
            proposer_gave: [{ kind: "secret" }],
            recipient_gave: [{ kind: "roster", eventParticipantId: CARD_A }],
            executed_at: "2026-08-17T10:00:00Z",
          },
        ],
      },
    });
    expect(await feed()).toEqual([
      {
        id: "t1",
        proposerId: ME,
        recipientId: THEM,
        proposerGave: [{ kind: "secret" }],
        recipientGave: [{ kind: "roster", eventParticipantId: CARD_A }],
        executedAt: "2026-08-17T10:00:00Z",
      },
    ]);
  });

  it("scopes to one event, newest first, capped, and never selects a column naming a secret", async () => {
    withDb({ "trades.select": { data: [] } });
    await feed();
    const [select] = mock.callsFor("trades", "select");
    expect(mock.eqValue(select, "event_id")).toBe(EVENT_ID);
    expect(select.filters.find((f) => f.method === "order")?.args).toEqual([
      "executed_at",
      { ascending: false },
    ]);
    expect(select.filters.find((f) => f.method === "limit")?.args).toEqual([25]);
    expect(select.columns).not.toContain("secret");
  });
});
