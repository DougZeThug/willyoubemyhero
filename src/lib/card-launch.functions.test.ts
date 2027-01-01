// The launch switch. The date, the special pack and the new back are all a surprise, so the guards
// come first; the moment itself is Postgres's, and tested there (tests/db/card-launch.test.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bucketWith, launchIntroFile } from "@/test/layer-bucket";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, memberHeaders } from "@/test/server-fn";
import type { CardLaunch } from "./card-launch";
import { signAdminToken, signMemberToken } from "./session.server";

let mock = createSupabaseMock();
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";
const OTHER_EVENT = "00000000-0000-4000-8000-0000000000fe";
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const LATER = "2999-01-01T05:01:00+00:00";
const BEEN = "2020-01-01T05:01:00+00:00";

const back = (name: string) => ({
  back_event_id: EVENT_ID,
  back_path: `cards/${name}-large.webp`,
  back_path_thumb: `cards/${name}-thumb.webp`,
  back_path_medium: `cards/${name}-medium.webp`,
});
const noBack = { back_event_id: null, back_path: null, back_path_thumb: null, back_path_medium: null }; // prettier-ignore

function withDb(responses: SupabaseResponses = {}) {
  mock = createSupabaseMock({
    "events.select": { data: { id: EVENT_ID } },
    "storage.upload": { data: { path: "ok" } },
    "storage.createSignedUrl": { data: { signedUrl: "https://signed/back" } },
    ...responses,
  });
}

type Mod = typeof import("./card-launch.functions");
async function call<T = unknown>(name: keyof Mod, data?: unknown, eventId = EVENT_ID) {
  const mod = await import("./card-launch.functions");
  const headers = adminHeaders(signAdminToken(eventId).token);
  return callServerFn<T>(mod[name] as Parameters<typeof callServerFn>[0], { data, headers });
}
const removed = () => mock.storageBucket.remove.mock.calls.flatMap(([paths]) => paths as string[]);

beforeEach(() => withDb());

describe("who may touch the launch", () => {
  const inputs = {
    getCardLaunch: undefined,
    setCardLaunch: { newYorkTime: "2027-01-01T00:01" },
    launchCardsNow: undefined,
    uploadLaunchCardBack: { dataUrls: { thumb: PNG, medium: PNG, large: PNG } },
    deleteLaunchCardBack: undefined,
    dropPackPromise: { day: "2027-01-01" },
  } satisfies Record<keyof Mod, unknown>;
  const callers = [
    ["an anonymous caller", {}],
    ["a member", memberHeaders(signMemberToken("00000000-0000-4000-8000-0000000000aa").token)],
    ["a PIN for some other event", adminHeaders(signAdminToken(OTHER_EVENT).token)],
  ] as const;

  it.each(
    (Object.keys(inputs) as (keyof Mod)[]).flatMap((name) =>
      callers.map(([who, headers]) => [name, who, headers] as const),
    ),
  )("%s refuses %s", async (name, _, headers) => {
    const mod = await import("./card-launch.functions");
    await expect(
      callServerFn(mod[name] as Parameters<typeof callServerFn>[0], {
        data: inputs[name],
        headers,
      }),
    ).rejects.toThrow("Admin PIN required");
    expect(mock.calls.filter((c) => c.table !== "events")).toEqual([]);
    expect(mock.client.rpc).not.toHaveBeenCalled();
    expect(mock.storageBucket.upload).not.toHaveBeenCalled();
  });
});

