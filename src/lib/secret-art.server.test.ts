// Secret card art is downloadable only by somebody who may see the card now.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { ART_COOKIE, secretArtUrl, serveSecretArt } from "./secret-art.server";
import { signGuestToken, signMemberToken } from "./session.server";

let mock = createSupabaseMock();
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const ME = "00000000-0000-4000-8000-0000000000aa";
const THEM = "00000000-0000-4000-8000-0000000000bb";
const CARD = "00000000-0000-4000-8000-00000000ce01";
const HELD = { "secret_card_pulls.select": { data: [{ secret_card_id: CARD }] } };

function withDb(responses: SupabaseResponses = {}) {
  mock = createSupabaseMock({
    "storage.createSignedUrl": { data: { signedUrl: "https://signed/art" } },
    ...responses,
  });
}

/** The link made for ME, downloaded by whoever holds `token`. */
function download(token: string | null, headers: Record<string, string> = {}) {
  const url = secretArtUrl({ kind: "member", id: ME }, CARD, "secrets/gate/art-1.webp") ?? "";
  const request = new Request(`https://app.test${url}`, {
    headers: { ...headers, ...(token && { cookie: `other=1; ${ART_COOKIE}=${token}` }) },
  });
  return serveSecretArt(request, url.replace("/api/card-art/", ""));
}

const mine = () => signMemberToken(ME).token;

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("picture", { headers: { "content-type": "image/webp" } })),
  );
  withDb();
});

describe("downloading secret card art", () => {
  it("serves the person who holds the card", async () => {
    withDb(HELD);
    const res = await download(mine());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(await res.text()).toBe("picture");
  });

  it("refuses a copied link with no pass, or with somebody else's", async () => {
    withDb(HELD);
    expect((await download(null)).status).toBe(403);
    expect((await download(signMemberToken(THEM).token)).status).toBe(403);
    expect((await download(signGuestToken(ME).token)).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses once the card has left their hands", async () => {
    withDb({ "secret_card_pulls.select": { data: [] } });
    expect((await download(mine())).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("still asks who holds it before answering that a phone's copy is current", async () => {
    withDb(HELD);
    const etag = (await download(mine())).headers.get("etag") ?? "";
    expect((await download(mine(), { "if-none-match": etag })).status).toBe(304);
    withDb({ "secret_card_pulls.select": { data: [] } });
    expect((await download(mine(), { "if-none-match": etag })).status).toBe(403);
  });

  it("serves a card on the table in an offer still open with them", async () => {
    withDb({
      "secret_card_pulls.select": [{ data: [] }, { data: [{ secret_card_id: CARD }] }],
      "trade_offers.select": { data: [{ id: "offer-1" }] },
      "trade_offer_items.select": { data: [{ secret_pull_id: "pull-1" }] },
    });
    expect((await download(mine())).status).toBe(200);
  });

  it("refuses a link whose signature was not made here", async () => {
    withDb(HELD);
    const request = new Request("https://app.test/api/card-art/forged~signature");
    expect((await serveSecretArt(request, "forged~signature")).status).toBe(404);
  });
});
