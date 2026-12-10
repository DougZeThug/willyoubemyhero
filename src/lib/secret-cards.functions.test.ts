// Guards and leaks around the secret-card handlers (the pull is in pack.functions.ts): the member
// comes from the token, no unpulled card is returned, and no "3 of 12" denominator ever gives the
// set size away.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, guestHeaders, memberHeaders } from "@/test/server-fn";
import { signAdminToken, signGuestToken, signMemberToken } from "./session.server";

let mock = createSupabaseMock();

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";
const OTHER_EVENT = "00000000-0000-4000-8000-0000000000fe";
const ME = "00000000-0000-4000-8000-0000000000aa";
const THEM = "00000000-0000-4000-8000-0000000000bb";
const CARD_ID = "00000000-0000-4000-8000-00000000ce01";
const OTHER_CARD = "00000000-0000-4000-8000-00000000ce02";
const GUEST = "00000000-0000-4000-8000-0000000000e1";

const activeEvent = { "events.select": { data: { id: EVENT_ID } } };

function withDb(responses: SupabaseResponses = {}) {
  mock = createSupabaseMock({ ...activeEvent, ...responses });
}

const asMe = () => memberHeaders(signMemberToken(ME).token);
const asGuest = (id = GUEST) => guestHeaders(signGuestToken(id).token);
const asAdmin = (eventId = EVENT_ID) => adminHeaders(signAdminToken(eventId).token);

const card = (id = CARD_ID, over: Record<string, unknown> = {}) => ({
  id,
  name: "Gary the Grill",
  flavour: "Lit at 11am. Still going at 11pm.",
  foil: "rosette",
  border_fx: "spin",
  weight: 100,
  art_path: `secrets/${id}/art-1.webp`,
  back_path: null,
  active: true,
  created_at: "2026-07-01T00:00:00Z",
  updated_at: "2026-07-01T00:00:00Z",
  ...over,
});

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  withDb();
});

type Headers = Record<string, string>;
type Mod = typeof import("./secret-cards.functions");

async function call<T = unknown>(name: keyof Mod, data: unknown, headers: Headers) {
  const mod = await import("./secret-cards.functions");
  return callServerFn<T>(mod[name] as Parameters<typeof callServerFn>[0], { data, headers });
}

const pull = (pulled_on = "2026-07-28", is_duplicate = false, secret_card_id = CARD_ID) => ({
  secret_card_id,
  pulled_on,
  is_duplicate,
});

