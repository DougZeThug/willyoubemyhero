// The pack handlers above the database: identity from the token, only dealt secret rows looked up,
// finishes passed through the vocabulary, and no denominator in the response.
import { artTarget, artTargets } from "@/test/art-link";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, guestHeaders, memberHeaders } from "@/test/server-fn";
import { bucketWith, extraFiles, layerFiles } from "@/test/layer-bucket";
import { signAdminToken, signGuestToken, signMemberToken } from "./session.server";
import type { OpenPackResponse, PackStatus } from "./pack";

let mock = createSupabaseMock();

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";
const ME = "00000000-0000-4000-8000-0000000000aa";
const THEM = "00000000-0000-4000-8000-0000000000bb";
const GUEST = "00000000-0000-4000-8000-0000000000e1";
const EP_A = "00000000-0000-4000-8000-00000000ca01";
const EP_B = "00000000-0000-4000-8000-00000000ca02";
const CARD_ID = "00000000-0000-4000-8000-00000000ce01";
const OTHER_CARD = "00000000-0000-4000-8000-00000000ce02";

const activeEvent = { "events.select": { data: { id: EVENT_ID } } };

function withDb(responses: SupabaseResponses = {}) {
  // The caller holds the cards a pack names, unless a test says otherwise.
  const held = { data: [CARD_ID, OTHER_CARD].map((id) => ({ secret_card_id: id })) };
  mock = createSupabaseMock({ ...activeEvent, "secret_card_pulls.select": held, ...responses });
}

const asMe = () => memberHeaders(signMemberToken(ME).token);
const asGuest = (id = GUEST) => guestHeaders(signGuestToken(id).token);
const asAdmin = () => adminHeaders(signAdminToken(EVENT_ID).token);

const card = (id = CARD_ID, over: Record<string, unknown> = {}) => ({
  id,
  name: "Gary the Grill",
  flavour: "Lit at 11am. Still going at 11pm.",
  foil: "rosette",
  border_fx: "spin",
  collection: null,
  weight: 100,
  art_path: `secrets/${id}/art-1.webp`,
  back_path: null,
  active: true,
  created_at: "2026-07-01T00:00:00Z",
  updated_at: "2026-07-01T00:00:00Z",
  ...over,
});

const roster = (id: string, over: Record<string, unknown> = {}) => ({
  kind: "roster",
  id,
  edition: "standard",
  heldBefore: 0,
  editionBefore: null,
  ...over,
});
const secret = (id = CARD_ID, over: Record<string, unknown> = {}) => ({
  kind: "secret",
  id,
  pullId: "p1",
  tier: "rare",
  duplicate: false,
  tierBefore: null,
  completedCollection: null,
  ...over,
});
const dealt = (cards: unknown[], over: Record<string, unknown> = {}) => ({
  data: { day: "2026-09-08", fresh: true, packsOpened: 1, cards, ...over },
});

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  withDb();
});

async function open(headers: Record<string, string> = asMe(), data?: unknown) {
  const { openPack } = await import("./pack.functions");
  return callServerFn<OpenPackResponse>(openPack, { data, headers });
}