describe("getCardLaunch", () => {
  const planned = {
    day: "2027-01-01",
    card_count: 5,
    promised_set: "party",
    sets: ["party", "pets"],
    title: "Happy New Year",
  };

  it("answers with the plan", async () => {
    withDb({
      "card_launch.select": { data: { goes_live_at: LATER, ...back("new") } },
      "special_packs.select": { data: [planned] },
      "rpc.pack_held_until": { data: "infinity" },
      ...bucketWith(launchIntroFile("cards/a.webp"), launchIntroFile("secrets/g.webp")),
      "storage.createSignedUrl": { data: { signedUrl: "https://signed/back" } },
      // The third one's upload broke off, so there is nothing to wait for.
      "launch_films.select": {
        data: ["cards/a.webp", "secrets/g.webp", "cards/b.webp"].map((art_path) => ({ art_path })),
      },
      "event_participants.select": {
        data: [
          { id: "ep-alice", card_path: "cards/a.webp" },
          { id: "ep-bob", card_path: "cards/b.webp" },
        ],
      },
    });
    expect(await call<CardLaunch>("getCardLaunch")).toEqual({
      ready: true,
      goesLiveAt: LATER,
      backUrl: "https://signed/back",
      packs: [
        {
          day: "2027-01-01",
          cardCount: 5,
          promisedSet: "party",
          promisedCount: 1,
          forGuests: false,
          sets: ["party", "pets"],
          title: "Happy New Year",
          heldUntil: "infinity",
        },
      ],
      films: { players: ["ep-alice"], secrets: 1 },
    });
    expect(mock.client.rpc).toHaveBeenCalledWith("pack_held_until", { _day: "2027-01-01" });
  });

  it("knows a promise that is only made to a party's guests", async () => {
    withDb({
      "special_packs.select": {
        data: [
          { ...planned, promised_count: 3 },
          { ...planned, promised_set: "pets" },
        ],
      },
      "party_sets.select": { data: [{ collection: "party" }] },
    });
    const { packs } = await call<CardLaunch>("getCardLaunch");
    expect(packs.map((p) => p.forGuests)).toEqual([true, false]);
    expect(packs.map((p) => p.promisedCount)).toEqual([3, 1]);
    // A database without that column has to answer too, and it refuses a column asked for by name.
    expect(mock.callsFor("special_packs", "select")[0]?.columns).toBe("*");
  });

  it("has nothing planned once the time has been", async () => {
    withDb({ "card_launch.select": { data: { goes_live_at: BEEN, ...noBack } } });
    expect(await call<CardLaunch>("getCardLaunch")).toMatchObject({
      ready: true,
      goesLiveAt: null,
      backUrl: null,
    });
  });

  it.each([
    ["a database that cannot hold a pack yet holds none", "PGRST202", false],
    ["any other failure is not an answer", "57014", true],
  ])("%s", async (_, code, fails) => {
    withDb({
      "special_packs.select": { data: [{ day: "2027-01-01", card_count: 5, promised_set: "party", sets: [], title: null }] }, // prettier-ignore
      "rpc.pack_held_until": { error: { code, message: "no luck" } },
    });
    const asked = call<CardLaunch>("getCardLaunch");
    if (fails) await expect(asked).rejects.toThrow("no luck");
    else expect((await asked).packs[0]).toMatchObject({ heldUntil: null });
  });

  it("does not call a promise everybody's when it could not check whose it is", async () => {
    withDb({ "party_sets.select": { error: { message: "timeout" } } });
    await expect(call("getCardLaunch")).rejects.toThrow("timeout");
  });

  // The screen that reads this refuses to add a card, which is the whole point: there is no
  // column to wait in yet, so the card would be dealt.
  it("is not ready before the script has been run", async () => {
    const missing = { error: { code: "PGRST205", message: "no such table" } };
    withDb({
      "card_launch.select": missing,
      "special_packs.select": missing,
      "party_sets.select": missing,
    });
    expect(await call<CardLaunch>("getCardLaunch")).toEqual({
      ready: false,
      goesLiveAt: null,
      backUrl: null,
      packs: [],
      films: { players: [], secrets: 0 },
    });
  });
});

