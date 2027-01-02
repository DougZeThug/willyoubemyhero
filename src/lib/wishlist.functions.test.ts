import { it, expect, vi } from "vitest";
import { callServerFn, memberHeaders } from "@/test/server-fn";
import { createSupabaseMock } from "@/test/supabase-mock";
import { signMemberToken } from "./session.server";
import { getWishlistState, wishlistRequest } from "./wishlist.functions";

const db = createSupabaseMock({
  "rpc.wishlist_request": {
    data: {
      scope: "00000000-0000-4000-8000-000000000002",
      items: [],
      live: true,
      joined: false,
      available: true,
      art: "private",
    },
  },
});
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return db.client;
  },
}));
const viewer = "00000000-0000-4000-8000-000000000001";
const headers = memberHeaders(signMemberToken(viewer, Date.now()).token);
it("rejects missing identity, cross-site and arbitrary catalogue targets", async () => {
  for (const h of [{}, { ...headers, origin: "https://other.example" }]) {
    await expect(
      callServerFn(getWishlistState, { headers: h, data: { action: "read" } }),
    ).rejects.toThrow();
  }
  for (const data of [
    { action: "read", actor: viewer },
    { action: "surprise", scope: viewer, print: viewer },
    { action: "search", scope: viewer, text: "x".repeat(81), mode: "card" },
  ]) {
    await expect(callServerFn(wishlistRequest, { headers, data })).rejects.toThrow();
  }
  expect(db.client.rpc).not.toHaveBeenCalled();
});
it("uses a signed member and removes unexpected fields", async () => {
  await expect(
    callServerFn(getWishlistState, { headers, data: { action: "private", scope: viewer } }),
  ).rejects.toThrow();
  const result = await callServerFn(getWishlistState, { headers, data: { action: "read" } });
  expect(result).toMatchObject({ items: [], joined: false });
  expect(result).not.toHaveProperty("art");
  expect(db.rpcCalls("wishlist_request")[0]).toMatchObject({ _me: viewer });
});
