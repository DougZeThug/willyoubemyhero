// Who is signed in, and what is said where that could not be read at all.
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthUser } from "./use-account";

const auth = vi.hoisted(() => ({ getSession: vi.fn(), onAuthStateChange: vi.fn() }));
vi.mock("@/lib/browser-supabase", () => ({ browserSupabase: () => ({ auth }) }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));

const read = async () => {
  const hook = renderHook(() => useAuthUser());
  await act(async () => {});
  return hook.result;
};

describe("useAuthUser", () => {
  beforeEach(() => {
    auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
  });

  it("says nobody once the session has been read and is empty", async () => {
    auth.getSession.mockResolvedValue({ data: { session: null } });
    expect((await read()).current).toEqual({ user: null, loading: false, unread: false });
  });

  it("never calls a session it could not read an empty one", async () => {
    // The console of another account on this handset stays shut for as long as it is loading.
    auth.getSession.mockRejectedValue(new Error("storage"));
    const result = await read();
    expect(result.current).toEqual({ user: null, loading: true, unread: true });
    // And an answer that comes after all is an answer.
    const heard = auth.onAuthStateChange.mock.calls.at(-1)![0];
    act(() => heard("SIGNED_IN", { user: { id: "auth-1" } }));
    expect(result.current).toEqual({ user: { id: "auth-1" }, loading: false, unread: false });
  });
});
