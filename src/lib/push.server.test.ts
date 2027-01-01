import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { callServerFn, memberHeaders } from "@/test/server-fn";
import { createSupabaseMock } from "@/test/supabase-mock";
import { signMemberToken } from "./session.server";
import { pullDevice } from "./push.functions";
import { drain, handlePush, manageDevice, progressier, pullOrigin } from "./push.server";

const db = createSupabaseMock();
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return db.client;
  },
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const rand = () => randomBytes(32).toString("hex");
const config = {
  PULL_PUSH_ENABLED: "true",
  PULL_EXCLUSIVE_ID_PROJECT: "exUpvbkPunrEKfGQew3K",
  PULL_PROGRESSIER_ENDPOINT: "https://progressier.com/never-sent",
  PULL_PROGRESSIER_TOKEN: rand(),
  PULL_BINDING_VERIFIER: "https://isolated.invalid/check",
  PULL_BINDING_SECRET: rand(),
  PULL_CRON_SECRET: rand(),
};
const job = { alias: `pull_${rand()}`, subscription: rand(), lease: crypto.randomUUID() };
const member = { participantId: crypto.randomUUID(), expiresAt: Date.now() + 100000 };
const input = { action: "status" as const, installation: rand(), subscription: job.subscription };

describe("personal push authorization", () => {
  it("requires a signed member, rejects injected subject and hides setup away from the verified origin", async () => {
    await expect(callServerFn(pullDevice, { data: input })).rejects.toThrow(/claim/i);
    const headers = memberHeaders(signMemberToken(member.participantId).token);
    await expect(
      callServerFn(pullDevice, {
        headers,
        data: { ...input, participantId: member.participantId },
      }),
    ).rejects.toThrow();
    expect(await callServerFn(pullDevice, { headers, data: input })).toEqual({
      status: "unavailable",
    });
    expect(db.client.rpc).not.toHaveBeenCalled();
  });
  it("keeps a fresh alias pending until proof and database reconfirmation", async () => {
    const provider = { verify: vi.fn().mockResolvedValue("unverified"), send: vi.fn() };
    db.client.rpc.mockResolvedValueOnce({
      data: { status: "pending", alias: job.alias },
      error: null,
    });
    expect(await manageDevice(member, { ...input, action: "confirm" }, provider)).toEqual({
      status: "error",
    });
    expect(db.client.rpc).toHaveBeenCalledTimes(1);
    expect(db.client.rpc).toHaveBeenCalledWith(
      "pull_device",
      expect.objectContaining({
        p_installation: expect.not.stringMatching(input.installation),
        p_participant: member.participantId,
      }),
    );
    db.client.rpc
      .mockResolvedValueOnce({ data: { status: "pending", alias: job.alias }, error: null })
      .mockResolvedValueOnce({ data: { status: "off" }, error: null });
    provider.verify.mockResolvedValue("active");
    expect(await manageDevice(member, { ...input, action: "confirm" }, provider)).toEqual({
      status: "unbound",
    });
    expect(provider.send).not.toHaveBeenCalled();
  });
  it("requires independent scheduler authentication and a configured provider", async () => {
    const url = `${pullOrigin}/api/jobs/pull-dispatch`;
    vi.stubEnv("PULL_CRON_SECRET", config.PULL_CRON_SECRET);
    vi.stubEnv("PULL_PUSH_ENABLED", "false");
    const auth = { authorization: `Bearer ${config.PULL_CRON_SECRET}` };
    expect((await handlePush(new Request(url, { headers: auth }))).status).toBe(404);
    expect((await handlePush(new Request(url, { method: "POST" }))).status).toBe(404);
    const response = await handlePush(new Request(url, { method: "POST", headers: auth }));
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(db.client.rpc).not.toHaveBeenCalled();
  });
});

