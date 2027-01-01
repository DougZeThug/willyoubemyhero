// An account-issued admin token must stop working the moment that account is
// taken off the admin list, not when the token expires.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, guestHeaders, memberHeaders } from "@/test/server-fn";
import {
  signAccountAdminToken,
  signAdminToken,
  signGuestToken,
  signMemberToken,
  verifyAdminToken,
} from "./session.server";

let mock = createSupabaseMock();
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";
const USER_ID = "00000000-0000-4000-8000-0000000000cc";

beforeEach(() => vi.stubEnv("SESSION_SECRET", "test-session-secret"));

async function guarded(token: string) {
  const { createServerFn } = await import("@tanstack/react-start");
  const { requireAdmin } = await import("./require-auth.server");
  const fn = createServerFn({ method: "POST" }).handler(async () => {
    await requireAdmin(EVENT_ID);
    return "ok";
  });
  return callServerFn(fn, { headers: adminHeaders(token) });
}

describe("account-issued admin tokens", () => {
  it("carry the account inside the signed payload", () => {
    const { token } = signAccountAdminToken(USER_ID, EVENT_ID);
    expect(verifyAdminToken(token)).toMatchObject({ eventId: EVENT_ID, userId: USER_ID });
    const tampered = token.replace(USER_ID, "00000000-0000-4000-8000-0000000000dd");
    expect(verifyAdminToken(tampered)).toBeNull();
  });

  it("work while the account is on the admin list", async () => {
    mock = createSupabaseMock({ "admin_accounts.select": { data: { user_id: USER_ID } } });
    expect(await guarded(signAccountAdminToken(USER_ID, EVENT_ID).token)).toBe("ok");
  });

  it("are refused once the account is removed", async () => {
    mock = createSupabaseMock({ "admin_accounts.select": { data: null } });
    await expect(guarded(signAccountAdminToken(USER_ID, EVENT_ID).token)).rejects.toThrow(
      "Admin PIN required",
    );
  });

  it("leave PIN tokens alone — no admin list lookup", async () => {
    mock = createSupabaseMock({});
    expect(await guarded(signAdminToken(EVENT_ID).token)).toBe("ok");
    expect(mock.callsFor("admin_accounts", "select")).toHaveLength(0);
  });
});

describe("player-pass revocation", () => {
  const PLAYER = "00000000-0000-4000-8000-0000000000aa";
  const GUEST = "00000000-0000-4000-8000-0000000000bb";
  const NOW = Date.now();
  const ROTATED = new Date(NOW - 1000).toISOString();
  const signAt = (when: number) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(when);
    try {
      return signMemberToken(PLAYER).token;
    } finally {
      clock.mockRestore();
    }
  };
  const old = signAt(NOW - 2000);
  const fresh = signAt(NOW);

  async function check(guard: string, token: string, handoff = false) {
    const { createServerFn } = await import("@tanstack/react-start");
    const guards = await import("./require-auth.server");
    const fn = createServerFn({ method: "GET" }).handler(async () => {
      switch (guard) {
        case "requireMember":
          return guards.requireMember();
        case "requireMemberSession":
          return guards.requireMemberSession();
        case "optionalMember":
          return guards.optionalMember();
        case "optionalActor":
          return guards.optionalActor();
        case "knownActor":
          return guards.knownActor();
        case "requireActor":
          return guards.requireActor();
        default:
          return guards.deviceIdentity();
      }
    });
    const { TOKEN_HEADERS } = await import("./token-format");
    return callServerFn(fn, {
      headers: {
        ...(handoff ? { [TOKEN_HEADERS.accountHandoff]: token } : memberHeaders(token)),
        ...guestHeaders(signGuestToken(GUEST).token),
      },
    });
  }

  it.each([
    "requireMember",
    "requireMemberSession",
    "optionalMember",
    "optionalActor",
    "knownActor",
    "requireActor",
    "deviceIdentity",
  ])("rejects a replaced pass through %s even with a guest pass alongside it", async (guard) => {
    mock = createSupabaseMock({ "member_codes.select": { data: { created_at: ROTATED } } });
    await expect(check(guard, old)).rejects.toThrow("player code was replaced");
    expect(mock.callsFor("member_codes", "select")[0].filters).toContainEqual({
      method: "eq",
      args: ["participant_id", PLAYER],
    });
  });
  it("refuses a replaced account handoff too", async () => {
    mock = createSupabaseMock({ "member_codes.select": { data: { created_at: ROTATED } } });
    await expect(check("deviceIdentity", old, true)).rejects.toThrow("player code was replaced");
  });
  it("allows a freshly claimed pass", async () => {
    mock = createSupabaseMock({ "member_codes.select": { data: { created_at: ROTATED } } });
    expect(await check("requireMember", fresh)).toBe(PLAYER);
  });
  it("leaves an account-only collector with no paper code working", async () => {
    mock = createSupabaseMock({ "member_codes.select": { data: null } });
    expect(await check("requireMember", old)).toBe(PLAYER);
  });
  it("fails closed if code state cannot be read", async () => {
    mock = createSupabaseMock({ "member_codes.select": { error: { message: "offline" } } });
    await expect(check("requireMember", fresh)).rejects.toThrow("Could not confirm player access");
  });
});
