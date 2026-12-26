// What signing a long list of layers must not lose, and what the admin's counts are made of. The
// roster's own use of it is in media.functions.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { bucketWith, extraFiles, introFile, layerFiles, layersOf } from "@/test/layer-bucket";

let mock = createSupabaseMock();
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const withStorage = (responses: SupabaseResponses) => {
  mock = createSupabaseMock(responses);
};
/** Its own copy of the module, so the process-wide cache starts empty. */
function fresh() {
  vi.resetModules();
  return import("./media-sign.server");
}

beforeEach(() => withStorage({}));

describe("signCardLayers", () => {
  // Twice as many urls as cards, so this is over the cache's 2000 and evicts as it goes.
  const paths = Array.from({ length: 1100 }, (_, i) => `secrets/${i}/art-1.webp`);

  it("keeps every card's depth when the list pushes its own urls out of the cache", async () => {
    withStorage(bucketWith(...paths.flatMap(layerFiles)));
    const { signCardLayers } = await fresh();
    const signed = await signCardLayers(paths);
    expect(signed.size).toBe(paths.length);
    expect(mock.storageBucket.createSignedUrls).toHaveBeenCalledTimes(1);
  });

  it("keeps a url that was cached when the call began and evicted before it ended", async () => {
    withStorage(bucketWith(...paths.flatMap(layerFiles)));
    const { signCardLayers } = await fresh();
    const [first = "", ...others] = paths;
    await signCardLayers([first]);
    expect((await signCardLayers([first, ...others])).has(first)).toBe(true);
  });
});

describe("startFrontExtras", () => {
  it("has the film as well, and nothing for a card with no art, from one call", async () => {
    withStorage(bucketWith(...extraFiles("a/art-1.webp"), introFile("b/art-1.webp")));
    const { startFrontExtras } = await fresh();
    const extrasOf = startFrontExtras(["a/art-1.webp", "b/art-1.webp", null]);
    expect(await extrasOf("a/art-1.webp")).toEqual({
      layers: layersOf("a/art-1.webp"),
      intro: "https://signed/a/art-1.webp.intro.webp",
    });
    expect(await extrasOf("b/art-1.webp")).toEqual({
      intro: "https://signed/b/art-1.webp.intro.webp",
    });
    expect(await extrasOf(null)).toBeUndefined();
    expect(mock.storageBucket.createSignedUrls).toHaveBeenCalledTimes(1);
  });
});

describe("startCardLayers", () => {
  it("never even asks for a film", async () => {
    withStorage(bucketWith(...extraFiles("a/art-1.webp")));
    const { startCardLayers } = await fresh();
    expect(await startCardLayers(["a/art-1.webp"])("a/art-1.webp")).toEqual(
      layersOf("a/art-1.webp"),
    );
    expect(mock.storageBucket.createSignedUrls.mock.calls[0][0]).toEqual(
      layerFiles("a/art-1.webp"),
    );
  });
});

describe("cardsWithExtras", () => {
  const [deep, half, flat] = ["a/art-1.webp", "b/art-1.webp", "c/art-1.webp"];

  it("counts depth only with both files, and a film by itself, from one call", async () => {
    withStorage(bucketWith(...layerFiles(deep), layerFiles(half)[0], introFile(half)));
    const { cardsWithExtras } = await fresh();
    expect(await cardsWithExtras([deep, half, flat])).toEqual(
      new Map([
        [deep, { depth: true, intro: false }],
        [half, { depth: false, intro: true }],
        [flat, { depth: false, intro: false }],
      ]),
    );
    expect(mock.storageBucket.createSignedUrls).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["answers with an error", () => ({ error: { message: "storage down" } })],
    [
      "throws",
      () => {
        throw new Error("network");
      },
    ],
  ])("says null rather than none when storage %s", async (_label, answer) => {
    withStorage({ "storage.createSignedUrls": answer });
    const { cardsWithExtras } = await fresh();
    expect(await cardsWithExtras([deep])).toBeNull();
  });
});
