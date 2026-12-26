// Guards and leaks on the acquisitions read, which signs secret URLs: it may say what you found,
// never how much there is, so assertions are key-exact and fail on any new field.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, guestHeaders, memberHeaders } from "@/test/server-fn";
import { bucketWith, extraFiles } from "@/test/layer-bucket";
import { signAdminToken, signGuestToken, signMemberToken } from "./session.server";
import type { RecentAcquisitions } from "./acquisitions.functions";

let mock = createSupabaseMock();

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";
const ME = "00000000-0000-4000-8000-0000000000aa";
const THEM = "00000000-0000-4000-8000-0000000000bb";
const EP_ONE = "00000000-0000-4000-8000-0000000000e1";
const EP_TWO = "00000000-0000-4000-8000-0000000000e2";
const CARD_ID = "00000000-0000-4000-8000-00000000ce01";
const GUEST = "00000000-0000-4000-8000-0000000000c1";
const SINCE = "2026-09-04T10:00:00.000Z";

const roster = { "event_participants.select": { data: [{ id: EP_ONE }, { id: EP_TWO }] } };

function withDb(responses: SupabaseResponses = {}) {
  mock = createSupabaseMock({ ...roster, ...responses });
}

const asMe = () => memberHeaders(signMemberToken(ME).token);
const asGuest = () => guestHeaders(signGuestToken(GUEST).token);
const asAdmin = () => adminHeaders(signAdminToken(EVENT_ID).token);
const input = { eventId: EVENT_ID, since: SINCE };

const copy = (over: Record<string, unknown> = {}) => ({
  event_participant_id: EP_ONE,
  edition: "gold",
  source: "pull",
  acquired_on: "2026-09-05",
  acquired_at: "2026-09-05T09:00:00.000Z",
  ...over,
});

const pull = (over: Record<string, unknown> = {}) => ({
  secret_card_id: CARD_ID,
  is_duplicate: false,
  tier: "epic",
  acquired_at: "2026-09-05T08:00:00.000Z",
  ...over,
});

const card = (id = CARD_ID, over: Record<string, unknown> = {}) => ({
  id,
  name: "Gary the Grill",
  flavour: "Lit at 11am. Still going at 11pm.",
  foil: "rosette",
  border_fx: "spin",
  collection: "pets",
  weight: 100,
  art_path: `secrets/${id}/art-1.webp`,
  back_path: `secrets/${id}/back-1.webp`,
  active: true,
  created_at: "2026-07-01T00:00:00Z",
  updated_at: "2026-07-01T00:00:00Z",
  ...over,
});

/** Imported inside the call: the vi.mock is a getter, read after `withDb()` swaps the mock in. */
async function call(over: Record<string, unknown> = {}, headers: Record<string, string> = asMe()) {
  const { getRecentAcquisitions } = await import("./acquisitions.functions");
  return callServerFn<RecentAcquisitions>(getRecentAcquisitions, {
    data: { ...input, ...over },
    headers,
  });
}

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  withDb();
});

/** The first read of a table. */
const read = (table: string) => mock.callsFor(table, "select")[0];
/** The arguments a filter method was given on the first read of a table. */
const filterArgs = (table: string, method: string) =>
  read(table).filters.find((filter) => filter.method === method)?.args;
/** How far back, in ms, the copies read actually looked when asked from `since`. */
async function lookedBack(since: string) {
  withDb({ "card_copies.select": { data: [copy()] } });
  await call({ since });
  return Date.now() - Date.parse(String(filterArgs("card_copies", "gte")?.[1]));
}
const DAY = 24 * 60 * 60_000;

/** One pulled secret whose catalogue row reads back as `cards`. */
const pulled = (over: Record<string, unknown> = {}, cards = [card()]) =>
  withDb({
    "secret_card_pulls.select": { data: [pull(over)] },
    "secret_cards.select": { data: cards },
  });