describe("Progressier adapter with injected transport only", () => {
  it("fails closed on missing switches, wrong projects, unsafe endpoints and broad recipients", async () => {
    const transport = vi.fn();
    for (const key of Object.keys(config))
      expect(progressier({ ...config, [key]: "" }, transport)).toBeNull();
    for (const url of [
      "http://progressier.com/send",
      "https://progressier.com.invalid/send",
      "https://progressier.com/send?all",
    ]) {
      expect(progressier({ ...config, PULL_PROGRESSIER_ENDPOINT: url }, transport)).toBeNull();
    }
    for (const id of [
      "",
      " ",
      "all",
      "*",
      member.participantId,
      "someone@example.invalid",
      `${job.alias},all`,
    ]) {
      expect(await progressier(config, transport)?.send(id)).toBe("failed");
    }
    expect(transport).not.toHaveBeenCalled();
  });
  it("keeps scheduler, verifier, provider and app credentials separate after trimming", () => {
    const transport = vi.fn();
    for (const reused of [
      { PULL_CRON_SECRET: config.PULL_BINDING_SECRET },
      { PULL_CRON_SECRET: ` ${config.PULL_PROGRESSIER_TOKEN} ` },
      { PULL_BINDING_SECRET: config.PULL_PROGRESSIER_TOKEN },
      { SESSION_SECRET: config.PULL_CRON_SECRET },
      { SUPABASE_SERVICE_ROLE_KEY: config.PULL_PROGRESSIER_TOKEN },
    ])
      expect(progressier({ ...config, ...reused }, transport)).toBeNull();
    expect(transport).not.toHaveBeenCalled();
  });
  it("requires the current nonce and exactly one matching active device", async () => {
    const transport = vi.fn().mockResolvedValueOnce(Response.json({ active: true, matches: 1 }));
    const adapter = progressier(config, transport);
    expect(await adapter?.verify(job)).toBe("unverified");
    for (const matches of [0, 2, 1]) {
      transport.mockImplementationOnce((_, init: RequestInit) =>
        Promise.resolve(
          Response.json({
            ...JSON.parse(String(init.body)),
            matches,
            active: true,
          }),
        ),
      );
      expect(await adapter?.verify(job)).toBe(matches === 1 ? "active" : "revoked");
    }
  });
  it("uses one alias, generic copy and the fixed same-origin destination", async () => {
    const transport = vi.fn().mockResolvedValue(new Response());
    expect(await progressier(config, transport)?.send(job.alias)).toBe("accepted");
    const [url, init] = transport.mock.calls[0];
    expect(String(url)).toBe(config.PULL_PROGRESSIER_ENDPOINT);
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: { Authorization: `Bearer ${config.PULL_PROGRESSIER_TOKEN}` },
    });
    expect(JSON.parse(init.body)).toEqual({
      recipients: { id: job.alias },
      title: "Someone pulled you.",
      body: "See your latest activity in You.",
      url: `${pullOrigin}/you?view=pulls`,
    });
  });
  it.each([
    [429, "limited"],
    [400, "failed"],
    [503, "unknown"],
    [408, "unknown"],
    [0, "unknown"],
  ] as const)("handles response %i without blind retry", async (code, outcome) => {
    const transport = vi.fn();
    if (code) transport.mockResolvedValue(new Response(null, { status: code }));
    else transport.mockRejectedValue(new Error("timeout"));
    expect(await progressier(config, transport)?.send(job.alias)).toEqual(outcome);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe("worker boundaries", () => {
  it.each(["revoked", "unverified", "seen", "alias mismatch", "active"])(
    "rechecks permission and identity before sending — %s",
    async (state) => {
      const provider = {
        verify: vi
          .fn()
          .mockResolvedValue(["revoked", "unverified"].includes(state) ? state : "active"),
        send: vi.fn().mockResolvedValue("accepted"),
      };
      const queue = vi.fn().mockResolvedValue({}).mockResolvedValueOnce(job);
      if (!["revoked", "unverified"].includes(state)) {
        queue.mockResolvedValueOnce(
          state === "seen" ? {} : { alias: state === "alias mismatch" ? "other" : job.alias },
        );
      }
      await drain(provider, queue, () => 100);
      expect(provider.send).toHaveBeenCalledTimes(state === "active" ? 1 : 0);
      if (state === "active") {
        expect(queue).toHaveBeenNthCalledWith(2, "prepare", job.lease);
        expect(queue.mock.invocationCallOrder[1]).toBeLessThan(
          provider.send.mock.invocationCallOrder[0],
        );
        expect(provider.send).toHaveBeenCalledWith(job.alias);
        expect(queue).toHaveBeenCalledWith("finish", job.lease, "accepted");
      }
      if (state === "revoked" || state === "unverified") {
        expect(queue).toHaveBeenNthCalledWith(2, "finish", job.lease, state);
        expect(queue).not.toHaveBeenCalledWith("prepare", job.lease);
      }
    },
  );
});
