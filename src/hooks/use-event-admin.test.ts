// Who a stored admin token belongs to. The token names no user and the server checks only the
// event, so these hooks and the stored owner are the whole account binding.
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { User } from "@supabase/supabase-js";
import { isHeldByAnotherAccount, useEventAdmin } from "./use-event-admin";
import { useAdminAutoUnlock } from "./use-admin-auto-unlock";

const EVENT_ID = "event-1";

const adminSession = vi.fn();
const authUser = vi.fn<() => { user: User | null; loading: boolean }>();
const startAdminSessionFromAccount = vi.fn();
const setAdminToken = vi.fn();

vi.mock("@/lib/admin-token", () => ({
  useAdminSession: () => adminSession(),
  setAdminToken: (...args: unknown[]) => setAdminToken(...args),
}));
vi.mock("@/hooks/use-account", () => ({ useAuthUser: () => authUser() }));
vi.mock("@/lib/admin.functions", () => ({
  startAdminSessionFromAccount: (...args: unknown[]) => startAdminSessionFromAccount(...args),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const userOf = (id: string) => ({ id }) as User;

/** A request the test settles by hand, so the account can change while it is in the air. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  /** Answers it, and lets whatever was waiting on the answer run. */
  const settle = (value: T) =>
    act(async () => {
      resolve(value);
      await promise;
    });
  return { promise, settle };
}

beforeEach(() => {
  adminSession.mockReturnValue(null);
  authUser.mockReturnValue({ user: null, loading: false });
});

afterEach(() => {
  adminSession.mockReset();
  authUser.mockReset();
  startAdminSessionFromAccount.mockReset();
  setAdminToken.mockReset();
});

describe("isHeldByAnotherAccount", () => {
  it("is true only when both an owner and a signed-in account exist and differ", () => {
    expect(isHeldByAnotherAccount({ owner: "a" }, "b")).toBe(true);
    expect(isHeldByAnotherAccount({ owner: "a" }, "a")).toBe(false);
    // A PIN unlock nobody was signed in for, and a device nobody is signed in on:
    // neither names a second account, and the token outlives a sign-out on purpose.
    expect(isHeldByAnotherAccount({ owner: null }, "b")).toBe(false);
    expect(isHeldByAnotherAccount({ owner: "a" }, null)).toBe(false);
    expect(isHeldByAnotherAccount(null, "b")).toBe(false);
  });
});

describe("useEventAdmin", () => {
  const consoleFor = (eventId: string | null, user: User | null, loading = false) => {
    adminSession.mockReturnValue({ eventId: EVENT_ID, owner: "a" });
    authUser.mockReturnValue({ user, loading });
    return renderHook(() => useEventAdmin(eventId)).result.current;
  };

  it("is the console for the event the token names, and no other", () => {
    expect(consoleFor(EVENT_ID, userOf("a"))).toBe(true);
    expect(consoleFor("other", userOf("a"))).toBe(false);
    expect(consoleFor(null, userOf("a"))).toBe(false);
    // Not for a different account on the same handset.
    expect(consoleFor(EVENT_ID, userOf("b"))).toBe(false);
  });

  it("is nobody's console until the session has been read", () => {
    // "Nobody" at first is not "held by another", or a cold load shows the last account's console.
    expect(consoleFor(EVENT_ID, null, true)).toBe(false);
  });
});

describe("useAdminAutoUnlock", () => {
  const props = (user: User | null, isAdmin = false, loading = false) => ({
    isAdmin,
    user,
    loading,
  });
  const mount = (initial: ReturnType<typeof props>) =>
    renderHook((now) => useAdminAutoUnlock(now.isAdmin, now.user, now.loading), {
      initialProps: initial,
    });

  it("plants the token, owned by the account that asked", async () => {
    startAdminSessionFromAccount.mockResolvedValue({ ok: true, token: "tok" });
    const { result } = mount(props(userOf("a")));
    await vi.waitFor(() => expect(result.current).toBe(true));
    expect(setAdminToken).toHaveBeenCalledWith("tok", "a");
  });

  it("does not plant an answer for an account that has since signed out", async () => {
    const slow = deferred<{ ok: true; token: string }>();
    // A's request is the slow one; B's own, made once B signs in, says no.
    startAdminSessionFromAccount.mockReturnValueOnce(slow.promise).mockResolvedValue({ ok: false });
    const { result, rerender } = mount(props(userOf("a")));

    // A signs out and B signs in while A's request is still in flight.
    rerender(props(null));
    rerender(props(userOf("b")));
    await slow.settle({ ok: true, token: "a-token" });

    expect(setAdminToken).not.toHaveBeenCalled();
    // B has a check of their own to finish; A's late answer must not mark it done.
    await vi.waitFor(() => expect(result.current).toBe(true));
  });

  it("does not let a stale answer settle the check for the account now signed in", async () => {
    const slowA = deferred<{ ok: false }>();
    const slowB = deferred<{ ok: false }>();
    startAdminSessionFromAccount
      .mockReturnValueOnce(slowA.promise)
      .mockReturnValueOnce(slowB.promise);
    const { result, rerender } = mount(props(userOf("a")));
    rerender(props(userOf("b")));

    await slowA.settle({ ok: false });
    // B is still being asked, so the PIN gate stays held back.
    expect(result.current).toBe(false);

    await slowB.settle({ ok: false });
    expect(result.current).toBe(true);
  });

  it("still plants when only the user object changed, as on a token refresh", async () => {
    // A fresh User per refresh re-runs the effect; dropping the one answer would hang on "Checking
    // access…".
    const slow = deferred<{ ok: true; token: string }>();
    startAdminSessionFromAccount.mockReturnValue(slow.promise);
    const { result, rerender } = mount(props(userOf("a")));
    rerender(props(userOf("a")));
    await slow.settle({ ok: true, token: "tok" });
    expect(startAdminSessionFromAccount).toHaveBeenCalledOnce();
    expect(setAdminToken).toHaveBeenCalledWith("tok", "a");
    expect(result.current).toBe(true);
  });

  it("asks again when the same account signs back in after a discarded answer", async () => {
    // A signs out with a request in the air; its answer is dropped, unheard. A signing
    // back in must not be skipped on a latch that outlived that request.
    const slow = deferred<{ ok: false }>();
    startAdminSessionFromAccount
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValue({ ok: true, token: "tok" });
    const { result, rerender } = mount(props(userOf("a")));
    rerender(props(null));
    await slow.settle({ ok: false });
    rerender(props(userOf("a")));
    await vi.waitFor(() => expect(setAdminToken).toHaveBeenCalledWith("tok", "a"));
    await vi.waitFor(() => expect(result.current).toBe(true));
    expect(startAdminSessionFromAccount).toHaveBeenCalledTimes(2);
  });

  it("asks again on the next auth event after a call that threw", async () => {
    // A dropped connection says nothing about admin, so the next refresh tries again.
    startAdminSessionFromAccount
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ ok: true, token: "tok" });
    const { result, rerender } = mount(props(userOf("a")));
    await vi.waitFor(() => expect(result.current).toBe(true));
    expect(setAdminToken).not.toHaveBeenCalled();

    rerender(props(userOf("a")));
    await vi.waitFor(() => expect(setAdminToken).toHaveBeenCalledWith("tok", "a"));
    expect(startAdminSessionFromAccount).toHaveBeenCalledTimes(2);
  });

  it("asks again after finding no live event, which is a passing condition", async () => {
    startAdminSessionFromAccount
      .mockResolvedValueOnce({ ok: false, reason: "event_not_found" })
      .mockResolvedValue({ ok: true, token: "tok" });
    const { result, rerender } = mount(props(userOf("a")));
    await vi.waitFor(() => expect(result.current).toBe(true));

    rerender(props(userOf("a")));
    await vi.waitFor(() => expect(setAdminToken).toHaveBeenCalledWith("tok", "a"));
  });

  it("does not ask again once the account is known not to be an admin", async () => {
    startAdminSessionFromAccount.mockResolvedValue({ ok: false, reason: "not_admin" });
    const { result, rerender } = mount(props(userOf("a")));
    await vi.waitFor(() => expect(result.current).toBe(true));

    rerender(props(userOf("a")));
    rerender(props(userOf("a")));
    expect(startAdminSessionFromAccount).toHaveBeenCalledOnce();
  });

  it("keeps the PIN gate up while a retry is in the air", async () => {
    // Blanking `accountChecked` for the retry would swap the PIN form for
    // "Checking access…" under a commissioner who is already typing.
    const retry = deferred<{ ok: false; reason: "not_admin" }>();
    startAdminSessionFromAccount
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(retry.promise);
    const { result, rerender } = mount(props(userOf("a")));
    await vi.waitFor(() => expect(result.current).toBe(true));

    rerender(props(userOf("a")));
    await vi.waitFor(() => expect(startAdminSessionFromAccount).toHaveBeenCalledTimes(2));
    expect(result.current).toBe(true);

    await retry.settle({ ok: false, reason: "not_admin" });
    expect(result.current).toBe(true);
  });

  it("asks nothing of the server for somebody who is signed out", async () => {
    const { result } = mount(props(null));
    await vi.waitFor(() => expect(result.current).toBe(true));
    expect(startAdminSessionFromAccount).not.toHaveBeenCalled();
  });

  describe("Lock", () => {
    // Lock clears the token by choice; it must not read as a first visit and be re-granted.
    it("does not hand the console back to an account that arrived already unlocked", async () => {
      startAdminSessionFromAccount.mockResolvedValue({ ok: true, token: "fresh" });
      const { result, rerender } = mount(props(userOf("a"), true));
      expect(result.current).toBe(true);

      rerender(props(userOf("a"), false));
      await act(async () => {
        await Promise.resolve();
      });

      expect(startAdminSessionFromAccount).not.toHaveBeenCalled();
      expect(setAdminToken).not.toHaveBeenCalled();
      // Straight to the PIN gate, not "Checking access…" for a round trip.
      expect(result.current).toBe(true);
    });

    it("still asks for the next account that signs in after a Lock", async () => {
      startAdminSessionFromAccount.mockResolvedValue({ ok: true, token: "b-token" });
      const { rerender } = mount(props(userOf("a"), true));
      rerender(props(userOf("a"), false));
      rerender(props(userOf("b"), false));

      await vi.waitFor(() => expect(setAdminToken).toHaveBeenCalledWith("b-token", "b"));
      expect(startAdminSessionFromAccount).toHaveBeenCalledOnce();
    });

    it("does not let a request made before the console was held reopen it after Lock", async () => {
      // Locked while a cold-load request is in the air: only voiding it stops it re-planting the
      // token.
      const slow = deferred<{ ok: true; token: string }>();
      startAdminSessionFromAccount.mockReturnValueOnce(slow.promise);
      const { rerender } = mount(props(userOf("a")));

      rerender(props(userOf("a"), true));
      rerender(props(userOf("a"), false));
      await slow.settle({ ok: true, token: "late-token" });

      expect(setAdminToken).not.toHaveBeenCalled();
      expect(startAdminSessionFromAccount).toHaveBeenCalledOnce();
    });

    it("leaves a signed-out device that holds a token alone", () => {
      // The token outlives a sign-out on purpose (ADM-16); nobody is there to ask for.
      const { result } = mount(props(null, true));
      expect(result.current).toBe(true);
      expect(startAdminSessionFromAccount).not.toHaveBeenCalled();
    });
  });

  describe("a request that outlived the page", () => {
    it("does not plant a token once the hook has unmounted", async () => {
      const late = deferred<{ ok: true; token: string }>();
      startAdminSessionFromAccount.mockReturnValueOnce(late.promise);
      const { unmount } = mount(props(userOf("a")));
      await vi.waitFor(() => expect(startAdminSessionFromAccount).toHaveBeenCalledOnce());
      unmount();

      await late.settle({ ok: true, token: "late-token" });

      expect(setAdminToken).not.toHaveBeenCalled();
    });

    it("still unlocks under StrictMode's fake unmount and remount", async () => {
      startAdminSessionFromAccount.mockResolvedValue({ ok: true, token: "tok" });
      renderHook((now) => useAdminAutoUnlock(now.isAdmin, now.user, now.loading), {
        initialProps: props(userOf("a")),
        wrapper: StrictMode,
      });
      await vi.waitFor(() => expect(setAdminToken).toHaveBeenCalledWith("tok", "a"));
    });
  });

  describe("a request that outlived a sign-out", () => {
    // After sign-out and back, the first request lands last; an id-only check lets the stale ok
    // through.
    it("does not plant a stale ok over the fresh answer for the same account", async () => {
      const stale = deferred<{ ok: true; token: string }>();
      startAdminSessionFromAccount
        .mockReturnValueOnce(stale.promise)
        .mockResolvedValue({ ok: false, reason: "not_admin" });
      const { result, rerender } = mount(props(userOf("a")));
      rerender(props(null));
      rerender(props(userOf("a")));
      await vi.waitFor(() => expect(startAdminSessionFromAccount).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(result.current).toBe(true));

      await stale.settle({ ok: true, token: "stale-token" });

      expect(setAdminToken).not.toHaveBeenCalled();
    });

    it("does not let the stale answer settle the check the fresh request is making", async () => {
      const stale = deferred<{ ok: false; reason: "not_admin" }>();
      const fresh = deferred<{ ok: false; reason: "not_admin" }>();
      startAdminSessionFromAccount
        .mockReturnValueOnce(stale.promise)
        .mockReturnValueOnce(fresh.promise);
      const { result, rerender } = mount(props(userOf("a")));
      rerender(props(null));
      // Signed out is "nothing to check", and A coming back makes it a check again.
      rerender(props(userOf("a")));
      await vi.waitFor(() => expect(result.current).toBe(false));

      await stale.settle({ ok: false, reason: "not_admin" });
      // The PIN gate stays held back: the answer that counts is still on its way.
      expect(result.current).toBe(false);

      await fresh.settle({ ok: false, reason: "not_admin" });
      expect(result.current).toBe(true);
    });

    it("drops the first answer when the account went A to B to A without being signed out", async () => {
      const first = deferred<{ ok: true; token: string }>();
      startAdminSessionFromAccount
        .mockReturnValueOnce(first.promise)
        .mockResolvedValue({ ok: false, reason: "not_admin" });
      const { rerender } = mount(props(userOf("a")));
      rerender(props(userOf("b")));
      rerender(props(userOf("a")));
      await vi.waitFor(() => expect(startAdminSessionFromAccount).toHaveBeenCalledTimes(3));

      await first.settle({ ok: true, token: "stale-token" });

      expect(setAdminToken).not.toHaveBeenCalled();
    });
  });
});
