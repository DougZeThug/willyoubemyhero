// Leaks around the secret handlers (the pull is in pack.functions.ts): the member comes from the
// token, no unpulled card returns, and no "3 of 12" ever gives the set size away.
import { artTarget, artTargets } from "@/test/art-link";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, guestHeaders, memberHeaders } from "@/test/server-fn";
import {
  bucketWith,
  extraFiles,
  introFile,
  launchIntroFile,
  layerFiles,
} from "@/test/layer-bucket";
import { buildIntroFile, TINY_WEBP } from "./intro/build-intro-file";
import { MAX_INTRO_BYTES } from "./media";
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

const pull = (
  pulled_on = "2026-07-28",
  is_duplicate = false,
  secret_card_id = CARD_ID,
  acquired_at = `${pulled_on}T12:00:00Z`,
) => ({ secret_card_id, pulled_on, is_duplicate, acquired_at });

/** The ledger's one row per person who has a card, in the order they are read. */
const owners = (...cardIds: string[]) =>
  cardIds.map((secret_card_id, i) => ({
    id: `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    secret_card_id,
    participant_id: i % 2 ? `member-${i}` : null,
    guest_id: i % 2 ? null : `guest-${i}`,
  }));

describe("getMySecrets", () => {
  type Vault = {
    cards: {
      id: string;
      ownerCount: number;
      count: number;
      firstPulledOn: string;
      acquiredAt: string;
    }[];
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
      "secret_card_pulls.select": [{ data: [pull()] }, { data: owners(CARD_ID, CARD_ID) }],
      "secret_cards.select": { data: [card(CARD_ID)] },
    });
    const res = await vault();
    // Two people, one card in the catalogue: the number on the card must be the
    // people, never the cards.
    expect(res.cards[0].ownerCount).toBe(2);
    expect(Object.keys(res).sort()).toEqual(["cards", "pulled"]);
    expect(JSON.stringify(res)).not.toMatch(/"(total|setSize|of)"/);
    const asked = mock.callsFor("secret_card_pulls", "select")[1];
    expect(asked.filters.find((f) => f.method === "in")?.args).toEqual([
      "secret_card_id",
      [CARD_ID],
    ]);
  });

  it("names the level of every copy they hold, the plainest first and not the order they came", async () => {
    withDb({
      "secret_card_pulls.select": [
        { data: ["rare", "mythic", "rare"].map((tier) => ({ ...pull(), tier })) },
        { data: owners(CARD_ID) },
      ],
      "secret_cards.select": { data: [card(CARD_ID)] },
    });
    expect((await vault()).cards[0]).toMatchObject({
      count: 3,
      tier: "mythic",
      levels: ["rare", "rare", "mythic"],
    });
  });

  it("says who is on a card and what it says, and only of the ones they hold", async () => {
    const written = {
      people: ["Dana", "KJ"],
      aliases: ["Loose Change"],
      card_text: "We throw shade.",
    };
    withDb({
      "secret_card_pulls.select": [{ data: [pull()] }, { data: owners(CARD_ID) }],
      // Another card in the answer is one the query did not ask for, and it stays here.
      "secret_cards.select": {
        data: [
          card(CARD_ID, written),
          card(OTHER_CARD, { people: ["Sam"], aliases: ["Hush Money"], card_text: "Shh." }),
        ],
      },
    });
    const res = await vault();
    expect(res.cards).toHaveLength(1);
    expect(res.cards[0]).toMatchObject({
      people: ["Dana", "KJ"],
      aliases: ["Loose Change"],
      cardText: "We throw shade.",
    });
    expect(JSON.stringify(res)).not.toMatch(/Sam|Hush|Shh/);
    const [asked] = mock.callsFor("secret_cards", "select");
    expect(asked.filters.find((f) => f.method === "in")?.args).toEqual(["id", [CARD_ID]]);
  });

  it("has no way for any of it into any other answer", async () => {
    // What a pack, a reward and a trade are built from.
    const { signSecretCard } = await import("./secret-card-view.server");
    const row = {
      ...card(CARD_ID),
      collection: null,
      people: ["Dana"],
      aliases: ["Loose Change"],
      card_text: "We throw shade.",
    };
    const viewer = { kind: "member", id: ME } as const;
    const view = await signSecretCard(row, "common", viewer);
    expect(JSON.stringify(view)).not.toMatch(/Dana|Loose|shade/);
  });

  it.each([
    ["before the columns are there", {}],
    ["when nobody wrote anything down", { people: [], aliases: [], card_text: null }],
  ])("leaves every line out %s, for a guest as well", async (_when, over) => {
    withDb({
      "secret_card_pulls.select": [{ data: [pull()] }, { data: owners(CARD_ID) }],
      "secret_cards.select": { data: [card(CARD_ID, over)] },
    });
    const [mine] = (await vault(asGuest())).cards;
    expect(mine).not.toHaveProperty("people");
    expect(mine).not.toHaveProperty("aliases");
    expect(mine).not.toHaveProperty("cardText");
    expect(mine).not.toHaveProperty("card_text");
  });

  describe("a read that did not come back whole", () => {
    const down = { data: null, error: { message: "down" } };
    /** Two prints owned, one of them twice, and the answers to the two reads behind them. */
    const owning = (details: object, held: object | object[]) =>
      withDb({
        "secret_card_pulls.select": [
          { data: [pull(), pull("2026-07-01", true), pull("2026-06-30", false, OTHER_CARD)] },
          ...[held].flat(),
        ],
        "secret_cards.select": details,
      } as SupabaseResponses);
    const both = { data: [card(CARD_ID), card(OTHER_CARD)] };
    const counted = { data: owners(CARD_ID, OTHER_CARD) };

    // The app keeps the last collection it was sure of, and every pin with it, when this throws.
    // An answer with the cards missing is taken for the truth, and the pins go with them.
    it.each([
      ["the cards could not be read", down],
      ["one of the cards is not in the answer", { data: [card(CARD_ID)] }],
      ["none of them are", { data: [] }],
    ])("is an error and not a smaller vault when %s", async (_, details) => {
      owning(details, counted);
      await expect(vault()).rejects.toBeTruthy();
    });

    it("keeps every card and says nothing about other people when only they failed", async () => {
      owning(both, down);
      const res = await vault();
      expect(res.cards.map((c) => [c.id, c.count, c.ownerCount])).toEqual([
        [CARD_ID, 2, null],
        [OTHER_CARD, 1, null],
      ]);
      expect(res.pulled).toBe(2);
    });

    it("counts past the first thousand rows, where every card used to look like yours alone", async () => {
      const league = owners(
        ...Array.from({ length: 1200 }, (_, i) => (i < 1100 ? CARD_ID : OTHER_CARD)),
      );
      // One answer carries a thousand rows, whatever was asked for.
      owning(both, [{ data: league.slice(0, 1000) }, { data: league }]);
      const counts = (await vault()).cards.map((c) => c.ownerCount);
      expect(counts).toEqual([1100, 100]);
    });

    it("counts everyone once when somebody gets or gives up a card between two pages", async () => {
      const league = owners(...Array.from({ length: 1001 }, () => CARD_ID), OTHER_CARD, OTHER_CARD);
      const early = { ...league[0], id: "00000000-0000-4000-8000-000000000001" };
      // Counting rows from the start, one more in the first page reads its last row twice, one
      // fewer skips the first row of the next, and two fewer leave the other card one owner.
      for (const now of [[early, ...league], league.slice(1), league.slice(2)]) {
        owning(both, [{ data: league.slice(0, 1000) }, { data: now }]);
        const counts = (await vault()).cards.map((c) => c.ownerCount);
        expect(counts).toEqual([1001, 2]);
      }
    });

    it("counts somebody once when a better copy takes over between two pages", async () => {
      const [me, them] = owners(CARD_ID, OTHER_CARD);
      const better = { ...me, id: "20000000-0000-4000-8000-000000000000" };
      owning(both, [{ data: [me, them] }, { data: [them, better] }]);
      expect((await vault()).cards.map((c) => c.ownerCount)).toEqual([1, 1]);
    });

    it("does not call a vault empty because the pass on this phone was refused", async () => {
      withDb({ "secret_card_pulls.select": { data: [] } });
      await expect(vault({ "x-member-token": `m.${ME}.1.bad` })).rejects.toThrow(/whose cards/i);
      // Nor hands over the guest's vault that is still on the phone behind it.
      const guestBehind = { ...asGuest(), "x-member-token": `m.${ME}.1.bad` };
      await expect(vault(guestBehind)).rejects.toThrow(/whose cards/i);
      await expect(vault({ ...asGuest(), ...asMe() })).resolves.toEqual({ cards: [], pulled: 0 });
    });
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
    // Only the pulled card's art is linked, and nothing else is. back_path is null
    // here, so this is the only object with an address handed out for it.
    expect(artTargets(res)).toEqual([ownedArt]);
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

  it.each([
    [
      "a card pulled in July and traded in today came today, and was still pulled in July",
      [pull("2026-07-04", false, CARD_ID, "2026-12-27T09:00:00Z")],
      { firstPulledOn: "2026-07-04", acquiredAt: "2026-12-27T09:00:00Z" },
    ],
    [
      "another copy does not make an old card new",
      [pull("2026-12-27", true), pull("2026-08-01")],
      { firstPulledOn: "2026-08-01", acquiredAt: "2026-08-01T12:00:00Z" },
    ],
    [
      "nor does one with a longer history than the card it joins",
      [pull("2026-11-01"), pull("2026-07-04", true, CARD_ID, "2026-12-27T09:00:00Z")],
      { firstPulledOn: "2026-07-04", acquiredAt: "2026-11-01T12:00:00Z" },
    ],
  ])("%s", async (_, held, dates) => {
    withDb({
      "secret_card_pulls.select": { data: held },
      "secret_cards.select": { data: [card(CARD_ID)] },
    });
    expect((await vault()).cards[0]).toMatchObject(dates);
  });

  it("keeps a retired card in the vault of whoever pulled it", async () => {
    // Deactivating removes a card from future pulls, never from a collection.
    withDb({
      "secret_card_pulls.select": { data: [pull()] },
      "secret_cards.select": { data: [card(CARD_ID, { active: false })] },
    });
    expect((await vault()).cards).toHaveLength(1);
  });

  describe("depth", () => {
    type Deep = {
      cards: { id: string; artUrl: string | null; layers?: object; intro?: string }[];
    };
    /** Owned cards with this art. Paths are unique to a test, since signed urls are cached. */
    async function owning(arts: Record<string, string>, storage: SupabaseResponses) {
      const ids = Object.keys(arts);
      withDb({
        "secret_card_pulls.select": { data: ids.map((id) => pull(undefined, false, id)) },
        "secret_cards.select": { data: ids.map((id) => card(id, { art_path: arts[id] })) },
        ...storage,
      });
      return (await call<Deep>("getMySecrets", undefined, asMe())).cards;
    }

    it("goes on the cards that have both files, from one request for them all", async () => {
      const deep = "secrets/vault-deep/art-1.webp";
      const half = "secrets/vault-half/art-1.webp";
      const flat = "secrets/vault-flat/art-1.webp";
      const files = [...layerFiles(deep), layerFiles(half)[0]];
      const cards = await owning({ a: deep, b: half, c: flat }, bucketWith(...files));
      const byId = new Map(cards.map((c) => [c.id, c]));
      expect(artTargets(byId.get("a")?.layers)).toEqual(layerFiles(deep));
      expect(byId.get("b")).not.toHaveProperty("layers");
      expect(byId.get("c")).not.toHaveProperty("layers");
      expect(mock.storageBucket.createSignedUrls).toHaveBeenCalledTimes(1);
    });

    it("comes with the introduction of the cards that have one, in that same request", async () => {
      const both = "secrets/vault-both/art-1.webp";
      const film = "secrets/vault-film/art-1.webp";
      const deep = "secrets/vault-no-film/art-1.webp";
      const files = [...extraFiles(both), introFile(film), ...layerFiles(deep)];
      const cards = await owning({ a: both, b: film, c: deep }, bucketWith(...files));
      const byId = new Map(cards.map((c) => [c.id, c]));
      expect(artTargets(byId.get("a")?.layers)).toEqual(layerFiles(both));
      expect(artTarget(byId.get("a")?.intro)).toBe(introFile(both));
      expect(artTarget(byId.get("b")?.intro)).toBe(introFile(film));
      expect(byId.get("b")).not.toHaveProperty("layers");
      // No such key, which toEqual and a truthiness check would both let pass as undefined.
      expect(Object.keys(byId.get("c") ?? {})).not.toContain("intro");
      expect(mock.storageBucket.createSignedUrls).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["answers with an error", "error", () => ({ error: { message: "storage down" } })],
      [
        "throws",
        "throw",
        () => {
          throw new Error("network");
        },
      ],
    ])("never costs anybody the card itself when signing %s", async (_label, name, bulk) => {
      const path = `secrets/vault-${name}/art-1.webp`;
      const [owned] = await owning(
        { a: path },
        { ...bucketWith(), "storage.createSignedUrls": bulk },
      );
      expect(artTarget(owned.artUrl)).toBe(path);
      expect(owned).not.toHaveProperty("layers");
      expect(owned).not.toHaveProperty("intro");
    });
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
    uploadSecretCardLayers: {
      id: CARD_ID,
      version: "1",
      maps: `data:image/webp;base64,${"A".repeat(64)}`,
      backdrop: `data:image/webp;base64,${"A".repeat(64)}`,
    },
    // Not a film, so an answer about the file would mean it was read before the guard.
    uploadSecretCardIntro: {
      id: CARD_ID,
      version: "1",
      file: `data:image/webp;base64,${"A".repeat(64)}`,
    },
    getSecretArtFiles: undefined,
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
    // The guard's own look at the active event is all that ran.
    expect(mock.calls.filter((c) => c.table !== "events")).toEqual([]);
    expect(mock.client.storage.from).not.toHaveBeenCalled();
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
  it("says which cards have depth and which a film, and null for all when storage will not say", async () => {
    const arts = ["secrets/list-deep/art-1.webp", "secrets/list-half/art-1.webp"];
    const cards = [
      card("a", { art_path: arts[0] }),
      card("b", { art_path: arts[1] }),
      card("c", { art_path: null }),
    ];
    type Row = { hasDepth: boolean | null; hasIntro: boolean | null };
    const extras = async (storage: SupabaseResponses) => {
      withDb({ "secret_cards.select": { data: cards }, ...storage });
      const res = await call<{ cards: Row[] }>("listSecretCards", undefined, asAdmin());
      // Whether, never where: not even the admin's list hands out a film.
      expect(JSON.stringify(res)).not.toMatch(/\.(maps|backdrop|intro)\.webp/);
      return res.cards.map((c) => [c.hasDepth, c.hasIntro]);
    };
    const files = [...layerFiles(arts[0]), layerFiles(arts[1])[0], introFile(arts[1])];
    expect(await extras(bucketWith(...files))).toEqual([
      [true, false],
      [false, true],
      [false, false],
    ]);
    expect(mock.storageBucket.createSignedUrls).toHaveBeenCalledTimes(1);
    expect(
      await extras({ "storage.createSignedUrls": { error: { message: "storage down" } } }),
    ).toEqual([
      [null, null],
      [null, null],
      [null, null],
    ]);
  });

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

  describe("a card that is sent more than once, or has to wait", () => {
    const ART = `data:image/webp;base64,${btoa("hello world!!")}`;
    const LATER = "2999-01-01T05:01:00+00:00";
    type Added = {
      ok: boolean;
      id?: string;
      version?: string | null;
      already?: boolean;
      hasArt?: boolean;
      error?: string;
    };
    const add = async (over: Record<string, unknown> = {}, waits?: boolean) => {
      const { results } = await call<{ results: Added[] }>(
        "createSecretCards",
        { waits, cards: [{ id: CARD_ID, name: "Gary the Grill", dataUrl: ART, ...over }] },
        asAdmin(),
      );
      return results[0];
    };
    const taken = { error: { code: "23505", message: "duplicate key" } };
    const stored = { "secret_cards.update": { data: [{ id: CARD_ID }] } };

    it("takes the id the phone worked out, and says which art the card has now", async () => {
      withDb({ "secret_cards.insert": { data: card(CARD_ID, { art_path: null }) }, ...stored });
      const added = await add();
      expect(mock.callsFor("secret_cards", "insert")[0].payload).toMatchObject({ id: CARD_ID });
      expect(added).toMatchObject({ ok: true, id: CARD_ID, already: false, hasArt: true });
      const [path] = mock.storageBucket.upload.mock.calls[0];
      expect(path).toContain(added.version);
    });

    it("changes nothing about a card that came through before, and still says its art", async () => {
      const first = Date.parse("2026-07-01T00:00:00Z");
      withDb({
        "secret_cards.insert": taken,
        "secret_cards.select": {
          data: card(CARD_ID, { art_path: `secrets/${CARD_ID}/art-${first}.webp` }),
        },
      });
      expect(await add()).toMatchObject({ ok: true, already: true, version: String(first) });
      expect(mock.storageBucket.upload).not.toHaveBeenCalled();
      expect(mock.callsFor("secret_cards", "update")).toEqual([]);
    });

    // Its depth and film were cut from the art that was sent. On other art they look broken.
    it("names no version once the card has been given other art", async () => {
      // However soon after: a minute is enough to see that the wrong picture went up.
      const later = Date.parse("2026-07-01T00:01:00Z");
      withDb({
        "secret_cards.insert": taken,
        "secret_cards.select": {
          data: card(CARD_ID, { art_path: `secrets/${CARD_ID}/art-${later}.webp` }),
        },
      });
      expect(await add()).toMatchObject({ ok: true, already: true, version: null });
    });

    it("finishes a card whose first try broke off before its art", async () => {
      withDb({
        "secret_cards.insert": taken,
        "secret_cards.select": { data: card(CARD_ID, { art_path: null }) },
        ...stored,
      });
      expect(await add()).toMatchObject({ ok: true, already: false, hasArt: true });
      // Known as its first art, however long ago the first try was. Its film can come days later,
      // and would be turned away as if the art had been replaced.
      const [path] = mock.storageBucket.upload.mock.calls[0];
      expect(path).toBe(`secrets/${CARD_ID}/art-${Date.parse("2026-07-01T00:00:00Z")}.webp`);
    });

    // The first try was only slow, and its depth may be there already.
    it("leaves alone a card that got its art while this try was running", async () => {
      const other = `secrets/${CARD_ID}/art-1782900000000.webp`;
      withDb({
        "secret_cards.insert": taken,
        "secret_cards.select": [
          { data: card(CARD_ID, { art_path: null }) },
          { data: card(CARD_ID, { art_path: other }) },
        ],
        "secret_cards.update": { data: [] },
      });
      expect(await add()).toMatchObject({ ok: true, already: true, version: null });
      const [mine] = mock.storageBucket.upload.mock.calls[0];
      expect(mock.storageBucket.remove.mock.calls).toEqual([[[mine]]]);
    });

    it("adds a card that waits", async () => {
      withDb({
        "secret_cards.insert": { data: card(CARD_ID, { art_path: null, goes_live_at: LATER }) },
        ...stored,
      });
      expect(await add({}, true)).toMatchObject({ ok: true, hasArt: true });
      expect(mock.callsFor("secret_cards", "delete")).toEqual([]);
    });

    // The one mistake with no way back: a card in somebody's vault three days early.
    it.each([
      ["the database has nowhere to keep it waiting", {}],
      ["no launch is planned any more", { goes_live_at: null }],
      ["the launch has just been", { goes_live_at: "2020-01-01T05:01:00+00:00" }],
    ])("does not add a card that was promised to wait when %s", async (_, over) => {
      withDb({ "secret_cards.insert": { data: card(CARD_ID, { art_path: null, ...over }) } });
      const added = await add({}, true);
      expect(added).toMatchObject({ ok: false });
      expect(added.error).toMatch(/into packs right away/);
      expect(mock.storageBucket.upload).not.toHaveBeenCalled();
      const [gone] = mock.callsFor("secret_cards", "delete");
      expect(mock.eqValue(gone, "id")).toBe(CARD_ID);
    });

    it("says which cards are waiting, and does not hold the set open for them", async () => {
      const res = await list(
        [card(CARD_ID), card(OTHER_CARD, { goes_live_at: LATER })],
        [owns(CARD_ID, ME)],
        [ME],
      );
      expect(res.cards.map((c) => (c as unknown as { waiting: boolean }).waiting)).toEqual([
        false,
        true,
      ]);
      expect(res.exhausted).toBe(true);
    });
  });

  const upload = (mime = "image/webp", body = btoa("hello world!!")) =>
    call("uploadSecretCardArt", { id: CARD_ID, dataUrl: `data:${mime};base64,${body}` }, asAdmin());

  /** What an update answers that found the card as it was read. */
  const written = { "secret_cards.update": { data: [{ id: CARD_ID }] } };

  it("uploads first art to a path that gives nothing away", async () => {
    withDb({
      ...written,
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

  it("only bins the old art, its depth and its film after the row points at the new file", async () => {
    withDb({
      ...written,
      "secret_cards.select": { data: { art_path: "secrets/x/art-old.webp" } },
      "storage.createSignedUrl": { data: { signedUrl: "https://signed/art" } },
    });
    await upload();
    expect(mock.callsFor("secret_cards", "update")).toHaveLength(1);
    expect(mock.storageBucket.remove).toHaveBeenCalledWith([
      "secrets/x/art-old.webp",
      ...extraFiles("secrets/x/art-old.webp"),
      launchIntroFile("secrets/x/art-old.webp"),
    ]);
    // Ordering is the point: the update is recorded before the remove happens.
    const removeOrder = mock.storageBucket.remove.mock.invocationCallOrder[0];
    const uploadOrder = mock.storageBucket.upload.mock.invocationCallOrder[0];
    expect(uploadOrder).toBeLessThan(removeOrder);
  });

  describe("art that comes with its depth and film", () => {
    const VERSION = "1798000000000";
    const PICTURE = "hello world!!";
    const MINE = `secrets/${CARD_ID}/art-${VERSION}.webp`;
    const uploadAs = (version: string) => {
      const dataUrl = `data:image/webp;base64,${btoa(PICTURE)}`;
      return call("uploadSecretCardArt", { id: CARD_ID, dataUrl, version }, asAdmin());
    };
    const withArt = (art_path: string, stored = PICTURE) =>
      withDb({
        ...written,
        "secret_cards.select": { data: { art_path } },
        "storage.download": { data: new Blob([stored]) },
        "storage.createSignedUrl": { data: { signedUrl: "https://signed/art" } },
      });

    it("goes where its files expect it", async () => {
      withArt("secrets/x/art-1700000000000.png");
      await uploadAs(VERSION);
      expect(mock.storageBucket.upload.mock.calls[0][0]).toBe(MINE);
      expect(mock.callsFor("secret_cards", "update")).toHaveLength(1);
    });

    it("changes nothing when it is there already", async () => {
      withArt(MINE);
      await expect(uploadAs(VERSION)).resolves.toMatchObject({ ok: true });
      expect(mock.storageBucket.upload).not.toHaveBeenCalled();
      expect(mock.storageBucket.remove).not.toHaveBeenCalled();
      expect(mock.callsFor("secret_cards", "update")).toHaveLength(0);
    });

    // Corrected from the download, whose name was kept. Its depth would go beside the old picture.
    it.each(["hello world!?", "hello"])(
      "refuses another picture under the same number (%s)",
      async (stored) => {
        withArt(MINE, stored);
        await expect(uploadAs(VERSION)).rejects.toThrow("Make the number one higher");
        expect(mock.storageBucket.upload).not.toHaveBeenCalled();
      },
    );

    it("sends nothing when the picture that is there cannot be looked at", async () => {
      withDb({ "secret_cards.select": { error: { message: "no answer" } } });
      await expect(uploadAs(VERSION)).rejects.toMatchObject({ message: "no answer" });
      withDb({
        "secret_cards.select": { data: { art_path: MINE } },
        "storage.download": { error: { message: "gone" } },
      });
      await expect(uploadAs(VERSION)).rejects.toMatchObject({ message: "gone" });
      expect(mock.storageBucket.upload).not.toHaveBeenCalled();
    });

    describe("when the card changes during the upload", () => {
      const OLD = "secrets/x/art-1700000000000.png";
      const meanwhile = (art_path: string) =>
        withDb({
          "secret_cards.select": [{ data: { art_path: OLD } }, { data: { art_path } }],
          "secret_cards.update": { data: [] },
          "storage.createSignedUrl": { data: { signedUrl: "https://signed/art" } },
        });

      it("leaves the newer picture and takes its own away again", async () => {
        meanwhile("secrets/x/art-1799000000000.webp");
        await expect(uploadAs(VERSION)).rejects.toThrow("This card's art changed meanwhile.");
        expect(mock.eqValue(mock.callsFor("secret_cards", "update")[0], "art_path")).toBe(OLD);
        expect(mock.storageBucket.remove.mock.calls).toEqual([[[MINE]]]);
      });

      it("is content when that was the same files sent twice", async () => {
        meanwhile(MINE);
        await expect(uploadAs(VERSION)).resolves.toMatchObject({ ok: true });
        expect(mock.storageBucket.remove).not.toHaveBeenCalled();
      });
    });

    it("never undoes a newer picture", async () => {
      withArt("secrets/x/art-1799000000000.webp");
      await expect(uploadAs(VERSION)).rejects.toThrow("This card has newer art already.");
      expect(mock.storageBucket.upload).not.toHaveBeenCalled();
    });

    it.each(["7", "../../event", "17980000000001"])("takes no version like %s", async (version) => {
      withArt("secrets/x/art-1700000000000.png");
      await expect(uploadAs(version)).rejects.toThrow();
      expect(mock.storageBucket.upload).not.toHaveBeenCalled();
    });
  });

  it("AC 11: rejects an introduction film as art, and says where both kinds go", async () => {
    const film = Buffer.from(buildIntroFile()).toString("base64");
    await expect(upload("image/webp", film)).rejects.toThrow(
      "That is an introduction, not a picture. A player's goes in Bulk Card Upload, a secret card's in Add files under Secret Cards.",
    );
    expect(mock.storageBucket.upload).not.toHaveBeenCalled();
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
    [
      "saves who is on a card and what it says, tidied",
      { people: [" Dana ", "KJ"], aliases: ["Loose Change "], cardText: " We throw shade. " },
      { people: ["Dana", "KJ"], aliases: ["Loose Change"], card_text: "We throw shade." },
    ],
    [
      "takes it all away again",
      { people: [], aliases: [], cardText: null },
      { people: [], aliases: [], card_text: null },
    ],
  ])("%s", async (_, patch, written) => {
    withDb({ "secret_cards.update": { data: { id: CARD_ID } } });
    await update(patch);
    expect(updated()[0].payload).toEqual(written);
  });

  it.each([
    ["foil", { foil: "nope" }],
    ["border animation", { borderFx: "wobble" }],
    ["crowd on one card", { people: Array.from({ length: 13 }, (_, i) => `Nr ${i}`) }],
    ["person without a name", { people: ["Dana", " "] }],
    ["list of other names", { aliases: Array.from({ length: 13 }, (_, i) => `Nr ${i}`) }],
    ["novel on a card", { cardText: "x".repeat(2001) }],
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
    // It is still in somebody's vault, art, depth, film and all.
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
  });

  it("deletes a card nobody has found, and its bytes with it", async () => {
    withDb({
      "secret_card_pulls.select": { data: null, count: 0 },
      "secret_cards.select": { data: { art_path: "secrets/x/art-1.webp" } },
    });
    expect(await call("deleteSecretCard", { id: CARD_ID }, asAdmin())).toEqual({ ok: true });
    expect(mock.callsFor("secret_cards", "delete")).toHaveLength(1);
    expect(mock.storageBucket.remove).toHaveBeenCalledWith([
      "secrets/x/art-1.webp",
      ...extraFiles("secrets/x/art-1.webp"),
      launchIntroFile("secrets/x/art-1.webp"),
    ]);
  });
});

describe("uploadSecretCardLayers", () => {
  const ART = `secrets/${CARD_ID}/art-1767225600000.webp`;
  const webp = (body: string) => `data:image/webp;base64,${btoa(`RIFF....WEBP${body}`)}`;
  const bytes = (body: string) => new TextEncoder().encode(`RIFF....WEBP${body}`);
  const PNG = `data:image/png;base64,${"A".repeat(64)}`;
  const upload = (over: object = {}) =>
    call(
      "uploadSecretCardLayers",
      {
        id: CARD_ID,
        version: "1767225600000",
        maps: webp("heights and a mask"),
        backdrop: webp("what Gary hides"),
        ...over,
      },
      asAdmin(),
    );
  const stored = () => mock.storageBucket.upload.mock.calls;

  beforeEach(() => withDb({ "secret_cards.select": { data: { art_path: ART } } }));

  it("writes the exact bytes beside the art the row points at, and no row", async () => {
    await expect(upload()).resolves.toEqual({ ok: true });
    expect(stored().map(([path]) => path)).toEqual(layerFiles(ART));
    expect(stored().map(([, body]) => body)).toEqual([
      bytes("heights and a mask"),
      bytes("what Gary hides"),
    ]);
    expect(mock.eqValue(mock.callsFor("secret_cards")[0], "id")).toBe(CARD_ID);
    expect(mock.callsFor("secret_cards", "update")).toEqual([]);
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
  });

  it.each([
    ["a png for a map", { maps: PNG }, "have to be WebP"],
    ["a png for a backdrop", { backdrop: PNG }, "have to be WebP"],
    // Depth cut for a picture that has since been replaced.
    ["files made from older art", { version: "1767139200000" }, "art has changed since"],
  ])("refuses %s, and stores nothing", async (_label, over, says) => {
    await expect(upload(over)).rejects.toThrow(says);
    expect(stored()).toEqual([]);
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
  });

  it.each([
    ["a card that is gone", null, "not in the set any more"],
    ["a card with no art", { art_path: null }, "Add that card's art first"],
  ])("refuses %s", async (_label, row, says) => {
    withDb({ "secret_cards.select": { data: row } });
    await expect(upload()).rejects.toThrow(says);
    expect(stored()).toEqual([]);
  });

  it("knows art with no timestamp in its name by the name", async () => {
    withDb({ "secret_cards.select": { data: { art_path: "secrets/x/by-hand.webp" } } });
    await expect(upload()).rejects.toThrow("art has changed since");
    await expect(upload({ version: "by-hand" })).resolves.toEqual({ ok: true });
  });

  it("takes both back when one of them fails", async () => {
    mock.storageBucket.upload.mockImplementation((path: string) =>
      Promise.resolve(
        path.endsWith(".backdrop.webp")
          ? { data: null, error: { message: "bucket full" } }
          : { data: { path }, error: null },
      ),
    );
    await expect(upload()).rejects.toMatchObject({ message: "bucket full" });
    expect(mock.storageBucket.remove).toHaveBeenCalledWith(layerFiles(ART));
  });
});

describe("deleteSecretCollection", () => {
  it("keeps an empty set that a special pack promises a card of", async () => {
    withDb({ "secret_collections.delete": { error: { code: "23503", message: "still referenced" } } }); // prettier-ignore
    const res = await call("deleteSecretCollection", { id: "party" }, asAdmin());
    expect(res).toEqual({ ok: false, reason: "promised" });
  });
});

describe("uploadSecretCardIntro", () => {
  const ART = `secrets/${CARD_ID}/art-1767225600000.webp`;
  const webp = (bytes: Uint8Array) =>
    `data:image/webp;base64,${Buffer.from(bytes).toString("base64")}`;
  const FILM = buildIntroFile();
  const upload = (over: object = {}) =>
    call(
      "uploadSecretCardIntro",
      { id: CARD_ID, version: "1767225600000", file: webp(FILM), ...over },
      asAdmin(),
    );
  const stored = () => mock.storageBucket.upload.mock.calls;

  beforeEach(() => withDb({ "secret_cards.select": { data: { art_path: ART } } }));

  it("writes the exact bytes beside the art the row points at, and no row", async () => {
    await expect(upload()).resolves.toEqual({ ok: true });
    expect(stored().map(([path]) => path)).toEqual([introFile(ART)]);
    expect(Buffer.from(stored()[0][1] as Uint8Array).equals(Buffer.from(FILM))).toBe(true);
    expect(mock.eqValue(mock.callsFor("secret_cards")[0], "id")).toBe(CARD_ID);
    expect(mock.callsFor("secret_cards", "update")).toEqual([]);
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
  });

  it("keeps it where the published app does not look while a launch is planned", async () => {
    withDb({ "secret_cards.select": { data: { art_path: ART } }, "rpc.hold_film": { data: true } });
    await expect(upload()).resolves.toEqual({ ok: true });
    expect(stored().map(([path]) => path)).toEqual([launchIntroFile(ART)]);
  });

  it.each([
    ["a plain picture", { file: webp(TINY_WEBP) }, "no introduction in that file"],
    ["a film cut short", { file: webp(FILM.subarray(0, -40)) }, "no introduction in that file"],
    [
      "one over the limit",
      { file: webp(new Uint8Array(MAX_INTRO_BYTES + 1)) },
      "An introduction can be 2.5 MB at most.",
    ],
    // A film of a picture that has since been replaced.
    ["a film of older art", { version: "1767139200000" }, "art has changed since"],
  ])("refuses %s, and stores nothing", async (_label, over, says) => {
    await expect(upload(over)).rejects.toThrow(says);
    expect(stored()).toEqual([]);
  });

  it.each([
    ["a card that is gone", null, "not in the set any more"],
    ["a card with no art", { art_path: null }, "Add that card's art first"],
  ])("refuses %s", async (_label, row, says) => {
    withDb({ "secret_cards.select": { data: row } });
    await expect(upload()).rejects.toThrow(says);
    expect(stored()).toEqual([]);
  });

  it("says so when storage would not take it", async () => {
    mock.storageBucket.upload.mockResolvedValue({ data: null, error: { message: "bucket full" } });
    await expect(upload()).rejects.toMatchObject({ message: "bucket full" });
  });
});

describe("getSecretArtFiles", () => {
  type Files = { id: string; name: string; version: string; ext: string; url: string | null }[];
  const list = () => call<Files>("getSecretArtFiles", undefined, asAdmin());
  const row = (id: string, art_path: string) => ({ id, name: `Card ${id}`, art_path });

  it("signs the stored files themselves in one call, and names one it could not", async () => {
    withDb({
      "secret_cards.select": {
        data: [row("a", "secrets/a/art-10.webp"), row("b", "secrets/b/art-20.png")],
      },
      ...bucketWith("secrets/a/art-10.webp"),
    });
    expect(await list()).toEqual([
      { id: "a", name: "Card a", version: "10", ext: "webp", url: "https://signed/secrets/a/art-10.webp" }, // prettier-ignore
      { id: "b", name: "Card b", version: "20", ext: "png", url: null },
    ]);
    // A path and a lifetime: no resize, which is what "as stored" means.
    expect(mock.storageBucket.createSignedUrls.mock.calls).toEqual([
      [["secrets/a/art-10.webp", "secrets/b/art-20.png"], 3600],
    ]);
    // Asking again signs again, so none of these urls went into the players' cache.
    await list();
    expect(mock.storageBucket.createSignedUrls).toHaveBeenCalledTimes(2);
  });

  it("throws rather than hand back an empty set when storage is down", async () => {
    withDb({
      "secret_cards.select": { data: [row("a", "secrets/a/art-10.webp")] },
      "storage.createSignedUrls": { error: { message: "storage down" } },
    });
    await expect(list()).rejects.toMatchObject({ message: "storage down" });
  });
});
