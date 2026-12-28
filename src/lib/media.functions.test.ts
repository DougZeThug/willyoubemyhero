// Card artwork: signed URLs, uploads, and the cache that keeps a URL string
// stable so the browser's own HTTP cache can do its job.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, memberHeaders } from "@/test/server-fn";
import { signAdminToken, signMemberToken } from "./session.server";
import { buildIntroFile, TINY_WEBP } from "./intro/build-intro-file";
import { MAX_INTRO_BYTES, type ImageUrlSet } from "./media";

let mock = createSupabaseMock();

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

// The public client is built with createClient directly rather than imported,
// so it is stubbed at the supabase-js boundary.
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => mock.client,
}));

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";
const OTHER_EVENT_ID = "00000000-0000-4000-8000-0000000000ee";
const CARD_ID = "00000000-0000-4000-8000-000000000011";
const PARTICIPANT_ID = "00000000-0000-4000-8000-0000000000aa";

/** A 1×1 transparent PNG. */
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const threeSizes = (large: string) => ({ thumb: large, medium: large, large });
/** One stored path in all three variant columns of `prefix`. */
const sized = (prefix: string, path: string | null) => ({
  [prefix]: path,
  [`${prefix}_thumb`]: path,
  [`${prefix}_medium`]: path,
});
const cardRow = (id: string, front: string | null, back: string | null = null) => ({
  id,
  ...sized("card_path", front),
  ...sized("card_back_path", back),
});
/** The two files a front may have beside it. */
const layerFiles = (cardPath: string) => [`${cardPath}.maps.webp`, `${cardPath}.backdrop.webp`];
/** Those, and the introduction film. */
const frontFiles = (cardPath: string) => [...layerFiles(cardPath), `${cardPath}.intro.webp`];
/** The film again, when it was added ahead of a launch. */
const launchFilm = (cardPath: string) => `${cardPath}.intro-launch.webp`;
const signed = (url: string) => ({ data: { signedUrl: url }, error: null });
const urlSet = (url: string) => ({ thumb: url, medium: url, large: url });

/** The roster row an upload replaces art on, scoped to the event; foreign-row tests override them.
 */
const IN_EVENT: SupabaseResponses = {
  "event_participants.select": { data: { card_path: "cards/old-front" } },
  "event_participants.update": { data: [{ id: CARD_ID }] },
};
const OK_STORAGE: SupabaseResponses = {
  "storage.upload": { data: { path: "ok" }, error: null },
  "storage.createSignedUrl": signed("https://cdn/new"),
  "storage.remove": { data: null, error: null },
};

function withDb(responses: SupabaseResponses = {}) {
  mock = createSupabaseMock({ ...IN_EVENT, ...responses });
}

const asAdmin = (eventId = EVENT_ID) => adminHeaders(signAdminToken(eventId).token);

type Mod = typeof import("./media.functions");

/** Each call gets a fresh module, so the signed-url cache starts empty. */
async function freshModule() {
  vi.resetModules();
  return import("./media.functions");
}

async function call<T = unknown>(
  fn: keyof Mod,
  data: unknown,
  headers: Record<string, string> = asAdmin(),
) {
  const mod = await freshModule();
  return callServerFn<T>(mod[fn] as Parameters<typeof callServerFn>[0], { data, headers });
}

/** Mint a distinct signed URL per call, so cache hits are visible. */
function signingCounter() {
  let n = 0;
  return {
    get count() {
      return n;
    },
    response: () => signed(`https://cdn/signed-${++n}`),
  };
}

const lookupAndWriteScoped = (table = "event_participants") => {
  const [lookup] = mock.callsFor(table, "select");
  const [update] = mock.callsFor(table, "update");
  expect(mock.eqValue(lookup, "event_id")).toBe(EVENT_ID);
  expect(mock.eqValue(update, "event_id")).toBe(EVENT_ID);
};

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  vi.useRealTimers();
  withDb();
});

describe("signed url cache", () => {
  const photo = { id: CARD_ID, ...sized("photo_path", "photos/a.jpg") };
  const photoUrls = () =>
    call<Record<string, ImageUrlSet>>("getEventPhotoUrls", { eventId: EVENT_ID }, {});

  it("rejects a failed photo lookup instead of returning an empty roster", async () => {
    withDb({ "event_participants.select": { error: { message: "photo read failed" } } });
    await expect(photoUrls()).rejects.toMatchObject({ message: "photo read failed" });
  });

  it("hands back the same url set for the same object, and re-signs once reuse lapses", async () => {
    // A fresh token per call is what made 30 full-size images re-download on
    // every refetch: the browser had never seen the URL before.
    const signer = signingCounter();
    withDb({
      "event_participants.select": { data: [photo] },
      "storage.createSignedUrl": signer.response,
    });
    const mod = await freshModule();
    const read = () =>
      callServerFn<Record<string, ImageUrlSet>>(mod.getEventPhotoUrls, {
        data: { eventId: EVENT_ID },
      });

    expect(await read()).toEqual(await read());
    expect(signer.count).toBe(1);

    // Reuse lasts 6h; the token itself is good for 8h.
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 7 * 60 * 60_000);
    expect((await read())[CARD_ID]).toEqual(urlSet("https://cdn/signed-2"));
    expect(signer.count).toBe(2);
  });

  it("signs one object once even when many cards ask at the same moment", async () => {
    // The in-flight map is what stops two concurrent requests minting two URLs
    // for the same file.
    const signer = signingCounter();
    withDb({
      "event_participants.select": {
        data: ["ep-1", "ep-2", "ep-3"].map((id) => cardRow(id, "cards/shared.webp")),
      },
      "events.select": { data: { card_back_path: null } },
      "storage.createSignedUrl": signer.response,
    });
    const urls = await call<Record<string, { front: ImageUrlSet | null }>>("getEventCardUrls", {
      eventId: EVENT_ID,
    });
    expect(signer.count).toBe(1);
    expect(urls["ep-1"].front).toEqual(urls["ep-3"].front);
  });

  it.each([
    ["a participant with no artwork", { id: CARD_ID, ...sized("photo_path", null) }, signed("x")],
    ["a card whose signing failed", photo, { data: null, error: { message: "not found" } }],
  ])("returns nothing for %s rather than a broken url", async (_label, row, signing) => {
    withDb({ "event_participants.select": { data: [row] }, "storage.createSignedUrl": signing });
    expect(await photoUrls()).toEqual({});
  });
});

