import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useEnsureGuestSession } from "./use-guest-session";
import { clearGuestToken, getGuestToken, setGuestToken, useGuestSession } from "@/lib/guest-token";

/** The shape a phone will keep: anything else, or anything out of date, is no session. */
const TOKEN = `g.guest-1.${Date.now() + 60_000}.sig`;
const start = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useServerFn: () => start,
}));

describe("useGuestSession", () => {
  beforeEach(() => localStorage.clear());

  it("knows the guest on the first render, so no screen counts them as nobody for a frame", () => {
    setGuestToken(TOKEN);
    const seen: (string | undefined)[] = [];
    renderHook(() => seen.push(useGuestSession()?.token));
    expect(seen[0]).toBe(TOKEN);
  });

  it("follows a guest who starts or leaves, here or in another tab", () => {
    const { result } = renderHook(() => useGuestSession());
    expect(result.current).toBeNull();
    act(() => setGuestToken(TOKEN));
    expect(result.current?.token).toBe(TOKEN);
    act(() => clearGuestToken());
    expect(result.current).toBeNull();
  });

  it("is the same object until the token changes, or React would never stop rendering", () => {
    setGuestToken(TOKEN);
    const { result, rerender } = renderHook(() => useGuestSession());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});

describe("useEnsureGuestSession", () => {
  beforeEach(() => {
    localStorage.clear();
    start.mockReset();
  });

  it("says when it could not start one, and starts one when asked again", async () => {
    start.mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useEnsureGuestSession(true));
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(getGuestToken()).toBeNull();

    start.mockResolvedValueOnce({ token: TOKEN });
    act(() => result.current.retry());
    expect(result.current.failed).toBe(false);
    await waitFor(() => expect(getGuestToken()).toBe(TOKEN));
    expect(result.current.failed).toBe(false);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("asks for nobody while it is not wanted", () => {
    renderHook(() => useEnsureGuestSession(false));
    expect(start).not.toHaveBeenCalled();
  });
});