describe("getRecentAcquisitions — who may ask", () => {
  it.each([
    ["a device with no token at all", () => ({})],
    // card_copies.participant_id is NOT NULL, so guests have no roster half and the strip is
    // members-only.
    ["a guest", asGuest],
    // An admin token is not an identity: there is nobody to have acquired anything.
    ["the commissioner's PIN", asAdmin],
  ] satisfies [string, () => Record<string, string>][])("refuses %s", async (_, headers) => {
    await expect(call({}, headers())).rejects.toThrow("Claim your player first");
  });

  it.each([
    ["a since that is not a timestamp", { since: "yesterday" }],
    ["an event id that is not a uuid", { eventId: "the-combine" }],
  ])("rejects %s", async (_, over) => {
    await expect(call(over)).rejects.toThrow();
  });

  it("will not look further back than a day, whatever it is asked for", async () => {
    // `since` comes from the request; a bound on work, not a leak.
    expect(await lookedBack("2020-01-01T00:00:00.000Z")).toBeLessThanOrEqual(DAY + 5_000);
  });

  it("answers a window from the future with the whole day, not with nothing", async () => {
    // A skewed clock: refusing or clamping to now would both blank the strip, so it is treated as
    // wrong.
    const back = await lookedBack(new Date(Date.now() + 26 * 60 * 60_000).toISOString());
    expect(back).toBeGreaterThan(23 * 60 * 60_000);
    expect(back).toBeLessThanOrEqual(DAY + 5_000);
  });
});

describe("getRecentAcquisitions — whose rows", () => {
  it("reads for the token holder, never for a caller-supplied id", async () => {
    withDb({ "card_copies.select": { data: [copy()] } });
    await call({ participantId: THEM } as Record<string, unknown>);
    for (const table of ["card_copies", "secret_card_pulls"] as const) {
      expect(mock.eqValue(read(table), "participant_id")).toBe(ME);
    }
  });

  it("scopes roster copies to the combine that was asked about", async () => {
    // card_copies carries no event_id, so without this a copy from last year's
    // combine arrives in this year's strip as news.
    withDb({ "card_copies.select": { data: [copy()] } });
    await call();
    expect(mock.eqValue(read("event_participants"), "event_id")).toBe(EVENT_ID);
    expect(filterArgs("card_copies", "in")).toEqual(["event_participant_id", [EP_ONE, EP_TWO]]);
  });

  it("does not read copies at all for a combine with no roster", async () => {
    withDb({ "event_participants.select": { data: [] } });
    const res = await call();
    expect(mock.callsFor("card_copies")).toHaveLength(0);
    expect(res.roster).toEqual([]);
  });

  it("asks the catalogue only about secrets this member actually pulled", async () => {
    pulled();
    await call();
    expect(filterArgs("secret_cards", "in")).toEqual(["id", [CARD_ID]]);
  });
});

describe("getRecentAcquisitions — the window", () => {
  it("windows on acquired_at, not on acquired_on or created_at", async () => {
    // acquired_on is nulled on hand-over and created_at is the mint, so neither shows a card traded
    // in today; the column name is pinned so no edit reaches for them.
    withDb({ "card_copies.select": { data: [copy()] } });
    await call();
    for (const table of ["card_copies", "secret_card_pulls"] as const) {
      expect(filterArgs(table, "gte")?.[0]).toBe("acquired_at");
      expect(filterArgs(table, "order")?.[0]).toBe("acquired_at");
      expect(read(table).columns).not.toMatch(/created_at/);
    }
  });

  it("returns a traded copy, which has no acquired_on at all", async () => {
    withDb({
      "card_copies.select": {
        data: [copy({ source: "trade", acquired_on: null, edition: "platinum" })],
      },
    });
    const res = await call();
    expect(res.roster).toEqual([
      {
        eventParticipantId: EP_ONE,
        edition: "platinum",
        source: "trade",
        acquiredOn: null,
        acquiredAt: "2026-09-05T09:00:00.000Z",
      },
    ]);
  });

  it("caps the answer at fifty, newest first, across both kinds", async () => {
    // The cap is on the answer, so 45 roster copies cannot crowd out every secret. Real minutes
    // only.
    const at = (minute: number) => `2026-09-05T09:${String(minute).padStart(2, "0")}:00.000Z`;
    const copies = Array.from({ length: 45 }, (_, i) => copy({ acquired_at: at(i) }));
    const pulls = Array.from({ length: 15 }, (_, i) => pull({ acquired_at: at(45 + i) }));
    withDb({
      "card_copies.select": { data: copies },
      "secret_card_pulls.select": { data: pulls },
      "secret_cards.select": { data: [card()] },
    });
    const res = await call();
    expect(res.roster.length + res.secrets.length).toBe(50);
    // The fifty NEWEST of the sixty, so it is the oldest roster copies that went.
    const kept = [...res.roster, ...res.secrets].map((row) => row.acquiredAt);
    expect(kept.every((time) => time >= at(10))).toBe(true);
    // Still newest-first: dropping `.order(...)` would pass everything above.
    for (const list of [res.roster, res.secrets]) {
      const times = list.map((row) => row.acquiredAt);
      expect(times).toEqual([...times].sort().reverse());
    }
  });
});

