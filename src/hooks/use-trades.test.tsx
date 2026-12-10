// What a landed trade refreshes: both getTradeSpares caches, the Trading Post's and the shop's
// (once missing, so traded cards lingered on the counters).
import { dustSparesKey, tradeSparesKey } from "@/lib/query-keys";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { createQueryWrapper } from "@/test/query";

const fns = vi.hoisted(() => ({ feed: vi.fn() }));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@/lib/trades.functions", () => ({
  getMyTradeOffers: vi.fn(),
  getTradeFeed: fns.feed,
  getTradeSpares: vi.fn(),
}));

const realtime = vi.hoisted(() => ({ handler: null as null | (() => void) }));
vi.mock("@/integrations/supabase/client", () => {
  const channel = {
    on: (_type: string, _filter: unknown, cb: () => void) => {
      realtime.handler = cb;
      return channel;
    },
    subscribe: () => channel,
  };
  return { supabase: { channel: () => channel, removeChannel: vi.fn() } };
});

import { useTradeFeed } from "./use-trades";

const ME = "me-1";
const EVENT = "ev-1";

beforeEach(() => {
  realtime.handler = null;
  fns.feed.mockReset().mockResolvedValue([]);
});

describe("useTradeFeed", () => {
  it("refreshes both spares lists when a trade lands", () => {
    const { wrapper, client } = createQueryWrapper();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    renderHook(() => useTradeFeed(EVENT, ME), { wrapper });

    const onTrade = realtime.handler;
    if (!onTrade) throw new Error("useTradeFeed never subscribed to trades");
    act(() => onTrade());

    const keys = invalidate.mock.calls.map(([f]) => JSON.stringify(f?.queryKey));
    expect(keys).toContain(JSON.stringify(tradeSparesKey(ME)));
    expect(keys).toContain(JSON.stringify(dustSparesKey(ME)));
  });
});