describe("the time and the switch", () => {
  it("hands Postgres a wall clock, and says no to a time that has been", async () => {
    withDb({ "rpc.set_card_launch": { data: { ok: true } } });
    await call("setCardLaunch", { newYorkTime: "2027-01-01T00:01" });
    expect(mock.client.rpc).toHaveBeenCalledWith("set_card_launch", {
      _new_york_time: "2027-01-01T00:01",
    });
    withDb({ "rpc.set_card_launch": { data: { ok: false, reason: "past" } } });
    await expect(call("setCardLaunch", { newYorkTime: "2020-01-01T00:01" })).rejects.toThrow(
      /already been/,
    );
  });

  // With a zone on it, Postgres would drop the zone and launch hours off.
  it.each(["2027-01-01T00:01:00Z", "2027-01-01T00:01-05:00", "2027-01-01", "midnight"])(
    "refuses %s as a time",
    async (newYorkTime) => {
      await expect(call("setCardLaunch", { newYorkTime })).rejects.toThrow();
      expect(mock.client.rpc).not.toHaveBeenCalled();
    },
  );

  it("puts the waiting cards into packs and says how many", async () => {
    withDb({ "rpc.launch_cards_now": { data: { ok: true, cards: 92 } } });
    expect(await call("launchCardsNow")).toEqual({ ok: true, cards: 92 });
  });
});

describe("dropPackPromise", () => {
  it("takes back the promise of that one day, and the line that tells people of it", async () => {
    withDb({ "rpc.pack_held_until": { data: "infinity" } });
    await call("dropPackPromise", { day: "2027-01-01" });
    const [update, ...more] = mock.callsFor("special_packs", "update");
    expect(more).toEqual([]);
    expect(update.payload).toEqual({ promised_set: null, line: null });
    expect(update.filters).toContainEqual({ method: "eq", args: ["day", "2027-01-01"] });
  });
});

describe("dropPackPromise, from a page that is out of date", () => {
  it.each([
    ["the card is there now", null],
    ["it is on its way", LATER],
  ])("keeps a promise that can be kept: %s", async (_, held) => {
    withDb({ "rpc.pack_held_until": { data: held } });
    await expect(call("dropPackPromise", { day: "2027-01-01" })).rejects.toThrow(
      "Nothing was changed",
    );
    expect(mock.callsFor("special_packs", "update")).toEqual([]);
  });
});

describe("the card back that waits", () => {
  const upload = () =>
    call("uploadLaunchCardBack", {
      dataUrls: { thumb: PNG, medium: PNG, large: PNG },
    });

  it("is kept for the launch, leaves the one in use alone, and replaces an earlier one", async () => {
    withDb({
      "card_launch.select": { data: { goes_live_at: LATER, ...back("first") } },
      "card_launch.update": { data: [{ back_path: "x" }] },
    });
    await upload();
    const [update] = mock.callsFor("card_launch", "update");
    expect(update.payload).toMatchObject({ back_event_id: EVENT_ID });
    expect((update.payload as { back_path: string }).back_path).toMatch(/universal-back-\d+-large/);
    expect(mock.callsFor("events", "update")).toEqual([]);
    expect(removed().sort()).toEqual([
      "cards/first-large.webp",
      "cards/first-medium.webp",
      "cards/first-thumb.webp",
    ]);
  });

  // It went live between the look and the change, so its files are the ones on every card.
  it.each([
    ["the one that was there", back("first"), ["eq", "back_path", "cards/first-large.webp"]],
    ["none, when there was none", noBack, ["is", "back_path", null]],
  ])("only ever changes %s", async (_, before, [method, ...args]) => {
    withDb({
      "card_launch.select": { data: { goes_live_at: LATER, ...before } },
      "card_launch.update": { data: [] },
    });
    await call("deleteLaunchCardBack");
    const [update] = mock.callsFor("card_launch", "update");
    expect(update.filters).toContainEqual({ method, args });
    expect(removed()).toEqual([]);
  });

  // A file nothing points at would stay in storage for good.
  it("is refused with no launch to wait for, and leaves no files behind", async () => {
    withDb({
      "card_launch.select": { data: { goes_live_at: BEEN, ...noBack } },
      "card_launch.update": { data: [] },
    });
    await expect(upload()).rejects.toThrow(/No launch is planned/);
    const sent = mock.storageBucket.upload.mock.calls.map(([path]) => path as string);
    expect(sent).toHaveLength(3);
    expect(removed().sort()).toEqual([...sent].sort());
  });

  it("can be taken away again", async () => {
    withDb({
      "card_launch.select": { data: { goes_live_at: LATER, ...back("first") } },
      "card_launch.update": { data: [{ back_path: null }] },
    });
    await call("deleteLaunchCardBack");
    expect(mock.callsFor("card_launch", "update")[0].payload).toEqual(noBack);
    expect(removed()).toContain("cards/first-large.webp");
  });
});

