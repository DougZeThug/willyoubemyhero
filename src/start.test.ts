import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMemberToken, setMemberToken } from "@/lib/member-token";
import { TOKEN_HEADERS } from "@/lib/token-format";

afterEach(() => {
  vi.resetModules();
  vi.doUnmock("@/integrations/supabase/client");
  vi.restoreAllMocks();
});

describe("global Supabase auth middleware", () => {
  async function invokeMiddleware(next = vi.fn().mockResolvedValue({})) {
    const { startInstance } = await import("./start");
    const { functionMiddleware } = await startInstance.getOptions();
    const client = functionMiddleware?.[0]?.options.client;
    if (!client) throw new Error("Global auth middleware is missing its client handler");
    await client({ next } as unknown as Parameters<typeof client>[0]);
    return next;
  }

  it("continues without an auth header when storage blocks client construction", async () => {
    vi.doMock("@/integrations/supabase/client", () => ({
      supabase: new Proxy(
        {},
        {
          get() {
            throw new DOMException("Storage blocked", "SecurityError");
          },
        },
      ),
    }));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const next = await invokeMiddleware();
    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith({ headers: {} });
  });

  it.each(["switch", "sign out"])(
    "stops before dispatch on a member %s during session lookup",
    async (action) => {
      const expiry = Date.now() + 60000;
      setMemberToken(`m.alice.${expiry}.signed`, "Alice");
      const getSession = vi.fn(async () => {
        await Promise.resolve();
        if (action === "switch") setMemberToken(`m.bob.${expiry}.signed`, "Bob");
        else clearMemberToken();
        return { data: { session: null } };
      });
      vi.doMock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession } } }));
      const next = vi.fn().mockResolvedValue({});
      await expect(invokeMiddleware(next)).rejects.toThrow("Member session changed");
      expect(getSession).toHaveBeenCalledOnce();
      expect(next).not.toHaveBeenCalled();
    },
  );

  it("forwards the original signed member header alongside account authorization", async () => {
    const member = `m.alice.${Date.now() + 60000}.signed`;
    setMemberToken(member, "Alice");
    const session = { access_token: "test-token" };
    vi.doMock("@/integrations/supabase/client", () => ({
      supabase: { auth: { getSession: vi.fn().mockResolvedValue({ data: { session } }) } },
    }));
    const next = await invokeMiddleware();
    expect(next).toHaveBeenCalledExactlyOnceWith({
      headers: { [TOKEN_HEADERS.member]: member, Authorization: "Bearer test-token" },
    });
  });

  it.each([
    ["a session exists", { access_token: "test-token" }, { Authorization: "Bearer test-token" }],
    ["there is no session", null, {}],
  ])("forwards the expected headers when %s", async (_case, session, headers) => {
    vi.doMock("@/integrations/supabase/client", () => ({
      supabase: { auth: { getSession: vi.fn().mockResolvedValue({ data: { session } }) } },
    }));

    const next = await invokeMiddleware();
    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith({ headers });
  });
});