describe("getMySecrets", () => {
  type Vault = {
    cards: { id: string; ownerCount: number; count: number; firstPulledOn: string }[];
    pulled: number;
  };
  const vault = (headers: Headers = asMe()) => call<Vault>("getMySecrets", undefined, headers);

  // Not an error, on purpose: throwing blanked the vault's first paint before the token attached.
  // Same as getSecretStatus; do not "fix" it back.
  it("gives an unidentified device an empty vault, not an error", async () => {
    await expect(vault({})).resolves.toEqual({ cards: [], pulled: 0 });
  });

  it("reads the ledger for the token holder", async () => {
    withDb({ "secret_card_pulls.select": { data: [] } });
    await vault();
    expect(mock.eqValue(mock.callsFor("secret_card_pulls", "select")[0], "participant_id")).toBe(
      ME,
    );
  });

  it("reads a guest's ledger by their guest id, not by a participant", async () => {
    withDb({ "secret_card_pulls.select": { data: [] } });
    await vault(asGuest());
    const [select] = mock.callsFor("secret_card_pulls", "select");
    expect(mock.eqValue(select, "guest_id")).toBe(GUEST);
    expect(mock.eqValue(select, "participant_id")).toBeUndefined();
  });

  it("counts the people who have each card, asking only about yours, and never a set size", async () => {
    // The owner query's `.in(...)` is the leak guard; `ownerCount` counts people, never cards. Two
    // selects and a filter-blind mock, so the queue tells them apart.
    withDb({
      "secret_card_pulls.select": [
        { data: [pull()] },
        { data: [{ secret_card_id: CARD_ID }, { secret_card_id: CARD_ID }] },
      ],
      "secret_cards.select": { data: [card(CARD_ID)] },
    });
    const res = await vault();
    // Two people, one card in the catalogue: the number on the card must be the
    // people, never the cards.
    expect(res.cards[0].ownerCount).toBe(2);
    expect(Object.keys(res).sort()).toEqual(["cards", "pulled"]);
    expect(JSON.stringify(res)).not.toMatch(/"(total|setSize|of)"/);
    const owners = mock.callsFor("secret_card_pulls", "select")[1];
    expect(owners.filters.find((f) => f.method === "in")?.args).toEqual([
      "secret_card_id",
      [CARD_ID],
    ]);
  });

  it("returns, reads and signs only the cards this member pulled", async () => {
    // A signed URL for an unpulled card defeats the feature even unrendered. A unique path, because
    // signPath caches by path.
    const ownedArt = "secrets/owned-only/art-1.webp";
    withDb({
      "secret_card_pulls.select": { data: [pull()] },
      "secret_cards.select": { data: [card(CARD_ID, { art_path: ownedArt })] },
      "storage.createSignedUrl": { data: { signedUrl: "https://signed/art" } },
    });
    const res = await vault();
    expect(res.cards.map((c) => c.id)).toEqual([CARD_ID]);
    expect(res.pulled).toBe(1);
    const [catalogue] = mock.callsFor("secret_cards", "select");
    expect(catalogue.filters.find((f) => f.method === "in")?.args).toEqual(["id", [CARD_ID]]);
    // The pulled card's art is signed, and nothing else is. back_path is null
    // here, so this is the only object with a URL minted for it.
    const signed = mock.storageBucket.createSignedUrl.mock.calls.map(([path]) => path);
    expect(signed).toEqual([ownedArt]);
  });

  it("does not touch the catalogue at all for a member who has pulled nothing", async () => {
    withDb({ "secret_card_pulls.select": { data: [] } });
    expect(await vault()).toEqual({ cards: [], pulled: 0 });
    expect(mock.callsFor("secret_cards")).toHaveLength(0);
  });

  it("counts duplicates without counting them as ownership", async () => {
    withDb({
      "secret_card_pulls.select": { data: [pull("2026-07-28", true), pull("2026-07-20")] },
      "secret_cards.select": { data: [card(CARD_ID)] },
    });
    const res = await vault();
    expect(res.pulled).toBe(1);
    expect(res.cards[0].count).toBe(2);
    // The date shown on the back is when they first found it, not the dupe.
    expect(res.cards[0].firstPulledOn).toBe("2026-07-20");
  });

  it("keeps a retired card in the vault of whoever pulled it", async () => {
    // Deactivating removes a card from future pulls, never from a collection.
    withDb({
      "secret_card_pulls.select": { data: [pull()] },
      "secret_cards.select": { data: [card(CARD_ID, { active: false })] },
    });
    expect((await vault()).cards).toHaveLength(1);
  });
});

describe("grantSecretCard", () => {
  it.each([
    // The admin's confirmation; the recipient hears through realtime on their own phone.
    [
      "passes the finished set back for the commissioner's toast",
      { duplicate: false, completedCollection: { collection: "pets", label: "Pets", size: 9, completedOn: "2026-07-28" } }, // prettier-ignore
      { completedCollection: { collection: "pets", label: "Pets", size: 9 } },
    ],
    // The bug: a request that timed out after the server committed handed out a
    // real second copy on the next tap, in a game whose economy is scarcity.
    [
      "replays a repeated key instead of dealing a second card",
      { duplicate: false, completedCollection: null, repeat: true },
      { repeat: true },
    ],
    [
      "reports a duplicate without a trophy",
      { duplicate: true },
      { duplicate: true, completedCollection: null },
    ],
  ])("%s", async (_, answer, expected) => {
    // Unlike member handlers, the participant is a payload value: the commissioner acts on someone
    // else, made safe by requireLeagueAdmin.
    withDb({ "rpc.grant_secret_card_once": { data: answer } });
    const res = await call(
      "grantSecretCard",
      {
        participantId: THEM,
        cardId: CARD_ID,
        grantKey: "grant-key-1",
      },
      asAdmin(),
    );
    expect(res).toMatchObject(expected);
    expect(mock.client.rpc).toHaveBeenCalledWith(
      "grant_secret_card_once",
      expect.objectContaining({
        _grant_key: "grant-key-1",
        _participant_id: THEM,
        _secret_card_id: CARD_ID,
      }),
    );
  });
});