describe("getEventCardUrls", () => {
  const UNIVERSAL = { data: sized("card_back_path", "cards/universal.webp") };
  const cardUrls = () =>
    call<Record<string, { front: ImageUrlSet | null; back: ImageUrlSet | null }>>(
      "getEventCardUrls",
      { eventId: EVENT_ID },
      {},
    );

  it.each(["event_participants.select", "events.select"])(
    "rejects a failed %s read instead of returning partial artwork",
    async (failedRead) => {
      withDb({
        "event_participants.select": { data: [] },
        "events.select": { data: null },
        [failedRead]: { error: { message: "card read failed" } },
      });
      await expect(cardUrls()).rejects.toMatchObject({ message: "card read failed" });
    },
  );

  it("prefers a player's own back over the event's universal one", async () => {
    const signer = signingCounter();
    withDb({
      "event_participants.select": {
        data: [cardRow(CARD_ID, "cards/front.webp", "cards/own.webp")],
      },
      "events.select": UNIVERSAL,
      "storage.createSignedUrl": signer.response,
    });
    const urls = await cardUrls();
    // universal, front, own — three distinct objects, three distinct url sets.
    expect(signer.count).toBe(3);
    expect(urls[CARD_ID].back).not.toBeNull();
    expect(urls[CARD_ID].back).not.toBe(urls[CARD_ID].front);
  });

  it.each([
    ["falls back to the universal back", "cards/front.webp", { back: urlSet("https://cdn/u") }],
    [
      "includes a player with no art of their own once a universal back exists",
      null,
      { front: null, back: urlSet("https://cdn/u") },
    ],
  ])("%s", async (_label, front, expected) => {
    withDb({
      "event_participants.select": { data: [cardRow(CARD_ID, front)] },
      "events.select": UNIVERSAL,
      "storage.createSignedUrl": signed("https://cdn/u"),
    });
    expect((await cardUrls())[CARD_ID]).toMatchObject(expected);
  });

  it("drops a player with no art when there is no universal back either, and needs no session", async () => {
    // Called with no headers at all: the vault is public.
    withDb({
      "event_participants.select": { data: [cardRow(CARD_ID, null)] },
      "events.select": { data: { card_back_path: null } },
    });
    await expect(cardUrls()).resolves.toEqual({});
  });
});

describe("card layers in getEventCardUrls", () => {
  const FRONT = "cards/front.webp";
  type Urls = Record<string, { front: ImageUrlSet | null; back: ImageUrlSet | null }>;
  /** Storage holding exactly `files`, minting a new url each time it signs one. */
  function bucketWith(...files: string[]) {
    const asked: string[][] = [];
    const response = (c: { filters: { args: unknown[] }[] }) => {
      const paths = c.filters[0].args[0] as string[];
      asked.push(paths);
      const data = paths.map((path) => ({
        path,
        error: files.includes(path) ? null : "Either the object does not exist",
        signedUrl: files.includes(path) ? `https://cdn/${path}?t=${asked.length}` : null,
      }));
      return { data, error: null };
    };
    return { asked, response };
  }
  const reader = (mod: Mod) => () =>
    callServerFn<Urls>(mod.getEventCardUrls, { data: { eventId: EVENT_ID } });
  const roster = (bulk: SupabaseResponses[string], rows = [cardRow(CARD_ID, FRONT)]) =>
    withDb({
      "event_participants.select": { data: rows },
      "events.select": { data: sized("card_back_path", "cards/universal.webp") },
      "storage.createSignedUrl": signed("https://cdn/card"),
      "storage.createSignedUrls": bulk,
    });

  it("gives a front both layer urls when both files are there, and a back none", async () => {
    roster(bucketWith(...layerFiles(FRONT), ...layerFiles("cards/own.webp")).response, [
      cardRow(CARD_ID, FRONT, "cards/own.webp"),
    ]);
    const urls = await reader(await freshModule())();
    expect(urls[CARD_ID].front).toEqual({
      ...urlSet("https://cdn/card"),
      layers: {
        maps: `https://cdn/${FRONT}.maps.webp?t=1`,
        backdrop: `https://cdn/${FRONT}.backdrop.webp?t=1`,
      },
    });
    expect(urls[CARD_ID].back).not.toHaveProperty("layers");
  });

  it.each([
    ["neither file", []],
    ["only the maps", [`${FRONT}.maps.webp`]],
    ["only the backdrop", [`${FRONT}.backdrop.webp`]],
  ])("leaves the key out with %s", async (_label, files) => {
    roster(bucketWith(...files).response);
    const urls = await reader(await freshModule())();
    expect(urls[CARD_ID].front).toStrictEqual(urlSet("https://cdn/card"));
  });

  it.each([
    ["answers with an error", () => ({ data: null, error: { message: "storage down" } })],
    [
      "throws",
      () => {
        throw new Error("network");
      },
    ],
  ])("still returns every card url when the bulk sign %s", async (_label, bulk) => {
    roster(bulk);
    const urls = await reader(await freshModule())();
    expect(mock.storageBucket.createSignedUrls).toHaveBeenCalledTimes(1);
    expect(urls[CARD_ID]).toStrictEqual({
      front: urlSet("https://cdn/card"),
      back: urlSet("https://cdn/card"),
    });
  });

  it("signs the whole roster in one call, and asks for nothing without a front", async () => {
    const bucket = bucketWith();
    roster(bucket.response, [
      cardRow("ep-1", "cards/1.webp"),
      cardRow("ep-2", "cards/2.webp"),
      cardRow("ep-3", null),
    ]);
    await reader(await freshModule())();
    expect(bucket.asked).toEqual([[...frontFiles("cards/1.webp"), ...frontFiles("cards/2.webp")]]);
  });

  it("does not sign a file again inside the reuse window, but keeps asking after a miss", async () => {
    const bucket = bucketWith(...frontFiles("cards/1.webp"));
    roster(bucket.response, [cardRow("ep-1", "cards/1.webp"), cardRow("ep-2", "cards/2.webp")]);
    const read = reader(await freshModule());
    const first = await read();
    const second = await read();
    expect(second["ep-1"].front).toEqual(first["ep-1"].front);
    expect(second["ep-1"].front).toHaveProperty("layers");
    expect(bucket.asked[1]).toEqual(frontFiles("cards/2.webp"));

    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 7 * 60 * 60_000);
    await read();
    expect(bucket.asked[2]).toEqual([...frontFiles("cards/1.webp"), ...frontFiles("cards/2.webp")]);
  });

  it("makes no call at all once every file is signed", async () => {
    const bucket = bucketWith(...frontFiles(FRONT));
    roster(bucket.response);
    const read = reader(await freshModule());
    await read();
    await read();
    expect(bucket.asked).toHaveLength(1);
  });

  it.each([
    ["with depth", layerFiles(FRONT), true],
    ["without depth", [], false],
  ])("gives a front %s its introduction url when there is one", async (_label, others, layered) => {
    roster(bucketWith(...others, `${FRONT}.intro.webp`).response, [
      cardRow(CARD_ID, FRONT, "cards/own.webp"),
    ]);
    const urls = await reader(await freshModule())();
    expect(urls[CARD_ID].front?.intro).toBe(`https://cdn/${FRONT}.intro.webp?t=1`);
    expect("layers" in (urls[CARD_ID].front ?? {})).toBe(layered);
    expect(urls[CARD_ID].back).not.toHaveProperty("intro");
  });

  it("signs afresh after an upload wrote new bytes to the same paths", async () => {
    const bucket = bucketWith(...layerFiles(FRONT));
    roster(bucket.response);
    const mod = await freshModule();
    const before = await reader(mod)();
    // The upload reads one row, where the roster read lists them.
    mock.client.from.mockReturnValueOnce({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: { card_path: FRONT }, error: null }),
          }),
        }),
      }),
    } as never);
    await callServerFn(mod.uploadCardLayers, {
      data: {
        eventId: EVENT_ID,
        eventParticipantId: CARD_ID,
        maps: "data:image/webp;base64,UklGRh4AAABXRUJQ",
        backdrop: "data:image/webp;base64,UklGRh4AAABXRUJQ",
      },
      headers: asAdmin(),
    });
    const after = await reader(mod)();
    expect(bucket.asked).toHaveLength(2);
    expect(after[CARD_ID].front?.layers).toBeDefined();
    expect(after[CARD_ID].front?.layers).not.toEqual(before[CARD_ID].front?.layers);
  });
});