describe("readUniversalBack", () => {
  const inUse = (name: string) => ({
    data: {
      card_back_path: `cards/${name}.webp`,
      card_back_path_thumb: null,
      card_back_path_medium: null,
    },
  });
  const read = async () => (await import("./card-launch.server")).readUniversalBack(EVENT_ID);

  it.each([
    ["no launch", null],
    ["a launch without a back", { goes_live_at: BEEN, ...noBack }],
    ["a back whose time has not come", { goes_live_at: LATER, ...back("new") }],
  ])("reads the one in use, once, with %s", async (_, launch) => {
    withDb({ "events.select": inUse("old"), "card_launch.select": { data: launch } });
    expect((await read()).data?.card_back_path).toBe("cards/old.webp");
    expect(mock.callsFor("events", "select")).toHaveLength(1);
    expect(mock.client.rpc).not.toHaveBeenCalled();
  });

  it("still reads it when the launch cannot be read at all", async () => {
    withDb({ "events.select": inUse("old"), "card_launch.select": { error: { message: "gone" } } });
    expect((await read()).data?.card_back_path).toBe("cards/old.webp");
  });

  it("puts the waiting one in place at the first look after the launch, and cleans up", async () => {
    withDb({
      "events.select": inUse("new"),
      "card_launch.select": { data: { goes_live_at: BEEN, ...back("new") } },
      "rpc.take_launch_card_back": { data: ["cards/old.webp"] },
    });
    expect((await read()).data?.card_back_path).toBe("cards/new.webp");
    expect(removed()).toEqual(["cards/old.webp"]);
  });

  // The other way round it could hold on to the old one, whose files that somebody just deleted.
  it("reads the back only after it knows whether another one is due", async () => {
    withDb({
      "events.select": inUse("new"),
      "card_launch.select": { data: { goes_live_at: BEEN, ...noBack } },
    });
    await read();
    expect(mock.calls.map((c) => c.table)).toEqual(["card_launch", "events"]);
  });

  // January 1, 2027: the database refused the swap, nobody was told, and the old back stayed.
  it("shows the waiting one, and says so in the log, when the swap is refused", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const refusal = { message: "UPDATE requires a WHERE clause" };
    withDb({
      "events.select": inUse("old"),
      "card_launch.select": { data: { goes_live_at: BEEN, ...back("new") } },
      "rpc.take_launch_card_back": { error: refusal },
    });
    expect((await read()).data).toEqual({
      card_back_path: "cards/new-large.webp",
      card_back_path_thumb: "cards/new-thumb.webp",
      card_back_path_medium: "cards/new-medium.webp",
    });
    expect(log).toHaveBeenCalledWith(expect.any(String), expect.objectContaining(refusal));
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("deletes nothing when somebody else got there first", async () => {
    withDb({
      "events.select": inUse("new"),
      "card_launch.select": { data: { goes_live_at: BEEN, ...back("new") } },
      "rpc.take_launch_card_back": { data: null },
    });
    expect((await read()).data?.card_back_path).toBe("cards/new.webp");
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
  });
});
