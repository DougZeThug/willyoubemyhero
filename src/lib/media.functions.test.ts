// Card artwork: signed URLs, uploads, and the cache that keeps a URL string
// stable so the browser's own HTTP cache can do its job.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, memberHeaders } from "@/test/server-fn";
import { signAdminToken, signMemberToken } from "./session.server";
import type { ImageUrlSet } from "./media";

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
const signed = (url: string) => ({ data: { signedUrl: url }, error: null });
const urlSet = (url: string) => ({ thumb: url, medium: url, large: url });

/**
 * The roster row an upload replaces art on, read and written scoped to the
 * event. Present by default so each test can say what it is about; the
 * foreign-row tests override them with `{ data: null }` / `{ data: [] }`.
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
      files: OLD,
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
  // requireAdmin proves the caller holds a session for the event id BESIDE the
  // row id in the payload, and event_participants ids come back to anybody from
  // getEventBundle — the gap B-36 closed in admin-write.functions.ts. For card
  // art it is sharpest: replacing art deletes what it replaced, so an id from
  // another event would destroy that event's card files. For photos and the
  // backfill, another combine's columns would point into this caller's prefix.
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
  // storeCard, the card-back upload and both deletes take the previous files off
  // once the row points at the new ones. The photo upload and the variant
  // backfill write timestamped paths — nothing is ever overwritten — and used
  // to leave every file they replaced in the bucket with nothing pointing at it.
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

  beforeEach(() => withDb({ "event_participants.select": { data: FULL_ROW }, ...OK_STORAGE }));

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
      expect(mock.storageBucket.remove).toHaveBeenCalledWith(REPLACED[kind]);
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
    // The snapshot is read back by anon. runs.notes and penalties.notes are
    // withheld from the live tables (rls.test.ts), so copying them in through the
    // service role would hand out what the grants were written to keep back.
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
