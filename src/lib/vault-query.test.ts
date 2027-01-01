import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeBundle } from "@/test/fixtures";
import { activeEventKey, eventBundleKey } from "./query-keys";
import { dehydrateVaultQueries, hydrateVaultQueries, loadVaultQueries } from "./vault-query";

const { getActiveEvent, getEventBundle } = vi.hoisted(() => ({
  getActiveEvent: vi.fn(),
  getEventBundle: vi.fn(),
}));
vi.mock("./event.functions", () => ({ getActiveEvent, getEventBundle }));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("public Vault loading", () => {
  it("seeds both shared queries before rendering and reuses fresh results", async () => {
    const bundle = makeBundle();
    if (!bundle.event) throw new Error("Fixture needs an event");
    const client = new QueryClient();
    getActiveEvent.mockResolvedValue(bundle.event);
    getEventBundle.mockResolvedValue(bundle);
    await loadVaultQueries(client);
    expect(client.getQueryData(activeEventKey())).toEqual(bundle.event);
    expect(client.getQueryData(eventBundleKey(bundle.event.id))).toEqual(bundle);
    expect(getEventBundle).toHaveBeenCalledWith({ data: { eventId: bundle.event.id } });
    await loadVaultQueries(client);
    expect(getActiveEvent).toHaveBeenCalledTimes(1);
    expect(getEventBundle).toHaveBeenCalledTimes(1);
  });

  it("does not request a roster when there is no active event", async () => {
    getActiveEvent.mockResolvedValue(null);
    const client = new QueryClient();
    await loadVaultQueries(client);
    expect(getEventBundle).not.toHaveBeenCalled();
    expect(dehydrateVaultQueries(client).activeEvent).toBeNull();
  });

  it("hydrates only successful public queries, not identities, collections or mutations", async () => {
    const bundle = makeBundle();
    if (!bundle.event) throw new Error("Fixture needs an event");
    const server = new QueryClient();
    server.setQueryData(activeEventKey(), bundle.event);
    server.setQueryData(eventBundleKey(bundle.event.id), bundle);
    server.setQueryData(["my-secrets", "member"], { private: "secret art" });
    server.setQueryData(["account"], { private: "account" });
    await server
      .getMutationCache()
      .build(server, {
        mutationKey: ["private-write"],
        mutationFn: async () => ({ private: "write" }),
      })
      .execute(undefined);
    const state = dehydrateVaultQueries(server);
    expect(state.activeEvent?.data).toEqual(bundle.event);
    expect(state.bundles.map((q) => q.eventId)).toEqual([bundle.event.id]);
    expect(JSON.stringify(state)).not.toContain("private");
    const browser = new QueryClient();
    hydrateVaultQueries(browser, state);
    expect(browser.getQueryData(eventBundleKey(bundle.event.id))).toEqual(bundle);
    expect(browser.getQueryData(["my-secrets", "member"])).toBeUndefined();
    expect(browser.getQueryData(["account"])).toBeUndefined();
  });

  it("does not replace a newer browser result with an older server snapshot", () => {
    const bundle = makeBundle();
    const server = new QueryClient();
    server.setQueryData(activeEventKey(), bundle.event, { updatedAt: 100 });
    const browser = new QueryClient();
    browser.setQueryData(activeEventKey(), null, { updatedAt: 200 });
    hydrateVaultQueries(browser, dehydrateVaultQueries(server));
    expect(browser.getQueryData(activeEventKey())).toBeNull();
    expect(browser.getQueryState(activeEventKey())?.dataUpdatedAt).toBe(200);
  });
});
