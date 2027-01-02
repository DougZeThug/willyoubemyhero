import { expect, it, vi } from "vitest";
import { adminHeaders, callServerFn } from "@/test/server-fn";
import { createSupabaseMock } from "@/test/supabase-mock";
import { signAccountAdminToken, signAdminToken } from "./session.server";
import { getWishlistManagement, updateWishlistManagement } from "./wishlist-management.functions";

const user = "00000000-0000-4000-8000-0000000000ab";
const event = "00000000-0000-4000-8000-0000000000bb";
let listed = true;
const auth = {
  getUser: vi.fn((token: string) =>
    Promise.resolve({
      error: token !== "valid",
      data: { user: token === "valid" ? { id: user } : null },
    }),
  ),
};
const db = createSupabaseMock({
  "events.select": { data: { id: event } },
  "admin_accounts.select": () => ({ data: listed ? { user_id: user } : null }),
  "rpc.manage_wishlist": { data: { ok: true } },
});
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return { ...db.client, auth };
  },
}));
const headers = {
  origin: "http://localhost",
  authorization: "Bearer valid",
  ...adminHeaders(signAccountAdminToken(user, event).token),
};
const data = { action: "stop" };
it("refuses PIN, revoked admin, wrong event, mismatched bearer and foreign origin on reads and writes", async () => {
  for (const invalid of [
    {},
    { ...headers, origin: "https://other.example" },
    { ...headers, authorization: "Bearer expired" },
    { ...headers, ...adminHeaders(signAdminToken(event).token) },
    { ...headers, ...adminHeaders(signAccountAdminToken(event, user).token) },
    { ...headers, ...adminHeaders(signAccountAdminToken(event, event).token) },
  ]) {
    await expect(callServerFn(getWishlistManagement, { headers: invalid })).resolves.toBeNull();
    await expect(
      callServerFn(updateWishlistManagement, { headers: invalid, data }),
    ).rejects.toThrow();
  }
  listed = false;
  await expect(callServerFn(updateWishlistManagement, { headers, data })).rejects.toThrow();
  listed = true;
  expect(db.client.rpc).not.toHaveBeenCalled();
});
it("cannot supply another actor, activate delivery or write through a read", async () => {
  for (const input of [
    { ...data, actor: user },
    { action: "switch", feature: "delivery", enabled: true, revision: user },
    { action: "pilot", members: [] },
  ]) {
    await expect(
      callServerFn(updateWishlistManagement, { headers, data: input }),
    ).rejects.toThrow();
  }
  await expect(callServerFn(getWishlistManagement, { headers, data })).rejects.toThrow();
  expect(db.rpcCalls("manage_wishlist").at(-1)).toEqual({
    _admin: user,
    _event: event,
    _request: { action: "read" },
  });
  expect(await callServerFn(updateWishlistManagement, { headers, data })).toEqual({ ok: true });
});