describe("uploadCardLayers", () => {
  const FRONT = "cards/front-1.webp";
  const webp = (body: string) => `data:image/webp;base64,${btoa(`RIFF....WEBP${body}`)}`;
  const bytes = (body: string) => new TextEncoder().encode(`RIFF....WEBP${body}`);
  const MAPS = webp("heights and a mask");
  const BACKDROP = webp("what the player hides");
  const upload = (
    over: Record<string, unknown> = {},
    headers: Record<string, string> = asAdmin(),
  ) =>
    call(
      "uploadCardLayers",
      {
        eventId: EVENT_ID,
        eventParticipantId: CARD_ID,
        maps: MAPS,
        backdrop: BACKDROP,
        ...over,
      },
      headers,
    );
  const untouched = () => {
    expect(mock.storageBucket.upload).not.toHaveBeenCalled();
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
  };

  beforeEach(() =>
    withDb({ ...OK_STORAGE, "event_participants.select": { data: { card_path: FRONT } } }),
  );

  it.each([
    ["no token", {}],
    ["a member token", memberHeaders(signMemberToken(PARTICIPANT_ID).token)],
    ["an admin for a different event", asAdmin(OTHER_EVENT_ID)],
  ])("refuses %s before reading or uploading anything", async (_label, headers) => {
    await expect(upload({}, headers)).rejects.toThrow("Admin PIN required");
    expect(mock.calls).toHaveLength(0);
    untouched();
  });

  it("refuses a roster row of another event", async () => {
    withDb({ ...OK_STORAGE, "event_participants.select": { data: null } });
    await expect(upload()).rejects.toThrow("not part of this event");
    const [lookup] = mock.callsFor("event_participants", "select");
    expect(mock.eqValue(lookup, "id")).toBe(CARD_ID);
    expect(mock.eqValue(lookup, "event_id")).toBe(EVENT_ID);
    untouched();
  });

  it("refuses a player with no card front, who has nowhere to put them", async () => {
    withDb({ ...OK_STORAGE, "event_participants.select": { data: { card_path: null } } });
    await expect(upload()).rejects.toThrow("Upload that athlete's card front before its layers.");
    untouched();
  });

  it.each([
    ["a png", PNG],
    ["a jpeg", "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/"],
  ])("refuses %s in either half", async (_label, dataUrl) => {
    await expect(upload({ maps: dataUrl })).rejects.toThrow("have to be WebP");
    untouched();
    await expect(upload({ backdrop: dataUrl })).rejects.toThrow("have to be WebP");
    untouched();
  });

  it("writes the exact bytes beside the art the row points at, and no database row", async () => {
    await expect(upload()).resolves.toEqual({ ok: true });
    const stored = mock.storageBucket.upload.mock.calls;
    expect(stored.map(([path]) => path)).toEqual(layerFiles(FRONT));
    expect(stored.map(([, body]) => body)).toEqual([
      bytes("heights and a mask"),
      bytes("what the player hides"),
    ]);
    for (const [, , options] of stored) {
      expect(options).toEqual({ contentType: "image/webp", upsert: true });
    }
    expect(mock.callsFor("event_participants", "update")).toHaveLength(0);
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
  });

  it("takes both back when one of them fails, once both have finished", async () => {
    let landed = false;
    mock.storageBucket.upload.mockImplementation(async (path: string) => {
      if (path.endsWith(".backdrop.webp")) return { data: null, error: { message: "bucket full" } };
      await new Promise((resolve) => setTimeout(resolve, 5));
      landed = true;
      return { data: { path }, error: null };
    });
    mock.storageBucket.remove.mockImplementation(() => {
      expect(landed).toBe(true);
      return Promise.resolve({ data: null, error: null });
    });
    await expect(upload()).rejects.toMatchObject({ message: "bucket full" });
    expect(mock.storageBucket.remove).toHaveBeenCalledTimes(1);
    expect(mock.storageBucket.remove).toHaveBeenCalledWith(layerFiles(FRONT));
  });
});