describe("getCollectionTrophies", () => {
  const trophyRow = {
    participant_id: ME,
    collection_id: "pets",
    size_at_completion: 9,
    completed_on: "2026-07-28",
    via: "pull",
  };
  const trophies = async () =>
    (await call<{ trophies: { label: string }[] }>("getCollectionTrophies", undefined, {}))
      .trophies;

  it("answers anybody, because a finished set is public by design", async () => {
    // Unguarded on purpose, like getSecretCollections: trophies are meant to be seen.
    withDb({
      "collection_trophies.select": { data: [trophyRow] },
      "secret_collections.select": { data: [{ id: "pets", label: "Pets" }] },
    });
    expect(await trophies()).toEqual([
      {
        participantId: ME,
        collection: "pets",
        label: "Pets",
        size: 9,
        completedOn: "2026-07-28",
        via: "pull",
      },
    ]);
  });

  it("falls back to the id when the set has been hidden or renamed away", async () => {
    // A hidden set is not in the label lookup; the id beats nothing, as in secretCollectionLabel.
    withDb({
      "collection_trophies.select": { data: [trophyRow] },
      "secret_collections.select": { data: [] },
    });
    expect((await trophies())[0].label).toBe("pets");
  });

  it("looks up no labels at all when nobody has finished anything", async () => {
    // `.in("id", [])` is a query PostgREST will happily run and return everything
    // for; skipping it is cheaper and cannot go wrong.
    withDb({ "collection_trophies.select": { data: [] } });
    expect(await trophies()).toEqual([]);
    expect(mock.callsFor("secret_collections", "select")).toHaveLength(0);
  });
});