describe("getRecentAcquisitions — what it may say", () => {
  it("carries no set size, and no count of any kind", async () => {
    // Catches a denominator: the strip's "×3" is computed client-side, and nothing here counts
    // cards.
    withDb({
      "card_copies.select": { data: [copy()] },
      "secret_card_pulls.select": { data: [pull({ is_duplicate: true })] },
      "secret_cards.select": { data: [card()] },
      "storage.createSignedUrl": { data: { signedUrl: "https://signed/art" } },
    });
    const res = await call();

    expect(Object.keys(res).sort()).toEqual(["roster", "secrets"]);
    expect(Object.keys(res.roster[0]).sort()).toEqual([
      "acquiredAt",
      "acquiredOn",
      "edition",
      "eventParticipantId",
      "source",
    ]);
    expect(Object.keys(res.secrets[0]).sort()).toEqual([
      "acquiredAt",
      "artUrl",
      "duplicate",
      "id",
      "name",
      "tier",
    ]);
    expect(JSON.stringify(res)).not.toMatch(/"(total|setSize|size|count|pulled|collection|of)"/);
  });

  it.each([
    ["puts the level of the copy on the card, not the level of the row", "mythic", "mythic"],
    ["falls back to common for a level nobody recognises", "ultra", "common"],
  ])("%s", async (_, tier, shown) => {
    pulled({ tier });
    const res = await call();
    expect(res.secrets[0]).toMatchObject({ tier: shown, duplicate: false });
  });

  it("signs the front of a pulled card and never its back", async () => {
    // A unique path per test, because signPath caches at module scope and a shared
    // one would be answered from a previous test's mint.
    const art = "secrets/acquisitions-front-only/art-1.webp";
    withDb({
      "secret_card_pulls.select": { data: [pull()] },
      "secret_cards.select": {
        data: [card(CARD_ID, { art_path: art, back_path: "secrets/never/back-1.webp" })],
      },
      "storage.createSignedUrl": { data: { signedUrl: "https://signed/art" } },
    });
    const res = await call();
    expect(mock.storageBucket.createSignedUrl.mock.calls.map(([path]) => path)).toEqual([art]);
    expect(res.secrets[0].artUrl).toBe("https://signed/art");
  });

  it("never sends a secret's depth files or its film", async () => {
    const path = "secrets/acquisitions-deep/art-1.webp";
    withDb({
      "secret_card_pulls.select": { data: [pull()] },
      "secret_cards.select": { data: [card(CARD_ID, { art_path: path })] },
      ...bucketWith(...extraFiles(path)),
    });
    const res = await call();
    expect(res.secrets[0].artUrl).toBe(`https://signed/${path}`);
    expect(JSON.stringify(res)).not.toMatch(/\.(maps|backdrop|intro)\.webp/);
  });

  it("skips a pull whose catalogue row has gone missing rather than half-drawing it", async () => {
    pulled({}, []);
    expect((await call()).secrets).toEqual([]);
  });

  it("answers an empty window with two empty lists, not an error", async () => {
    expect(await call()).toEqual({ roster: [], secrets: [] });
  });
});
