// What signing a long list of layers must not lose, and what the admin's count is made of. The
// roster's own use of it is in media.functions.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { bucketWith, layerFiles } from "@/test/layer-bucket";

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
async function fresh() {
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

describe("cardsWithLayers", () => {
  const [deep, half, flat] = ["a/art-1.webp", "b/art-1.webp", "c/art-1.webp"];

  it("counts only a card with both files, from one call", async () => {
    withStorage(bucketWith(...layerFiles(deep), layerFiles(half)[0]));
    const { cardsWithLayers } = await fresh();
    expect(await cardsWithLayers([deep, half, flat])).toEqual(new Set([deep]));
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
    const { cardsWithLayers } = await fresh();
    expect(await cardsWithLayers([deep])).toBeNull();
  });
});