describe("AC 12: uploadCardIntro", () => {
  const FRONT = "cards/front-1.webp";
  const FILM_PATH = `${FRONT}.intro.webp`;
  const FILM = buildIntroFile();
  const dataUrl = (bytes: Uint8Array, type = "image/webp") =>
    `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
  const upload = (
    over: Record<string, unknown> = {},
    headers: Record<string, string> = asAdmin(),
  ) =>
    call(
      "uploadCardIntro",
      { eventId: EVENT_ID, eventParticipantId: CARD_ID, file: dataUrl(FILM), ...over },
      headers,
    );
  const nothingStored = () => {
    expect(mock.storageBucket.upload).not.toHaveBeenCalled();
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
    expect(mock.callsFor("event_participants", "update")).toHaveLength(0);
  };

  beforeEach(() =>
    withDb({ ...OK_STORAGE, "event_participants.select": { data: { card_path: FRONT } } }),
  );

  it.each([
    ["no token", {}],
    ["a member token", memberHeaders(signMemberToken(PARTICIPANT_ID).token)],
    ["an admin for a different event", asAdmin(OTHER_EVENT_ID)],
  ])("refuses %s before reading or uploading anything", async (_label, headers) => {
    await expect(upload({}, headers)).rejects.toThrow("Admin PIN required");
    expect(mock.calls).toHaveLength(0);
    nothingStored();
  });

  it.each([
    ["a plain picture", dataUrl(TINY_WEBP)],
    ["a film cut short", dataUrl(FILM.subarray(0, FILM.length - 9))],
    ["a film calling itself a png", dataUrl(FILM, "image/png")],
  ])("refuses %s", async (_label, file) => {
    await expect(upload({ file })).rejects.toThrow("no introduction in that file");
    nothingStored();
  });

  it("refuses a film over the limit", async () => {
    await expect(upload({ file: dataUrl(new Uint8Array(MAX_INTRO_BYTES + 1)) })).rejects.toThrow(
      "An introduction can be 2.5 MB at most.",
    );
    nothingStored();
  });

  it.each([
    ["a roster row of another event", null, "not part of this event"],
    ["a player with no card front", { card_path: null }, "card front before the introduction"],
  ])("refuses %s", async (_label, data, says) => {
    withDb({ ...OK_STORAGE, "event_participants.select": { data } });
    await expect(upload()).rejects.toThrow(says);
    const [lookup] = mock.callsFor("event_participants", "select");
    expect(mock.eqValue(lookup, "id")).toBe(CARD_ID);
    expect(mock.eqValue(lookup, "event_id")).toBe(EVENT_ID);
    nothingStored();
  });

  it("stores the exact bytes under the path the row names, and touches the row so screens refetch", async () => {
    // A path in the payload is ignored: it would decide which file gets overwritten.
    await expect(upload({ card_path: "cards/somebody-else.webp" })).resolves.toEqual({ ok: true });
    const [[path, body, options]] = mock.storageBucket.upload.mock.calls;
    expect(path).toBe(FILM_PATH);
    expect(body).toEqual(FILM);
    expect(options).toEqual({ contentType: "image/webp", upsert: true, cacheControl: "60" });
    const [touch, ...more] = mock.callsFor("event_participants", "update");
    expect(more).toHaveLength(0);
    expect(touch.payload).toEqual({ card_path: FRONT });
    expect(mock.eqValue(touch, "id")).toBe(CARD_ID);
    expect(mock.eqValue(touch, "event_id")).toBe(EVENT_ID);
    expect(mock.eqValue(touch, "card_path")).toBe(FRONT);
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
  });

  it("takes the film back when the card was replaced while it went up", async () => {
    withDb({
      ...OK_STORAGE,
      "event_participants.select": { data: { card_path: FRONT } },
      "event_participants.update": { data: [] },
    });
    await expect(upload()).rejects.toThrow("That card changed");
    expect(mock.storageBucket.remove).toHaveBeenCalledExactlyOnceWith([FILM_PATH]);
  });

  // The published app can be older than this one, and plays whatever lies at FILM_PATH.
  it("keeps it where nobody looks while a launch is planned, and takes that back too", async () => {
    const held = { ...OK_STORAGE, "rpc.hold_film": { data: true } };
    withDb({ ...held, "event_participants.select": { data: { card_path: FRONT } } });
    await expect(upload()).resolves.toEqual({ ok: true });
    expect(mock.client.rpc).toHaveBeenCalledWith("hold_film", { _art_path: FRONT });
    expect(mock.storageBucket.upload.mock.calls.map(([path]) => path)).toEqual([launchFilm(FRONT)]);

    withDb({
      ...held,
      "event_participants.select": { data: { card_path: FRONT } },
      "event_participants.update": { data: [] },
    });
    await expect(upload()).rejects.toThrow("That card changed");
    expect(mock.storageBucket.remove).toHaveBeenCalledExactlyOnceWith([launchFilm(FRONT)]);
  });

  it("stores nothing when nobody can say whether it has to wait", async () => {
    withDb({
      ...OK_STORAGE,
      "event_participants.select": { data: { card_path: FRONT } },
      "rpc.hold_film": { error: { message: "no such function" } },
    });
    await expect(upload()).rejects.toThrow("Nothing was added");
    nothingStored();
  });

  // An upload that failed before an earlier launch leaves its line in the list, and nothing else.
  it("is not stopped by a line for a film that nobody ever had", async () => {
    const refused = { error: { code: "P0001", message: "with an earlier launch" } };
    const db = { ...OK_STORAGE, "event_participants.select": { data: { card_path: FRONT } } };
    withDb({ ...db, "rpc.hold_film": [refused, { data: true }] });
    await expect(upload()).resolves.toEqual({ ok: true });
    const [gone, ...more] = mock.callsFor("launch_films", "delete");
    expect(more).toHaveLength(0);
    expect(mock.eqValue(gone, "art_path")).toBe(FRONT);
    // Never one that is waiting.
    expect(gone.filters).toContainEqual({ method: "lte", args: ["goes_live_at", expect.any(String)] }); // prettier-ignore
    expect(mock.storageBucket.upload.mock.calls.map(([path]) => path)).toEqual([launchFilm(FRONT)]);
  });

  it.each([
    ["the film is there", { data: [{ path: launchFilm(FRONT), signedUrl: "https://signed" }] }],
    ["storage does not say", { error: { message: "down" } }],
  ])("leaves the line alone when %s", async (_label, answer) => {
    withDb({
      ...OK_STORAGE,
      "event_participants.select": { data: { card_path: FRONT } },
      "rpc.hold_film": { error: { code: "P0001", message: "with an earlier launch" } },
      "storage.createSignedUrls": answer,
    });
    await expect(upload()).rejects.toThrow("Nothing was added. with an earlier launch");
    expect(mock.callsFor("launch_films", "delete")).toHaveLength(0);
    nothingStored();
  });

  it("says so when an earlier one could not be taken out of its way", async () => {
    withDb({
      ...OK_STORAGE,
      "event_participants.select": { data: { card_path: FRONT } },
      "launch_films.delete": { error: { message: "down" } },
    });
    await expect(upload()).rejects.toThrow(/an earlier one may still play.*Add it again/);
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
  });

  it("takes the place of one that came with an earlier launch", async () => {
    withDb({
      ...OK_STORAGE,
      "event_participants.select": { data: { card_path: FRONT } },
      "launch_films.delete": { data: [{ art_path: FRONT }] },
    });
    await expect(upload()).resolves.toEqual({ ok: true });
    expect(mock.storageBucket.upload.mock.calls.map(([path]) => path)).toEqual([FILM_PATH]);
    expect(mock.storageBucket.remove).toHaveBeenCalledExactlyOnceWith([launchFilm(FRONT)]);
  });

  it("does not touch the row when storage refuses the file", async () => {
    withDb({
      ...OK_STORAGE,
      "event_participants.select": { data: { card_path: FRONT } },
      "storage.upload": { error: { message: "bucket full" } },
    });
    await expect(upload()).rejects.toMatchObject({ message: "bucket full" });
    expect(mock.callsFor("event_participants", "update")).toHaveLength(0);
  });

  // The server half of keeping films out of every box for pictures; the browser half is in
  // image-encode.test.ts.
  it.each([
    ["uploadParticipantCard front", "uploadParticipantCard", { side: "front" }],
    ["uploadParticipantCard back", "uploadParticipantCard", { side: "back" }],
    ["uploadParticipantPhoto", "uploadParticipantPhoto", {}],
    ["uploadEventCardBack", "uploadEventCardBack", {}],
  ] as const)("AC 11: %s refuses a film as a picture", async (_label, fn, extra) => {
    await expect(
      call(fn, {
        eventId: EVENT_ID,
        eventParticipantId: CARD_ID,
        dataUrls: threeSizes(dataUrl(FILM)),
        ...extra,
      }),
    ).rejects.toThrow("That is an introduction, not a picture");
    nothingStored();
  });

  it("AC 11: the bulk card upload refuses a film as a picture", async () => {
    const res = await call<{ ok: boolean; results: { error?: string }[] }>(
      "uploadParticipantCardsBulk",
      {
        eventId: EVENT_ID,
        items: [
          { eventParticipantId: CARD_ID, side: "front", dataUrls: threeSizes(dataUrl(FILM)) },
        ],
      },
    );
    expect(res.ok).toBe(false);
    expect(res.results[0].error).toContain("That is an introduction, not a picture");
    nothingStored();
  });
});

describe("uploads", () => {
  const upload = (
    dataUrls = threeSizes(PNG),
    side = "front",
    headers: Record<string, string> = asAdmin(),
  ) =>
    call(
      "uploadParticipantCard",
      { eventId: EVENT_ID, eventParticipantId: CARD_ID, side, dataUrls },
      headers,
    );

  beforeEach(() => withDb(OK_STORAGE));

  it.each([
    ["no token", {}],
    ["a member token", memberHeaders(signMemberToken(PARTICIPANT_ID).token)],
    ["an admin for a different event", asAdmin(OTHER_EVENT_ID)],
  ])("requires the commissioner: refuses %s", async (_label, headers) => {
    await expect(upload(threeSizes(PNG), "front", headers)).rejects.toThrow("Admin PIN required");
  });

  it.each([
    ["front", "card_path", "card_back_path"],
    ["back", "card_back_path", "card_path"],
  ])("writes the %s face to its own column", async (side, column, other) => {
    await upload(threeSizes(PNG), side);
    const [update] = mock.callsFor("event_participants", "update");
    expect(update.payload).toHaveProperty(column);
    expect(update.payload).not.toHaveProperty(other);
  });

  it("accepts a png, jpeg and webp, normalising jpg to jpeg", async () => {
    await upload();
    expect(mock.storageBucket.upload).toHaveBeenCalledWith(
      expect.stringMatching(/^cards\/.+-front-\d+-(large|medium|thumb)\.png$/),
      expect.any(Uint8Array),
      expect.objectContaining({ contentType: "image/png" }),
    );
    await expect(
      upload(threeSizes("data:image/jpeg;base64,/9j/4AAQSkZJRg==")),
    ).resolves.toBeTruthy();
    await expect(
      upload(threeSizes("data:image/webp;base64,UklGRh4AAABXRUJQ")),
    ).resolves.toBeTruthy();
    await upload(threeSizes("data:image/jpg;base64,/9j/4AAQSkZJRg=="));
    expect(mock.storageBucket.upload).toHaveBeenLastCalledWith(
      expect.stringMatching(/\.jpeg$/),
      expect.any(Uint8Array),
      expect.anything(),
    );
  });

  it.each([
    ["an svg, which can carry script", "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="],
    ["a gif", "data:image/gif;base64,R0lGODlhAQABAAAAACw="],
    ["a pdf dressed as a data url", "data:application/pdf;base64,JVBERi0xLjQK"],
    ["bare base64 with no data url wrapper", "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAA"],
    ["a remote url", "https://example.com/evil.png?x=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
  ])("rejects %s", async (_label, dataUrl) => {
    await expect(upload(threeSizes(dataUrl))).rejects.toThrow("Unsupported image format");
  });

  it("gives every upload a distinct path, so a re-upload cannot be cached stale", async () => {
    await upload();
    await upload();
    const paths = mock.storageBucket.upload.mock.calls.map((c) => c[0]);
    expect(paths[0]).toContain(`cards/${EVENT_ID}/${CARD_ID}-front-`);
    expect(paths).toHaveLength(6);
  });

  it("surfaces a storage failure instead of pointing the row at nothing", async () => {
    withDb({ "storage.upload": { data: null, error: { message: "bucket full" } } });
    await expect(upload()).rejects.toBeTruthy();
    expect(mock.callsFor("event_participants", "update")).toHaveLength(0);
  });
});

describe("uploadParticipantCardsBulk", () => {
  const item = { eventParticipantId: CARD_ID, side: "front", dataUrls: threeSizes(PNG) };
  const bulk = (items: unknown[], headers: Record<string, string> = asAdmin()) =>
    call<{ ok: boolean; results: { ok: boolean; error?: string }[] }>(
      "uploadParticipantCardsBulk",
      { eventId: EVENT_ID, items },
      headers,
    );

  it("requires the commissioner", async () => {
    await expect(bulk([item], {})).rejects.toThrow("Admin PIN required");
  });

  it("reports per-item outcomes and keeps going past a bad one", async () => {
    withDb(OK_STORAGE);
    const bad = {
      ...item,
      side: "back",
      dataUrls: threeSizes("data:image/gif;base64,R0lGODlhAQABAAAAACw="),
    };
    const res = await bulk([item, bad]);
    expect(res.ok).toBe(false);
    expect(res.results[0].ok).toBe(true);
    expect(res.results[1]).toMatchObject({ ok: false, error: "Unsupported image format" });
  });

  it.each([0, 41])("rejects a batch of %i, outside 1..40", async (size) => {
    await expect(bulk(Array.from({ length: size }, () => item))).rejects.toThrow();
  });
});

describe("getEventCardBack", () => {
  const back = () => call("getEventCardBack", { eventId: EVENT_ID }, {});

  it("rejects a failed event lookup instead of reporting no back", async () => {
    withDb({ "events.select": { error: { message: "back read failed" } } });
    await expect(back()).rejects.toMatchObject({ message: "back read failed" });
  });

  it.each([
    [
      "null urls when the event has no universal back",
      "",
      { thumb: null, medium: null, large: null },
    ],
    ["the signed back when there is one", "cards/universal.webp", urlSet("https://cdn/u")],
  ])("returns %s", async (_label, path, urls) => {
    withDb({
      "events.select": { data: sized("card_back_path", path || null) },
      "storage.createSignedUrl": signed("https://cdn/u"),
    });
    expect(await back()).toEqual({ urls });
  });
});

describe("deletes", () => {
  const OLD = ["cards/old.jpg", "cards/old-thumb.jpg", "cards/old-medium.jpg"];
  const OLD_BACK = [
    "cards/universal.webp",
    "cards/universal-thumb.webp",
    "cards/universal-medium.webp",
  ];
  const columns = (prefix: string, values: (string | null)[]) => ({
    [prefix]: values[0],
    [`${prefix}_thumb`]: values[1],
    [`${prefix}_medium`]: values[2],
  });
  const cases = [
    {
      fn: "deleteParticipantCard",
      table: "event_participants",
      data: { eventId: EVENT_ID, eventParticipantId: CARD_ID, side: "front" },
      row: { id: CARD_ID, ...columns("card_path", OLD), ...sized("card_back_path", null) },
      prefix: "card_path",
      // A front takes its extras with it. See "layers and introduction leave with the front".
      files: [...OLD, ...frontFiles(OLD[0]), launchFilm(OLD[0])],
    },
    {
      fn: "deleteEventCardBack",
      table: "events",
      data: { eventId: EVENT_ID },
      row: columns("card_back_path", OLD_BACK),
      prefix: "card_back_path",
      files: OLD_BACK,
    },
  ] as const;

  it.each(cases)("$fn propagates a database error and leaves storage alone", async (c) => {
    withDb({
      [`${c.table}.select`]: { data: c.row },
      [`${c.table}.update`]: { data: null, error: { message: "db unavailable" } },
      ...OK_STORAGE,
    });
    await expect(call(c.fn, c.data)).rejects.toThrow("db unavailable");
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
  });

  it.each(cases)("$fn removes storage files only after the row is cleared", async (c) => {
    withDb({
      [`${c.table}.select`]: { data: c.row },
      [`${c.table}.update`]: { data: null, error: null },
      ...OK_STORAGE,
    });
    await call(c.fn, c.data);
    const [update] = mock.callsFor(c.table, "update");
    expect(update.payload).toEqual(sized(c.prefix, null));
    expect(mock.storageBucket.remove).toHaveBeenCalledWith(c.files);
  });

  it("refuses to delete a participant from another event and removes nothing", async () => {
    // Same gap storeCard documents: requireAdmin vouches for the event id, not
    // the roster row beside it, and the storage remove is permanent.
    withDb({ "event_participants.select": { data: null }, ...OK_STORAGE });
    await expect(call("deleteParticipantCard", cases[0].data)).rejects.toThrow(
      "not part of this event",
    );
    expect(mock.callsFor("event_participants", "update")).toHaveLength(0);
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
  });

  it("scopes both the lookup and the update in deleteParticipantCard to the event", async () => {
    withDb({
      "event_participants.select": { data: cardRow(CARD_ID, null) },
      "event_participants.update": { data: null, error: null },
      ...OK_STORAGE,
    });
    await call("deleteParticipantCard", cases[0].data);
    lookupAndWriteScoped();
  });
});

describe("art aimed at a roster row of another event", () => {
  // The token covers the event beside the row id, and these ids are public (B-36): art from another
  // event would delete its files, and photos would point into this caller's prefix.
  const card = {
    eventId: EVENT_ID,
    eventParticipantId: CARD_ID,
    side: "front",
    dataUrls: threeSizes(PNG),
  };
  const photo = { eventId: EVENT_ID, eventParticipantId: CARD_ID, dataUrls: threeSizes(PNG) };
  // The source matches IN_EVENT's card_path, which is the row the scoped tests
  // below write to; the foreign-row ones are refused before it is compared.
  const variant = (kind: string, id = CARD_ID, source = "cards/old-front") => ({
    eventId: EVENT_ID,
    updates: [{ id, kind, source, dataUrls: threeSizes(PNG) }],
  });
  const writes = [
    ["a card", "uploadParticipantCard", card, "not part of this event"],
    ["a photo", "uploadParticipantPhoto", photo, "not part of this event"],
    ["a backfill", "writeImageVariants", variant("card_front"), "changed while the backfill ran"],
  ] as const;

  beforeEach(() => withDb(OK_STORAGE));

  it.each([
    ["a card", "uploadParticipantCard", card],
    ["a photo", "uploadParticipantPhoto", photo],
    ["a photo backfill", "writeImageVariants", variant("photo")],
    ["a card_front backfill", "writeImageVariants", variant("card_front")],
    ["a card_back backfill", "writeImageVariants", variant("card_back")],
  ] as const)(
    "refuses %s for a foreign roster row before uploading anything",
    async (_l, fn, data) => {
      withDb({ "event_participants.select": { data: null }, ...OK_STORAGE });
      await expect(call(fn, data)).rejects.toThrow("not part of this event");
      expect(mock.storageBucket.upload).not.toHaveBeenCalled();
      expect(mock.storageBucket.remove).not.toHaveBeenCalled();
      expect(mock.callsFor("event_participants", "update")).toHaveLength(0);
    },
  );

  // A backfill that misses takes back its own upload instead; see "takes back
  // only its own upload" below.
  it.each(writes.slice(0, 2))(
    "refuses %s when the scoped update matches no row, deleting nothing",
    async (_l, fn, data, error) => {
      // The filter alone would affect nothing and still return ok, and the
      // cleanup would then take the previous art with nothing pointing at the new.
      withDb({ "event_participants.update": { data: [] }, ...OK_STORAGE });
      await expect(call(fn, data)).rejects.toThrow(error);
      expect(mock.storageBucket.remove).not.toHaveBeenCalled();
    },
  );

  it.each(writes)(
    "scopes both the lookup and the write of %s to the event",
    async (_l, fn, data) => {
      await call(fn, data);
      lookupAndWriteScoped();
    },
  );

  it("refuses a universal back aimed at another event, and writes its own by id", async () => {
    // `u.id` is an events id for this kind, so an unscoped write repointed a
    // whole other combine's card back.
    const back = (id: string) => ({
      eventId: EVENT_ID,
      updates: [
        { id, kind: "universal_back", source: "cards/universal", dataUrls: threeSizes(PNG) },
      ],
    });
    await expect(call("writeImageVariants", back(OTHER_EVENT_ID))).rejects.toThrow(
      "not part of this event",
    );
    expect(mock.storageBucket.upload).not.toHaveBeenCalled();
    expect(mock.callsFor("events", "update")).toHaveLength(0);

    withDb({
      "events.select": { data: { card_back_path: "cards/universal" } },
      "events.update": { data: [{ id: EVENT_ID }] },
      ...OK_STORAGE,
    });
    await call("writeImageVariants", back(EVENT_ID));
    expect(mock.eqValue(mock.callsFor("events", "update")[0], "id")).toBe(EVENT_ID);
  });

  it.each([
    ["uploadParticipantPhoto", photo],
    ["writeImageVariants", variant("photo")],
  ] as const)("refuses %s to an admin holding another event's token", async (fn, data) => {
    await expect(call(fn, data, asAdmin(OTHER_EVENT_ID))).rejects.toThrow(/admin pin/i);
    expect(mock.storageBucket.upload).not.toHaveBeenCalled();
  });
});

describe("replacing art reclaims the files it replaced", () => {
  // Timestamped writes never overwrite, so the photo upload and backfill must delete what they
  // replace.
  const REPLACED = {
    photo: ["photos/old.jpg", "photos/old-thumb.jpg", "photos/old-medium.jpg"],
    card_front: ["cards/old-front.jpg", "cards/old-front-thumb.jpg", "cards/old-front-medium.jpg"],
    card_back: ["cards/old-back.jpg", "cards/old-back-thumb.jpg", "cards/old-back-medium.jpg"],
  };
  const COLUMN = { photo: "photo_path", card_front: "card_path", card_back: "card_back_path" };
  /** Every kind of art on one row, so picking the wrong columns removes the wrong files. */
  const FULL_ROW = {
    id: CARD_ID,
    ...Object.fromEntries(
      (["photo", "card_front", "card_back"] as const).flatMap((k) =>
        ["", "_thumb", "_medium"].map((s, i) => [COLUMN[k] + s, REPLACED[k][i]]),
      ),
    ),
  };
  const photo = { eventId: EVENT_ID, eventParticipantId: CARD_ID, dataUrls: threeSizes(PNG) };
  const UNIVERSAL = "cards/old-universal.jpg";
  const EVENT_BACK = {
    card_back_path: UNIVERSAL,
    card_back_path_thumb: null,
    card_back_path_medium: null,
  };

  /** A backfill entry encoded from what the row holds now, unless told otherwise. */
  const variant = (
    kind: "photo" | "card_front" | "card_back" | "universal_back",
    id = CARD_ID,
    source = kind === "universal_back" ? UNIVERSAL : REPLACED[kind][0],
  ) => ({ eventId: EVENT_ID, updates: [{ id, kind, source, dataUrls: threeSizes(PNG) }] });

  /** Everything this call itself uploaded — the only files it may take back on a lost race. */
  const uploaded = () => mock.storageBucket.upload.mock.calls.map((c) => c[0] as string).sort();
  const removed = () => (mock.storageBucket.remove.mock.calls[0]?.[0] as string[]).slice().sort();
  const touchedNothing = (table = "event_participants") => {
    expect(mock.storageBucket.upload).not.toHaveBeenCalled();
    expect(mock.callsFor(table, "update")).toHaveLength(0);
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
  };

  /** What a front takes with it, beyond its own three sizes. */
  const ALSO = {
    photo: [],
    card_front: [...frontFiles(REPLACED.card_front[0]), launchFilm(REPLACED.card_front[0])],
    card_back: [],
  };

  beforeEach(() => withDb({ "event_participants.select": { data: FULL_ROW }, ...OK_STORAGE }));

  describe("AC 12: layers and introduction leave with the front", () => {
    const face = (side: string) => ({ eventId: EVENT_ID, eventParticipantId: CARD_ID, side });
    const replace = (side: string) =>
      call("uploadParticipantCard", { ...face(side), dataUrls: threeSizes(PNG) });
    const remove = (side: string) => call("deleteParticipantCard", face(side));

    it.each([
      ["replacing", replace],
      ["deleting", remove],
    ])(
      "%s a front removes its layers and its introduction, and a back removes none",
      async (_label, act) => {
        await act("front");
        expect(mock.storageBucket.remove).toHaveBeenLastCalledWith([
          ...REPLACED.card_front,
          ...ALSO.card_front,
        ]);
        await act("back");
        expect(mock.storageBucket.remove).toHaveBeenLastCalledWith(REPLACED.card_back);
      },
    );

    it.each([
      ["replacing", replace],
      ["deleting", remove],
    ])("%s a front that was never there removes nothing", async (_label, act) => {
      withDb({ ...OK_STORAGE, "event_participants.select": { data: cardRow(CARD_ID, null) } });
      await act("front");
      expect(mock.storageBucket.remove).not.toHaveBeenCalled();
    });
  });

  it("removes the photo a re-upload replaced, and nothing when its update matched no row", async () => {
    await call("uploadParticipantPhoto", photo);
    expect(mock.storageBucket.remove).toHaveBeenCalledTimes(1);
    expect(mock.storageBucket.remove).toHaveBeenCalledWith(REPLACED.photo);

    // The row never moved, so the old files are still the ones it points at.
    withDb({
      "event_participants.select": { data: FULL_ROW },
      "event_participants.update": { data: [] },
      ...OK_STORAGE,
    });
    await expect(call("uploadParticipantPhoto", photo)).rejects.toThrow("not part of this event");
    expect(mock.storageBucket.remove).not.toHaveBeenCalled();
  });

  it.each(["photo", "card_front", "card_back"] as const)(
    "removes the %s a backfill replaced and nothing else, writing only while the row holds the source",
    async (kind) => {
      await call("writeImageVariants", variant(kind));
      expect(mock.storageBucket.remove).toHaveBeenCalledTimes(1);
      expect(mock.storageBucket.remove).toHaveBeenCalledWith([...REPLACED[kind], ...ALSO[kind]]);
      // The race below, landing between the check and the write.
      const [update] = mock.callsFor("event_participants", "update");
      expect(mock.eqValue(update, COLUMN[kind])).toBe(REPLACED[kind][0]);
    },
  );

  it.each(["photo", "card_front", "card_back"] as const)(
    "leaves %s that changed since the scan alone",
    async (kind) => {
      // The admin uploaded new art between the scan and this entry. Carrying on
      // would put the scanned original back over it and delete the new files.
      await expect(
        call("writeImageVariants", variant(kind, CARD_ID, "photos/what-the-scan-saw.jpg")),
      ).resolves.toEqual({ ok: true });
      touchedNothing();
    },
  );

  it("removes a legacy original that never had variants", async () => {
    // The case the backfill exists for: an original with no thumb or medium,
    // which the backfill replaces with three fresh files.
    withDb({
      "event_participants.select": {
        data: {
          id: CARD_ID,
          photo_path: "photos/legacy.jpg",
          photo_path_thumb: null,
          photo_path_medium: null,
        },
      },
      ...OK_STORAGE,
    });
    await call("writeImageVariants", variant("photo", CARD_ID, "photos/legacy.jpg"));
    expect(mock.storageBucket.remove).toHaveBeenCalledWith(["photos/legacy.jpg"]);
  });

  it("takes back only its own upload when the art changes under the write", async () => {
    // Nothing moved, so the row still points at whatever it held — those files
    // stay. The three just uploaded are the ones nothing points at.
    withDb({
      "event_participants.select": { data: FULL_ROW },
      "event_participants.update": { data: [] },
      ...OK_STORAGE,
    });
    await expect(call("writeImageVariants", variant("photo"))).rejects.toThrow(
      "changed while the backfill ran",
    );
    expect(mock.storageBucket.remove).toHaveBeenCalledTimes(1);
    expect(uploaded()).toHaveLength(3);
    expect(removed()).toEqual(uploaded());
  });

  describe("the universal back", () => {
    const backfill = (source?: string) =>
      call("writeImageVariants", variant("universal_back", EVENT_ID, source));

    it("removes the back a backfill replaced", async () => {
      withDb({
        "events.select": { data: EVENT_BACK },
        "events.update": { data: [{ id: EVENT_ID }] },
        ...OK_STORAGE,
      });
      await backfill();
      expect(mock.storageBucket.remove).toHaveBeenCalledWith([UNIVERSAL]);
      expect(mock.eqValue(mock.callsFor("events", "update")[0], "card_back_path")).toBe(UNIVERSAL);
    });

    it("leaves a back that changed since the scan alone", async () => {
      withDb({ "events.select": { data: EVENT_BACK }, ...OK_STORAGE });
      await backfill("cards/what-the-scan-saw.jpg");
      touchedNothing("events");
    });

    it("refuses when the event row did not move, and keeps its card back", async () => {
      // The filter alone would affect nothing and still return ok, and the remove
      // would then take the only card back the event has.
      withDb({
        "events.select": { data: EVENT_BACK },
        "events.update": { data: [] },
        ...OK_STORAGE,
      });
      await expect(backfill()).rejects.toThrow("changed while the backfill ran");
      expect(removed()).toEqual(uploaded());
      expect(removed()).not.toContain(UNIVERSAL);
    });

    it("refuses an event row that is not there before uploading anything", async () => {
      withDb({ "events.select": { data: null }, ...OK_STORAGE });
      await expect(backfill()).rejects.toThrow("Event not found");
      expect(mock.storageBucket.upload).not.toHaveBeenCalled();
    });
  });
});

describe("archive reads", () => {
  const ROW = { slug: "combine-2026", snapshot: {}, created_at: "2026-08-01T00:00:00Z" };
  const down = { error: { message: "upstream down" } };

  it("lists archive rows newest first, and nothing when none exist", async () => {
    const rows = [{ id: "a1", slug: "combine-2026", event_name: "Combine", event_year: 2026 }];
    withDb({ "event_archive_snapshots.select": { data: rows } });
    await expect(call("listArchives", undefined, {})).resolves.toEqual(rows);
    const [read] = mock.callsFor("event_archive_snapshots", "select");
    expect(read.filters.find((f) => f.method === "order")?.args).toEqual([
      "created_at",
      { ascending: false },
    ]);

    withDb({ "event_archive_snapshots.select": { data: [] } });
    await expect(call("listArchives", undefined, {})).resolves.toEqual([]);
  });

  it("returns the archived recap, or null for a slug nobody archived", async () => {
    // The route reads null as not found.
    withDb({ "event_archive_snapshots.select": { data: ROW } });
    await expect(call("getArchivedRecap", { slug: "combine-2026" }, {})).resolves.toEqual(ROW);
    withDb({ "event_archive_snapshots.select": { data: null } });
    await expect(call("getArchivedRecap", { slug: "nope" }, {})).resolves.toBeNull();
  });

  it.each([
    ["listArchives", undefined],
    ["getArchivedRecap", { slug: "combine-2026" }],
  ] as const)(
    "%s throws on a failed read instead of reporting nothing archived",
    async (fn, data) => {
      // PostgREST resolves a 5xx with { data: null, error }; coalescing that to []
      // made a read failure indistinguishable from a combine nobody has archived.
      withDb({ "event_archive_snapshots.select": down });
      await expect(call(fn, data, {})).rejects.toMatchObject({ message: "upstream down" });
    },
  );
});

describe("archiveEvent", () => {
  // What it archives is permanent and public, so a snapshot built from a failed
  // read — a combine with no runs, no roster — must never be written.
  const HEALTHY: SupabaseResponses = {
    "events.select": { data: { id: EVENT_ID, name: "Combine", year: 2026 } },
    "event_archive_snapshots.select": { data: null },
    "event_archive_snapshots.insert": {},
  };
  const failed = { error: { message: "read failed" } };
  const archive = () => call("archiveEvent", { eventId: EVENT_ID });
  const inserts = () => mock.callsFor("event_archive_snapshots", "insert");
  const snapshot = () =>
    (inserts()[0].payload as { snapshot: Record<string, Record<string, unknown>[]> }).snapshot;

  beforeEach(() => withDb(HEALTHY));

  it("archives when every read lands, snapshotting only the columns the public grants expose", async () => {
    // anon reads the snapshot, so notes withheld from the live tables must not be copied in.
    await expect(archive()).resolves.toMatchObject({ ok: true, slug: "combine-2026" });
    expect(inserts()).toHaveLength(1);
    for (const table of ["runs", "penalties"]) {
      const columns = mock.callsFor(table, "select")[0].columns ?? "";
      expect(columns, table).not.toMatch(/\b(notes|client_key|created_by)\b/);
    }
  });

  it.each([
    "event_participants",
    "stations",
    "runs",
    "splits",
    "penalties",
    "draft_selections",
    // A failed event read is reported as that, not as a missing event.
    "events",
    // Read as "the slug is free", a failed lookup skipped the dedupe.
    "event_archive_snapshots",
  ])("inserts nothing when the %s read fails", async (table) => {
    withDb({ ...HEALTHY, [`${table}.select`]: failed });
    await expect(archive()).rejects.toMatchObject({ message: "read failed" });
    expect(inserts()).toEqual([]);
  });

  it.each(["splits", "penalties"])("filters %s to this event through their run", async (table) => {
    await archive();
    const [read] = mock.callsFor(table, "select");
    expect(read.columns).toContain("run:runs!inner(event_id)");
    expect(read.filters.find((f) => f.method === "eq")?.args).toEqual(["run.event_id", EVENT_ID]);
  });

  it("keeps the snapshot's rows as they were, without the join column", async () => {
    withDb({
      ...HEALTHY,
      "splits.select": { data: [{ id: "s1", run_id: "r1", run: { event_id: EVENT_ID } }] },
      "penalties.select": { data: [{ id: "p1", run_id: "r1", run: { event_id: EVENT_ID } }] },
    });
    await archive();
    expect(snapshot().splits).toEqual([{ id: "s1", run_id: "r1" }]);
    expect(snapshot().penalties).toEqual([{ id: "p1", run_id: "r1" }]);
  });

  it("archives every split of a combine bigger than one PostgREST page", async () => {
    const rows = Array.from({ length: 1_200 }, (_, i) => ({ id: `s${i}`, run_id: "r1", run: {} }));
    withDb({ ...HEALTHY, "splits.select": { data: rows } });
    await archive();
    expect(snapshot().splits).toHaveLength(1_200);
  });
});