describe("openPack", () => {
  it.each([
    // No member token and no guest token: a device that has never been through
    // the pack screen has nothing to deal a pack to.
    ["a device with no identity of any kind", () => ({})],
    ["an admin token", asAdmin],
  ])("refuses %s", async (_, headers) => {
    await expect(open(headers())).rejects.toThrow("Claim your player first");
    expect(mock.client.rpc).not.toHaveBeenCalled();
  });

  it("deals for the token holder, never for a caller-supplied id, and adds nothing", async () => {
    withDb({ "rpc.open_pack": dealt([roster(EP_A), roster(EP_B)], { fresh: false, packsOpened: 12 }) }); // prettier-ignore
    // The handler takes no input at all, so there is nothing to smuggle — this
    // asserts the arg the RPC actually received.
    const res = await open(asMe(), { participantId: THEM });
    expect(mock.client.rpc).toHaveBeenCalledWith("open_pack", {
      _participant_id: ME,
      _guest_id: null,
      _event_id: EVENT_ID,
    });
    // The day, freshness and running total pass straight through…
    expect(res).toMatchObject({ ok: true, day: "2026-09-08", fresh: false, packsOpened: 12 });
    // …in exactly these keys — nothing that could carry a catalogue size.
    expect(Object.keys(res).sort()).toEqual(["cards", "day", "fresh", "ok", "packsOpened"]);
  });

  it("sends no picture of a replayed card that has since left their hands", async () => {
    withDb({
      "rpc.open_pack": dealt([secret(CARD_ID)], { fresh: false }),
      "secret_cards.select": { data: [card(CARD_ID)] },
      "secret_card_pulls.select": { data: [] },
    });
    const res = await open();
    if (!res.ok || res.cards[0].kind !== "secret") throw new Error("expected a secret slot");
    expect(res.cards[0].card.artUrl).toBeNull();
  });

  it("deals for a guest against their guest id", async () => {
    withDb({ "rpc.open_pack": dealt([{ kind: "roster", id: EP_A }]) });
    const res = await open(asGuest());
    expect(mock.client.rpc).toHaveBeenCalledWith(
      "open_pack",
      expect.objectContaining({ _participant_id: null, _guest_id: GUEST }),
    );
    // A guest's roster slot has no finish and no history: nothing was minted.
    expect(res).toMatchObject({
      ok: true,
      cards: [{ kind: "roster", id: EP_A, edition: null, heldBefore: null, editionBefore: null }],
    });
  });

  it("deals out of season, with no event behind the pack", async () => {
    withDb({ "events.select": { data: null }, "rpc.open_pack": dealt([secret()]), "secret_cards.select": { data: [card()] } }); // prettier-ignore
    await open();
    expect(mock.client.rpc).toHaveBeenCalledWith(
      "open_pack",
      expect.objectContaining({ _event_id: null }),
    );
  });

  it("soft-fails when there is nothing to deal, without a round trip for cards", async () => {
    withDb({ "rpc.open_pack": { data: null } });
    expect(await open()).toEqual({ ok: false, reason: "unavailable" });
    expect(mock.callsFor("secret_cards")).toEqual([]);
  });

  it("passes a roster finish through the vocabulary, and keeps a missing one null", async () => {
    // Null means a rationed mint; defaulting it would celebrate and price a finish nobody decided.
    const EP_C = "00000000-0000-4000-8000-00000000ca03";
    withDb({
      "rpc.open_pack": dealt([
        roster(EP_A, { edition: "gold", heldBefore: 2, editionBefore: "from-the-future" }),
        roster(EP_B, { edition: "from-the-future" }),
        roster(EP_C, { edition: null }),
      ]),
    });
    expect(await open()).toMatchObject({
      cards: [
        { id: EP_A, edition: "gold", heldBefore: 2, editionBefore: "standard" },
        { id: EP_B, edition: "standard" },
        { id: EP_C, edition: null },
      ],
    });
  });

  it("signs art only for the secrets the RPC dealt, carrying each pull id", async () => {
    // The pull id is what lets the pack screen sell the copy it just dealt.
    withDb({
      "rpc.open_pack": dealt([roster(EP_A), secret(CARD_ID), secret(OTHER_CARD, { pullId: "p2" })]),
      "secret_cards.select": { data: [card(CARD_ID), card(OTHER_CARD)] },
      "storage.createSignedUrl": { data: { signedUrl: "https://signed/art" } },
    });
    const res = await open();
    // The lookup is constrained to exactly the dealt ids — never the catalogue.
    expect(mock.callsFor("secret_cards")[0].filters).toContainEqual({
      method: "in",
      args: ["id", [CARD_ID, OTHER_CARD]],
    });
    expect(res).toMatchObject({
      ok: true,
      cards: [
        { kind: "roster", id: EP_A },
        { kind: "secret", id: CARD_ID, pullId: "p1", card: { id: CARD_ID, artUrl: expect.stringMatching(/^\/api\/card-art\//), tier: "rare" } }, // prettier-ignore
        { kind: "secret", id: OTHER_CARD, pullId: "p2" },
      ],
    });
  });

  it("carries a secret's duplicate flag, the level it beat, and the set it finished", async () => {
    // The set size, the one designed exception to silence, passes through untouched.
    const finished = { collection: "pets", label: "Pets", size: 9, completedOn: "2026-09-08" };
    withDb({
      "rpc.open_pack": dealt([
        secret(CARD_ID, { duplicate: true, tierBefore: "common", tier: "epic" }),
        secret(OTHER_CARD, { pullId: "p2", completedCollection: finished }),
      ]),
      "secret_cards.select": { data: [card(CARD_ID), card(OTHER_CARD)] },
    });
    expect(await open()).toMatchObject({
      cards: [
        { id: CARD_ID, duplicate: true, tierBefore: "common", card: { tier: "epic" }, completedCollection: null }, // prettier-ignore
        { id: OTHER_CARD, duplicate: false, tierBefore: null, completedCollection: finished },
      ],
    });
  });

  it("says null, not undefined, on every slot that finished nothing", async () => {
    withDb({
      "rpc.open_pack": dealt([{ ...secret(), completedCollection: undefined }]),
      "secret_cards.select": { data: [card()] },
    });
    const res = await open();
    if (!res.ok || res.cards[0].kind !== "secret") throw new Error("expected a secret slot");
    expect(res.cards[0].completedCollection).toBeNull();
  });

  it("drops a secret whose catalogue row has gone rather than failing the pack", async () => {
    withDb({
      "rpc.open_pack": dealt([roster(EP_A), secret(CARD_ID)]),
      "secret_cards.select": { data: [] },
    });
    expect(await open()).toMatchObject({ ok: true, cards: [{ kind: "roster", id: EP_A }] });
  });

  it("gives a dealt secret its depth when both files are there, from one request", async () => {
    const deep = "secrets/pack-deep/art-1.webp";
    const half = "secrets/pack-half/art-1.webp";
    withDb({
      "rpc.open_pack": dealt([secret(CARD_ID), secret(OTHER_CARD, { pullId: "p2" })]),
      "secret_cards.select": {
        data: [card(CARD_ID, { art_path: deep }), card(OTHER_CARD, { art_path: half })],
      },
      ...bucketWith(...layerFiles(deep), layerFiles(half)[0]),
    });
    const res = await open();
    if (!res.ok) throw new Error("no pack");
    const [first, second] = res.cards.map((slot) => slot.kind === "secret" && slot.card);
    expect(artTargets(first && first.layers)).toEqual(layerFiles(deep));
    expect(second).not.toHaveProperty("layers");
    expect(mock.storageBucket.createSignedUrls).toHaveBeenCalledTimes(1);
  });

  it("never sends a secret's introduction, nor asks for one", async () => {
    // A pack is dealt before anything is turned over, and a film names its card.
    const path = "secrets/pack-film/art-1.webp";
    withDb({
      "rpc.open_pack": dealt([secret(CARD_ID)]),
      "secret_cards.select": { data: [card(CARD_ID, { art_path: path })] },
      ...bucketWith(...extraFiles(path)),
    });
    const json = JSON.stringify(await open());
    expect(artTargets(json)).toContain(`${path}.maps.webp`);
    expect(json).not.toContain(".intro.webp");
    expect(mock.storageBucket.createSignedUrls.mock.calls[0][0]).toEqual(layerFiles(path));
  });

  it.each([
    ["fails", () => ({ error: { message: "storage down" } })],
    [
      "throws",
      () => {
        throw new Error("network");
      },
    ],
  ])("still deals the pack when signing the depth %s", async (label, bulk) => {
    const path = `secrets/pack-${label}/art-1.webp`;
    withDb({
      "rpc.open_pack": dealt([secret(CARD_ID)]),
      "secret_cards.select": { data: [card(CARD_ID, { art_path: path })] },
      ...bucketWith(),
      "storage.createSignedUrls": bulk,
    });
    const res = await open();
    if (!res.ok || res.cards[0].kind !== "secret") throw new Error("expected a secret slot");
    expect(artTarget(res.cards[0].card.artUrl)).toBe(path);
    expect(res.cards[0].card).not.toHaveProperty("layers");
  });

  it("rethrows a database error rather than dealing an empty pack", async () => {
    withDb({ "rpc.open_pack": { error: { message: "boom" } } });
    await expect(open()).rejects.toThrow("boom");
  });
});

describe("a film that came out after the card", () => {
  const LAUNCH = "2027-01-01T05:01:00+00:00";
  const DAY = "2027-01-20";
  const ART = `secrets/${CARD_ID}/art-1.webp`;
  const PLAYER_ART = "e/ep-a/card.webp";
  const had = secret(CARD_ID, { duplicate: true, tierBefore: "common" });
  const hadPlayer = roster(EP_A, { heldBefore: 2 });
  /** This pull as it was filed, and others of the same card. */
  const pull = (id: string, at: string, acquired = at) => ({ id, secret_card_id: CARD_ID, created_at: at, acquired_at: acquired }); // prettier-ignore
  const today = pull("p1", "2027-01-20T15:00:00+00:00");
  const packOf = (at: string, ...ids: string[]) => ({ created_at: at, cards: ids.map((id) => ({ id })) }); // prettier-ignore

  /** Which cards of the pack are owed their film. */
  async function owed(
    cards: unknown[],
    over: SupabaseResponses = {},
    headers: Record<string, string> = asMe(),
  ) {
    withDb({
      "rpc.open_pack": dealt(cards, { day: DAY }),
      "secret_cards.select": { data: [card(CARD_ID), card(OTHER_CARD)] },
      "event_participants.select": { data: [{ id: EP_A, card_path: PLAYER_ART }] },
      "launch_films.select": { data: [ART, PLAYER_ART].map((art_path) => ({ art_path, goes_live_at: LAUNCH })) }, // prettier-ignore
      "secret_card_pulls.select": { data: [today] },
      ...over,
    });
    const res = await open(headers);
    if (!res.ok) throw new Error("no pack");
    return res.cards.flatMap((slot) => (slot.filmOwed ? [slot.id] : []));
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2027-01-20T15:00:01Z") });
  });
  afterEach(() => void vi.useRealTimers());

  it("is owed to somebody who had the card before, and not on a first copy", async () => {
    // A first copy plays its film whatever this says.
    expect(await owed([had, hadPlayer, secret(OTHER_CARD, { pullId: "p2" }), roster(EP_B)])).toEqual([CARD_ID, EP_A]); // prettier-ignore
    // Asked about this person and the days before this pack, so the pack never counts as a pull
    // of its own and a reload answers the same.
    expect(mock.callsFor("pack_opens")[0].filters).toEqual(
      expect.arrayContaining([
        { method: "eq", args: ["participant_id", ME] },
        { method: "lt", args: ["opened_on", DAY] },
      ]),
    );
  });

  it("looks nothing up for a pack of first copies", async () => {
    expect(await owed([secret(), roster(EP_A)])).toEqual([]);
    expect(mock.callsFor("pack_opens")).toEqual([]);
  });

  it("is owed once: a pack since then has shown it, whatever became of the copy", async () => {
    const packs = { "pack_opens.select": { data: [packOf("2027-01-08T12:00:00+00:00", CARD_ID, EP_A)] } }; // prettier-ignore
    expect(await owed([had, hadPlayer], packs)).toEqual([]);
  });

  it("is still owed after a pack from before the film", async () => {
    // Its film came with a second launch, a week after that pack.
    const later = [{ art_path: PLAYER_ART, goes_live_at: "2027-01-15T05:01:00+00:00" }];
    expect(
      await owed([had, hadPlayer], {
        "launch_films.select": { data: later },
        "pack_opens.select": { data: [packOf("2027-01-08T12:00:00+00:00", CARD_ID, EP_A)] },
      }),
    ).toEqual([EP_A]);
  });

  it.each([
    ["when the films came out", "launch_films", [CARD_ID, EP_A]],
    ["which art a player's card has", "event_participants", [EP_A]],
  ])("is owed again rather than missed when it cannot be read %s", async (_, table, expected) => {
    const packs = { data: [packOf("2027-01-08T12:00:00+00:00", CARD_ID, EP_A)] };
    const down = { error: { message: "down" } };
    expect(await owed([had, hadPlayer], { "pack_opens.select": packs, [`${table}.select`]: down })).toEqual(expected); // prettier-ignore
  });

  it.each([
    ["a streak's reward showed it", pull("p0", "2027-01-20T14:00:00+00:00"), []],
    ["a pull after this one did not", pull("p9", "2027-01-20T15:00:00.5+00:00"), [CARD_ID]],
    ["a copy traded in is somebody else's pull", pull("p0", "2027-01-09T12:00:00+00:00", "2027-01-12T12:00:00+00:00"), [CARD_ID]], // prettier-ignore
  ])("counts a secret's other pulls: %s", async (_, other, expected) => {
    expect(await owed([had], { "secret_card_pulls.select": { data: [today, other] } })).toEqual(expected); // prettier-ignore
  });

  it("is asked for a guest's player cards too, whose count only the phone knows", async () => {
    const guestSlot = { kind: "roster", id: EP_A };
    expect(await owed([guestSlot], {}, asGuest())).toEqual([EP_A]);
    expect(mock.callsFor("pack_opens")[0].filters).toContainEqual({ method: "eq", args: ["guest_id", GUEST] }); // prettier-ignore
  });

  it("is nobody's before the first films are out", async () => {
    vi.setSystemTime(Date.parse(LAUNCH) - 1);
    expect(await owed([had, hadPlayer])).toEqual([]);
    expect(mock.callsFor("launch_films")).toEqual([]);
  });

  it("deals the pack all the same when none of it can be read", async () => {
    const down = { error: { message: "down" } };
    expect(
      await owed([had, hadPlayer], {
        "launch_films.select": down,
        "event_participants.select": down,
        "pack_opens.select": down,
        "secret_card_pulls.select": down,
      }),
    ).toEqual([CARD_ID, EP_A]);
  });
});

describe("getPackStatus", () => {
  const status = async (headers: Record<string, string>) => {
    const { getPackStatus } = await import("./pack.functions");
    return callServerFn<PackStatus>(getPackStatus, { headers });
  };

  it("tells a visitor with no identity at all nothing, and does not throw at them", async () => {
    expect(await status({})).toEqual({
      claimed: false,
      day: null,
      openedToday: false,
      dealable: false,
      secretsOwned: 0,
      resetsAt: null,
    });
    // Not even a round trip: nothing to ask about.
    expect(mock.client.rpc).not.toHaveBeenCalled();
  });

  it("asks about the token holder", async () => {
    withDb({
      "rpc.pack_status": {
        data: { day: "2026-09-08", openedToday: true, dealable: true, secretsOwned: 2, resetsAt: "2026-09-09T04:00:00Z" }, // prettier-ignore
      },
    });
    const res = await status(asMe());
    expect(mock.client.rpc).toHaveBeenCalledWith("pack_status", {
      _participant_id: ME,
      _guest_id: null,
    });
    expect(res).toEqual({
      claimed: true,
      day: "2026-09-08",
      openedToday: true,
      dealable: true,
      secretsOwned: 2,
      resetsAt: "2026-09-09T04:00:00Z",
    });
  });

  it("asks about a guest by their guest id", async () => {
    withDb({ "rpc.pack_status": { data: { day: "2026-09-08", openedToday: false, dealable: true, secretsOwned: 0, resetsAt: "x" } } }); // prettier-ignore
    await status(asGuest());
    expect(mock.client.rpc).toHaveBeenCalledWith("pack_status", {
      _participant_id: null,
      _guest_id: GUEST,
    });
  });
});