describe("the admin catalogue", () => {
  const someInput = {
    listSecretCards: undefined,
    createSecretCards: { cards: [{ name: "Gary" }] },
    updateSecretCard: { id: CARD_ID, name: "Gary" },
    uploadSecretCardArt: { id: CARD_ID, dataUrl: `data:image/webp;base64,${"A".repeat(64)}` },
    deleteSecretCard: { id: CARD_ID },
    // Added with the trophies. It mints a permanent collection card into somebody
    // else's vault and was the one write in this file with no guard test at all.
    grantSecretCard: { participantId: ME, cardId: CARD_ID, grantKey: "grant-key-1" },
  } satisfies Partial<Record<keyof Mod, unknown>>;

  const callers: [string, () => Headers][] = [
    ["an anonymous caller", () => ({})],
    ["a member token", asMe],
    // The catalogue is league-wide, so authorization pins to the *current*
    // combine — last year's token cannot edit this year's set.
    ["a PIN for some other event", () => asAdmin(OTHER_EVENT)],
  ];
  it.each(
    (Object.keys(someInput) as (keyof typeof someInput)[]).flatMap((name) =>
      callers.map(([who, headers]) => [name, who, headers] as const),
    ),
  )("%s refuses %s", async (name, _, headers) => {
    await expect(call(name, someInput[name], headers())).rejects.toThrow("Admin PIN required");
  });

  it("refuses out of season with the same message, so the failure is not an oracle", async () => {
    withDb({ "events.select": { data: null } });
    await expect(call("listSecretCards", undefined, asAdmin())).rejects.toThrow(
      "Admin PIN required",
    );
  });

  type Listing = {
    cards: { id: string; ownerCount: number; foil: string; borderFx: string }[];
    claimedMembers: number;
    exhausted: boolean;
  };
  const owns = (secret_card_id: string, participant_id: string | null) => ({
    secret_card_id,
    participant_id,
  });
  function list(cards: object[], pulls: object[], members = [ME, THEM]) {
    withDb({
      "secret_cards.select": { data: cards },
      "secret_card_pulls.select": { data: pulls },
      "member_codes.select": { data: members.map((participant_id) => ({ participant_id })) },
    });
    return call<Listing>("listSecretCards", undefined, asAdmin());
  }

  it("lists the set with owner counts", async () => {
    const res = await list(
      [card(CARD_ID), card(OTHER_CARD)],
      [owns(CARD_ID, ME), owns(CARD_ID, THEM)],
    );
    expect(res.cards.map((c) => [c.id, c.ownerCount])).toEqual([
      [CARD_ID, 2],
      [OTHER_CARD, 0],
    ]);
    // The panel's look pickers seed from these — a missing field would render
    // every select back at its default after a save.
    expect(res.cards[0].foil).toBe("rosette");
    expect(res.cards[0].borderFx).toBe("spin");
    // One card nobody has found, so the set is not exhausted.
    expect(res.exhausted).toBe(false);
  });

  it("reports the set exhausted once everyone who plays owns everything", async () => {
    const res = await list([card(CARD_ID)], [owns(CARD_ID, ME), owns(CARD_ID, THEM)]);
    expect(res.exhausted).toBe(true);
  });

  it("does not count weight=0 cards toward exhausted", async () => {
    // weight 0 takes a card out of the daily draw, so nobody can ever find it.
    // Counting it would keep the set reading as not exhausted forever.
    const res = await list(
      [card(CARD_ID), card(OTHER_CARD, { weight: 0 })],
      [owns(CARD_ID, ME), owns(CARD_ID, THEM), owns(OTHER_CARD, ME)],
    );
    expect(res.exhausted).toBe(true);
  });

  it("does not let guest pulls declare the set exhausted early", async () => {
    // `exhausted` compares against claimed members, so guests must not count towards it.
    const res = await list(
      [card(CARD_ID)],
      [owns(CARD_ID, ME), owns(CARD_ID, null), owns(CARD_ID, null)],
    );
    // Three people hold it, and the admin sees that…
    expect(res.cards[0].ownerCount).toBe(3);
    // …but only one of the two members does.
    expect(res.exhausted).toBe(false);
  });

  it("does not let a rotated player's old pulls declare the set exhausted", async () => {
    // Re-issuing codes clears claimed_at but keeps pulls, so a lapsed holder cleared the bar for an
    // active one. THEM is lapsed; only ME holds a live code.
    const res = await list([card(CARD_ID)], [owns(CARD_ID, THEM)], [ME]);
    // The historical pull still counts toward what the admin sees on the tile…
    expect(res.cards[0].ownerCount).toBe(1);
    expect(res.claimedMembers).toBe(1);
    // …but not toward whether the people actually playing are done.
    expect(res.exhausted).toBe(false);
  });

  it("creates a league-wide card without art rather than failing, and leaves it unpullable", async () => {
    // A card with no art is skipped, so a half-made card burns no pull; no event_id, the set is
    // league-wide.
    withDb({ "secret_cards.insert": { data: { id: CARD_ID } } });
    const res = await call<{ results: { hasArt: boolean }[] }>(
      "createSecretCards",
      {
        cards: [{ name: "Gary the Grill" }],
      },
      asAdmin(),
    );
    expect(res.results[0].hasArt).toBe(false);
    const [insert] = mock.callsFor("secret_cards", "insert");
    expect(insert.payload).toEqual({ name: "Gary the Grill", flavour: null, collection: null });
    expect(insert.payload).not.toHaveProperty("event_id");
  });

  const upload = (mime = "image/webp", body = btoa("hello world!!")) =>
    call("uploadSecretCardArt", { id: CARD_ID, dataUrl: `data:${mime};base64,${body}` }, asAdmin());

  it("uploads first art to a path that gives nothing away", async () => {
    withDb({
      "secret_cards.select": { data: { art_path: null } },
      "storage.createSignedUrl": { data: { signedUrl: "https://signed/art" } },
    });
    await upload();
    const [path] = mock.storageBucket.upload.mock.calls[0];
    // The card's name never appears in the path: a signed URL carries its path in
    // plaintext, so a filename would hand over the joke and hint at the set size.
    expect(path).toMatch(new RegExp(`^secrets/${CARD_ID}/art-\\d+\\.webp$`));
    expect(path).not.toContain("gary");
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
  });

  it("only bins the old art after the row points at the new file", async () => {
    withDb({
      "secret_cards.select": { data: { art_path: "secrets/x/art-old.webp" } },
      "storage.createSignedUrl": { data: { signedUrl: "https://signed/art" } },
    });
    await upload();
    expect(mock.callsFor("secret_cards", "update")).toHaveLength(1);
    expect(mock.storageBucket.remove).toHaveBeenCalledWith(["secrets/x/art-old.webp"]);
    // Ordering is the point: the update is recorded before the remove happens.
    const removeOrder = mock.storageBucket.remove.mock.invocationCallOrder[0];
    const uploadOrder = mock.storageBucket.upload.mock.invocationCallOrder[0];
    expect(uploadOrder).toBeLessThan(removeOrder);
  });

  it.each(["image/svg+xml", "image/gif", "application/pdf"])("rejects %s", async (mime) => {
    await expect(upload(mime, "A".repeat(64))).rejects.toThrow("Unsupported image format");
  });

  const update = (patch: object) => call("updateSecretCard", { id: CARD_ID, ...patch }, asAdmin());
  const updated = () => mock.callsFor("secret_cards", "update");

  it.each([
    // The alien key vanished: the patch is a literal, not a spread of the input.
    [
      "cannot be tricked into setting the id through the update patch",
      { name: "Renamed", active: false, art_path: "secrets/evil.webp" },
      { name: "Renamed", active: false },
    ],
    // Pins the camelCase→snake_case mapping: a payload of `borderFx` would be a
    // column Postgres has never heard of.
    [
      "saves an admin-picked look, in the column casing the table uses",
      { foil: "aurora", borderFx: "pulse" },
      { foil: "aurora", border_fx: "pulse" },
    ],
  ])("%s", async (_, patch, written) => {
    withDb({ "secret_cards.update": { data: { id: CARD_ID } } });
    await update(patch);
    expect(updated()[0].payload).toEqual(written);
  });

  it.each([
    ["foil", { foil: "nope" }],
    ["border animation", { borderFx: "wobble" }],
  ])("rejects an unknown %s instead of writing it", async (_what, look) => {
    // The columns carry no CHECK, so the validator is the entire enforcement
    // layer between a request and a string secretFoil would silently swallow.
    withDb({ "secret_cards.update": { data: { id: CARD_ID } } });
    await expect(update(look)).rejects.toThrow();
    expect(updated()).toHaveLength(0);
  });

  it("reports a missing card instead of succeeding against zero rows", async () => {
    withDb({ "secret_cards.update": { data: null } });
    expect(await update({ name: "Renamed" })).toEqual({ ok: false, reason: "not_found" });
  });

  it("deactivates rather than deletes a card somebody has already pulled", async () => {
    withDb({ "secret_card_pulls.select": { data: null, count: 3 } });
    expect(await call("deleteSecretCard", { id: CARD_ID }, asAdmin())).toMatchObject({
      ok: false,
      reason: "has_pulls",
      deactivated: true,
    });
    expect(mock.callsFor("secret_cards", "delete")).toHaveLength(0);
    expect(updated()[0].payload).toEqual({ active: false });
  });

  it("deletes a card nobody has found, and its bytes with it", async () => {
    withDb({
      "secret_card_pulls.select": { data: null, count: 0 },
      "secret_cards.select": { data: { art_path: "secrets/x/art-1.webp" } },
    });
    expect(await call("deleteSecretCard", { id: CARD_ID }, asAdmin())).toEqual({ ok: true });
    expect(mock.callsFor("secret_cards", "delete")).toHaveLength(1);
    expect(mock.storageBucket.remove).toHaveBeenCalledWith(["secrets/x/art-1.webp"]);
  });
});
