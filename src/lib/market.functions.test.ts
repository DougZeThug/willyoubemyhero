// Market handlers (rules are in tests/db/market.test.ts): token as participant, reasons not throws,
// pokes only on real sales, and unheld secrets with no name, art or card id.
import { artTargets } from "@/test/art-link";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { callServerFn, memberHeaders } from "@/test/server-fn";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { signMemberToken } from "@/lib/session.server";

let mock = createSupabaseMock();

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const nudged: string[] = [];
vi.mock("@/lib/nudge.server", () => ({
  tradeNudgeTopic: (id: string) => `nudge:v1:${id.slice(0, 8)}`,
  sendTradeNudge: async (id: string) => {
    nudged.push(id);
  },
}));

// signPath reaches for the storage client; the shelf only needs it to answer.
vi.mock("@/lib/media-sign.server", () => ({
  signPath: async (path: string | null) => (path ? `signed:${path}` : null),
  // Would hand a card's depth or its film out, if the market ever asked for them.
  startCardLayers: () => (path: string) =>
    Promise.resolve({ maps: `${path}.maps.webp`, backdrop: `${path}.backdrop.webp` }),
  startFrontExtras: () => (path: string) => Promise.resolve({ intro: `${path}.intro.webp` }),
}));

const ME = "11111111-1111-4111-8111-111111111111";
const THEM = "22222222-2222-4222-8222-222222222222";
const COPY = "33333333-3333-4333-8333-333333333333";
const PULL = "44444444-4444-4444-8444-444444444444";
const LISTING = "55555555-5555-4555-8555-555555555555";
const REQ = "66666666-6666-4666-8666-666666666666";
const EVENT = "77777777-7777-4777-8777-777777777777";
const SECRET_CARD = "88888888-8888-4888-8888-888888888888";

function withDb(responses: SupabaseResponses = {}) {
  mock = createSupabaseMock(responses);
}

const asMe = () => memberHeaders(signMemberToken(ME).token);

/** The active-event lookup every read here does first. */
const activeEvent = { "events.select": { data: { id: EVENT } } };

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  nudged.length = 0;
  withDb();
});

type Mod = typeof import("./market.functions");

async function call<T = unknown>(
  name: keyof Mod,
  data?: unknown,
  headers: Record<string, string> = asMe(),
) {
  const mod = await import("./market.functions");
  return callServerFn<T>(mod[name] as Parameters<typeof callServerFn>[0], { data, headers });
}

/** A market_listings row; a roster copy for sale by THEM unless told otherwise. */
const listing = (over: Record<string, unknown> = {}) => ({
  id: LISTING,
  event_id: EVENT,
  seller_id: THEM,
  kind: "roster",
  card_copy_id: COPY,
  secret_pull_id: null,
  price: 40,
  status: "active",
  buyer_id: null,
  created_at: "2026-08-30T00:00:00Z",
  resolved_at: null,
  ...over,
});
const copyRow = (id = COPY, edition = "gold", edition_asserted_by = "server") => ({
  id,
  event_participant_id: "ep",
  edition,
  edition_asserted_by,
});
const NO_PULLS = { "secret_card_pulls.select": { data: [] } };

type Item = Record<string, unknown>;
type Stall = {
  active: { id: string }[];
  recent: { id: string; status: string; buyerId: string | null; item: Item }[];
};

it.each([
  // market_listings is keyed on participants, so there is nothing for a guest
  // to buy with even though a guest can hold cards.
  ["getMarketListings", undefined],
  ["getMyStall", undefined],
  ["listCardForDust", { kind: "roster", copyId: COPY, price: 10 }],
  ["cancelMarketListing", { listingId: LISTING }],
  ["buyMarketListing", { listingId: LISTING, requestId: REQ }],
] as const)("%s refuses a caller with no account", async (name, data) => {
  await expect(call(name, data, {})).rejects.toThrow();
});

