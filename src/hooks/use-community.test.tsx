import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { clearMemberToken, setMemberToken } from "@/lib/member-token";
import { setAccountSyncState } from "@/lib/account-sync-state";
import { createQueryWrapper } from "@/test/query";
import { useCommunity, useFreshThrough } from "./use-community";

const { rpc, read } = vi.hoisted(() => ({ rpc: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/community.functions", () => ({ communityRequest: rpc, getCommunitySummary: read }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("./use-account", () => ({ useAuthUser: () => ({ user: null, loading: false }) }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  rpc.mockReset();
  read.mockReset();
  act(() => {
    clearMemberToken();
    setAccountSyncState({ status: "idle", userId: null, message: null });
  });
});

const signIn = (person: string, signature = "signed") =>
  setMemberToken(`m.${person}.${Date.now() + 3600000}.${signature}`, person);
const visible = { enabled: true, scope: "audience", detail: "Private headline" };
it("shows a recoverable error and sends nothing after account linking fails", () => {
  signIn("alice");
  setAccountSyncState({ status: "error", userId: "b", message: "Unavailable" });
  const { result } = renderHook(() => useCommunity(), createQueryWrapper());
  expect(result.current).toMatchObject({ summary: null, pending: false, failed: true });
  expect(read).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

it("discards late reads on account lookup, member replacement and sign-out", async () => {
  let finish!: (result: unknown) => void;
  read
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValue(null);
  signIn("alice");
  const { wrapper, client } = createQueryWrapper();
  const { result } = renderHook(() => useCommunity(), { wrapper });
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  expect(read.mock.calls[0]?.[0].data).toEqual({ action: "summary" });
  expect(rpc).not.toHaveBeenCalled();
  act(() => setAccountSyncState({ status: "syncing", userId: "b", message: null }));
  expect(result.current.scope).toBeNull();
  act(() => signIn("bob"));
  await act(() => finish(visible));
  expect(result.current.summary).toBeNull();
  act(() => setAccountSyncState({ status: "idle", userId: null, message: null }));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(result.current.summary).toBeNull();
  expect(
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((q) => [q.queryKey, q.state.data]),
    ),
  ).not.toMatch(/alice|bob|signed|headline/u);
  act(() => clearMemberToken());
  expect(result.current.summary).toBeNull();
});

it("will not send a pending tap with a new code for the same player", async () => {
  signIn("alice");
  read.mockResolvedValue(visible);
  const { result } = renderHook(() => useCommunity(), createQueryWrapper());
  await waitFor(() => expect(result.current.summary).toEqual(visible));
  const network = vi.spyOn(globalThis, "fetch");
  rpc.mockImplementationOnce(({ fetch: send }) => {
    act(() => signIn("alice", "replacement"));
    return send("http://localhost/");
  });
  await expect(result.current.request({ action: "withdraw" })).rejects.toThrow("Session changed");
  expect(network).not.toHaveBeenCalled();
});

it("clears even a hung response at sixty seconds from request start", () => {
  vi.useFakeTimers();
  const start = Date.now();
  const { result } = renderHook(() => useFreshThrough(start));
  expect(result.current).toBe(true);
  act(() => vi.advanceTimersByTime(60000));
  expect(result.current).toBe(false);
});
