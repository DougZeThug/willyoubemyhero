import { it, expect, vi } from "vitest";
import { callServerFn, adminHeaders } from "@/test/server-fn";
import { createSupabaseMock } from "@/test/supabase-mock";
import { signAdminToken, signAccountAdminToken } from "./session.server";
import { getAdminMenuAccess } from "./admin-menu.functions";

const event = "00000000-0000-4000-8000-0000000000ab";
const user = "00000000-0000-4000-8000-0000000000bb";
let listed = true;
const db = createSupabaseMock({
  "events.select": { data: { id: event } },
  "admin_accounts.select": () => ({ data: listed ? { user_id: user } : null }),
});
const auth = { getUser: vi.fn().mockResolvedValue({ data: { user: { id: user } } }) };
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return { ...db.client, auth };
  },
}));
const access = (headers: Record<string, string>) => callServerFn(getAdminMenuAccess, { headers });
it("checks the signed-in admin before visiting the console and rejects a removed account", async () => {
  const headers = { authorization: "Bearer valid" };
  expect(await access(headers)).toBe(true);
  listed = false;
  expect(await access(headers)).toBe(false);
  listed = true;
});
it("recognizes the current event PIN but rejects signed-out account tokens and stale events", async () => {
  expect(await access({})).toBe(false);
  expect(await access(adminHeaders(signAdminToken(event).token))).toBe(true);
  expect(await access(adminHeaders(signAdminToken(user).token))).toBe(false);
  expect(await access(adminHeaders(signAccountAdminToken(user, event).token))).toBe(false);
});