describe("getMarketListings", () => {
  const shelf = () =>
    call<{ nudgeTopic: string | null; listings: { item: Item }[] }>("getMarketListings");

  it("asks only for other people's active listings at the live event, with the caller's own nudge topic", async () => {
    withDb({ ...activeEvent, "market_listings.select": { data: [] } });
    const res = await shelf();
    expect(res.nudgeTopic).toBe(`nudge:v1:${ME.slice(0, 8)}`);
    const [read] = mock.callsFor("market_listings", "select");
    expect(mock.eqValue(read, "status")).toBe("active");
    expect(mock.eqValue(read, "event_id")).toBe(EVENT);
    // Your own are in your stall, where they carry a price and a cancel button.
    expect(read.filters).toContainEqual({ method: "neq", args: ["seller_id", ME] });
  });

  const secretOnShelf = (viewerHolds: { secret_card_id: string }[], tier: string) => ({
    ...activeEvent,
    "market_listings.select": {
      data: [listing({ kind: "secret", card_copy_id: null, secret_pull_id: PULL })],
    },
    "secret_card_pulls.select": [
      // viewerSecrets first, then the listed pull itself.
      { data: viewerHolds },
      { data: [{ id: PULL, secret_card_id: SECRET_CARD, tier }] },
    ],
    "secret_cards.select": { data: [{ id: SECRET_CARD, name: "Tucker", art_path: "a/b.webp" }] },
  });

  it("names a secret the viewer already holds", async () => {
    withDb(secretOnShelf([{ secret_card_id: SECRET_CARD }], "legendary"));
    expect((await shelf()).listings[0].item).toMatchObject({
      kind: "secret",
      name: "Tucker",
      artUrl: expect.stringMatching(/^\/api\/card-art\//),
      tier: "legendary",
      concealed: false,
    });
  });

  it.each(["getMarketListings", "getMyStall"] as const)(
    "%s never sends a secret's depth files or its film, even for a card you hold",
    async (name) => {
      withDb(secretOnShelf([{ secret_card_id: SECRET_CARD }], "legendary"));
      const json = JSON.stringify(await call(name));
      expect(artTargets(json)).toContain("a/b.webp");
      expect(json).not.toMatch(/\.(maps|backdrop|intro)\.webp/);
    },
  );

  it("withholds the name AND the art of a secret the viewer has never pulled", async () => {
    // The rule this feature adds: trades hide only art, the feed names only secrets that changed
    // hands, and a listing is neither, so the catalogue stays unenumerable.
    withDb(secretOnShelf([], "mythic"));
    const json = JSON.stringify(await shelf());
    expect(json).not.toContain("Tucker");
    expect(json).not.toContain("a/b.webp");
    expect(json).not.toContain(SECRET_CARD);
    // The tier still crosses, because it is what prices the card and it names
    // nothing about which card it is.
    expect(json).toContain("mythic");
  });

  it("never ships the row id behind a listing, and tells the buyer who decided its finish", async () => {
    // Buying names the listing, never copy or pull ids. A client-asserted "platinum" mills at the
    // floor, so the shelf says who decided it.
    withDb({
      ...activeEvent,
      "market_listings.select": { data: [listing({ price: 100 })] },
      "card_copies.select": { data: [copyRow(COPY, "platinum", "client")] },
      ...NO_PULLS,
    });
    const res = await shelf();
    expect(res.listings[0].item).toEqual({
      kind: "roster",
      eventParticipantId: "ep",
      edition: "platinum",
      assertedBy: "client",
    });
    const json = JSON.stringify(res);
    expect(json).not.toContain(COPY);
    expect(json).toContain(LISTING);
    // And no total, no denominator, no set size — the rule the rest of the app keeps.
    for (const word of ["total", "remaining", "participant_id"]) expect(json).not.toContain(word);
  });
});

describe("getMyStall", () => {
  const stall = () => call<Stall>("getMyStall");
  const mine = (over: Record<string, unknown>) => listing({ seller_id: ME, ...over });

  it("asks for the token holder's own listings, capping the settled half in SQL", async () => {
    // Settled listings are never deleted, so the cap goes in SQL before expanding ids, or the URL
    // grows until the whole stall fails (as getMyTradeOffers does).
    withDb({ "market_listings.select": { data: [] } });
    await stall();
    const reads = mock.callsFor("market_listings", "select");
    expect(reads).toHaveLength(2);
    for (const read of reads) expect(mock.eqValue(read, "seller_id")).toBe(ME);
    expect(reads.some((c) => mock.eqValue(c, "status") === "active")).toBe(true);
    const settled = reads.find((c) =>
      c.filters.some((f) => f.method === "neq" && f.args[0] === "status"),
    );
    expect(settled?.filters).toContainEqual({ method: "limit", args: [10] });
    // Ordered by when it settled, which is the question that list asks — not by
    // when it was created and re-sorted in JavaScript afterwards.
    expect(settled?.filters).toContainEqual({
      method: "order",
      args: ["resolved_at", { ascending: false }],
    });
  });

  it("hydrates only the rows it will actually return", async () => {
    // The property the cap exists for: whatever the history looks like, the
    // expansion below it is bounded.
    withDb({
      "market_listings.select": [
        { data: [mine({ id: "a", card_copy_id: "copy-a" })] },
        { data: [mine({ id: "b", card_copy_id: "copy-b", status: "sold" })] },
      ],
      "card_copies.select": { data: [] },
      ...NO_PULLS,
    });
    await stall();
    const [copies] = mock.callsFor("card_copies", "select");
    expect(copies.filters).toContainEqual({ method: "in", args: ["id", ["copy-a", "copy-b"]] });
  });

  const sold = { status: "sold", buyer_id: THEM, resolved_at: "2026-08-30T01:00:00Z" };

  it("splits what is up from what settled, and says who bought it", async () => {
    // The settled half is a sale's only trace; two queries, so a queue.
    withDb({
      "market_listings.select": [{ data: [mine({})] }, { data: [mine({ id: EVENT, ...sold })] }],
      "card_copies.select": { data: [copyRow()] },
      ...NO_PULLS,
    });
    const res = await stall();
    expect(res.active.map((l) => l.id)).toEqual([LISTING]);
    expect(res.recent[0]).toMatchObject({ status: "sold", buyerId: THEM });
  });

  it("shows a listing that settled between its two reads once, on the settled side", async () => {
    // Two snapshots: a listing sold between them appears in both, so stale actives are dropped.
    withDb({
      "market_listings.select": [{ data: [mine({})] }, { data: [mine(sold)] }],
      "card_copies.select": { data: [copyRow()] },
      ...NO_PULLS,
    });
    const res = await stall();
    expect(res.active).toEqual([]);
    expect(res.recent.map((l) => l.id)).toEqual([LISTING]);
    expect(res.recent[0]).toMatchObject({ status: "sold", buyerId: THEM });
  });

  it("orders two listings that settled mid-read by when they settled", async () => {
    // `recent` orders by resolved_at, the live half by created_at; the older listing settles last
    // here.
    const row = (id: string, created: string, resolved?: string) =>
      mine({
        id,
        card_copy_id: `copy-${id}`,
        created_at: created,
        ...(resolved ? { ...sold, resolved_at: resolved } : {}),
      });
    withDb({
      "market_listings.select": [
        { data: [row("new", "2026-08-30T02:00:00Z"), row("old", "2026-08-30T01:00:00Z")] },
        {
          data: [
            row("old", "2026-08-30T01:00:00Z", "2026-08-30T04:00:00Z"),
            row("new", "2026-08-30T02:00:00Z", "2026-08-30T03:00:00Z"),
          ],
        },
      ],
      "card_copies.select": {
        data: [copyRow("copy-old", "standard"), copyRow("copy-new", "standard")],
      },
      ...NO_PULLS,
    });
    const res = await stall();
    expect(res.active).toEqual([]);
    expect(res.recent.map((l) => l.id)).toEqual(["old", "new"]);
  });

  describe("a sale whose card the buyer has since destroyed", () => {
    // The row survives with its reference nulled; it is the seller's only receipt.
    const receipt = (over: Record<string, unknown>) =>
      mine({
        card_copy_id: null,
        price: 300,
        ...sold,
        listed_event_participant_id: null,
        listed_edition: null,
        listed_edition_asserted_by: null,
        listed_secret_card_id: null,
        listed_tier: null,
        ...over,
      });

    it("still shows a secret sold to the house, by name", async () => {
      withDb({
        "market_listings.select": [
          { data: [] },
          {
            data: [
              receipt({ kind: "secret", listed_secret_card_id: SECRET_CARD, listed_tier: "rare" }),
            ],
          },
        ],
        // Neither the seller's holdings nor the pull itself: both are gone.
        ...NO_PULLS,
        "secret_cards.select": { data: [{ id: SECRET_CARD, name: "Gary", art_path: "g/a.webp" }] },
      });
      const res = await stall();
      expect(res.recent.map((l) => l.id)).toEqual([LISTING]);
      expect(res.recent[0].item).toMatchObject({
        kind: "secret",
        name: "Gary",
        tier: "rare",
        concealed: false,
      });
      // Named from the snapshot, and the snapshot's id stays on the server.
      expect(JSON.stringify(res)).not.toContain(SECRET_CARD);
    });

    it("still shows a roster copy the buyer milled, in the finish it sold in", async () => {
      withDb({
        "market_listings.select": [
          { data: [] },
          {
            data: [
              receipt({
                kind: "roster",
                listed_event_participant_id: "ep",
                listed_edition: "gold",
                listed_edition_asserted_by: "server",
              }),
            ],
          },
        ],
        "card_copies.select": { data: [] },
        ...NO_PULLS,
      });
      expect((await stall()).recent[0].item).toEqual({
        kind: "roster",
        eventParticipantId: "ep",
        edition: "gold",
        assertedBy: "server",
      });
    });
  });
});

describe("listCardForDust", () => {
  const list = (data: Record<string, unknown>) =>
    call<Record<string, unknown>>("listCardForDust", data);
  const roster = { kind: "roster", copyId: COPY, price: 10 };
  const answer = (data: unknown) => withDb({ "rpc.list_card_for_dust": { data } });

  it.each([
    // No participant parameter exists, but one in the payload must go nowhere.
    [
      { ...roster, participantId: THEM },
      { _kind: "roster", _card_copy_id: COPY, _secret_pull_id: null, _price: 10 },
    ],
    // A secret goes on its pull id and nothing else.
    [
      { kind: "secret", pullId: PULL, price: 300 },
      { _kind: "secret", _card_copy_id: null, _secret_pull_id: PULL, _price: 300 },
    ],
  ])("lists for the token holder: %j", async (data, args) => {
    answer({ ok: true, listingId: LISTING, price: 10 });
    await list(data);
    expect(mock.client.rpc).toHaveBeenCalledWith("list_card_for_dust", {
      _participant_id: ME,
      ...args,
    });
  });

  it.each([
    ["last_copy", { ok: false, reason: "last_copy" }, { ok: false, reason: "last_copy" }],
    // Carries back the listing already up, so the sheet can say its price.
    [
      "already_listed",
      { ok: false, reason: "already_listed", listingId: LISTING },
      { reason: "already_listed", listingId: LISTING },
    ],
    // The switch is enforced in Postgres; the handler passes the refusal through for the sheet to
    // say.
    ["disabled", { ok: false, reason: "disabled" }, { reason: "disabled" }],
    // A missing answer is a refusal, not a listing.
    ["no answer", null, { ok: false }],
  ])("passes a refusal (%s) back as a reason rather than throwing", async (_l, data, expected) => {
    answer(data);
    expect(await list(roster)).toMatchObject(expected);
  });

  it("rejects a price Postgres would refuse, or a copy id that is not a uuid, before it gets there", async () => {
    // Mirrored in market_listings_price_ck. The floor especially: a price of 0
    // would reach dust_ledger_delta_nonzero and raise inside a paid transaction.
    for (const price of [0, -1, 10000, 1.5])
      await expect(list({ ...roster, price })).rejects.toThrow();
    await expect(list({ ...roster, copyId: "../../etc" })).rejects.toThrow();
  });
});

describe("cancelMarketListing", () => {
  it("cancels for the token holder, whatever the payload claims", async () => {
    withDb({ "rpc.cancel_market_listing": { data: { ok: true } } });
    await call("cancelMarketListing", { listingId: LISTING, participantId: THEM });
    expect(mock.client.rpc).toHaveBeenCalledWith("cancel_market_listing", {
      _participant_id: ME,
      _listing_id: LISTING,
    });
  });

  it("passes a listing that already sold back as a reason", async () => {
    withDb({ "rpc.cancel_market_listing": { data: { ok: false, reason: "resolved" } } });
    expect(await call("cancelMarketListing", { listingId: LISTING })).toEqual({
      ok: false,
      reason: "resolved",
    });
  });
});

describe("buyMarketListing", () => {
  const SALE = {
    ok: true,
    price: 120,
    kind: "roster",
    sellerId: THEM,
    eventParticipantId: "ep",
    edition: "gold",
    secretCardId: null,
    tier: null,
    duplicate: false,
    completedCollection: null,
    balance: 80,
  };
  const buy = (extra: Record<string, unknown> = {}) =>
    call<Record<string, unknown>>("buyMarketListing", {
      listingId: LISTING,
      requestId: REQ,
      ...extra,
    });
  const answer = (data: unknown) => withDb({ "rpc.buy_market_listing": { data } });

  it("buys for the token holder, and pokes the seller the RPC names, whatever the payload claims", async () => {
    answer(SALE);
    await buy({ participantId: THEM, sellerId: ME });
    expect(mock.client.rpc).toHaveBeenCalledWith("buy_market_listing", {
      _participant_id: ME,
      _listing_id: LISTING,
      _request_id: REQ,
    });
    expect(nudged).toEqual([THEM]);
  });

  it.each([
    ["resolved", { ok: false, reason: "resolved" }, { ok: false, reason: "resolved" }],
    // An empty wallet comes back with the numbers to say why.
    [
      "insufficient",
      { ok: false, reason: "insufficient", balance: 20, price: 120 },
      { ok: false, reason: "insufficient", balance: 20, price: 120 },
    ],
    ["disabled", { ok: false, reason: "disabled" }, { reason: "disabled" }],
    // A missing answer is a refusal, not a card.
    ["no answer", null, { ok: false }],
  ])("passes a refused buy (%s) back as a reason, and pokes nobody", async (_l, data, expected) => {
    answer(data);
    expect(await buy()).toMatchObject(expected);
    expect(nudged).toEqual([]);
  });

  it("carries no secret card id back to the buyer", async () => {
    // Buying a secret says yours and which tier, never which catalogue row.
    answer({
      ...SALE,
      kind: "secret",
      secretCardId: SECRET_CARD,
      tier: "mythic",
      eventParticipantId: null,
      edition: null,
    });
    const json = JSON.stringify(await buy());
    expect(json).not.toContain(SECRET_CARD);
    expect(json).not.toContain("total");
  });

  it("rejects a request id that is not a uuid", async () => {
    await expect(buy({ requestId: "../../etc" })).rejects.toThrow();
  });
});
