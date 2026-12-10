import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { syncAccountSession } from "@/lib/account.functions";
import {
  adoptLocalCollection,
  holdForAdoption,
  releaseAdoptionHold,
  snapshotLocalCollection,
} from "@/lib/adopt-collection";
import { setAccountSyncState, type AccountSyncState } from "@/lib/account-sync-state";
import { refreshMemberToken } from "@/lib/member-token";
import { signOutAccount, useAccountSync } from "./use-account";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      signOut: vi.fn(),
    },
  },
}));

vi.mock("@/lib/account.functions", () => ({
  syncAccountSession: vi.fn(),
}));

vi.mock("@/lib/adopt-collection", async (importOriginal) => ({
  // Only the round trips are stubbed: `adoptableIds` is a pure read fed straight to the pack carry,
  // and a mock would hide a signature change.
  ...(await importOriginal<typeof import("@/lib/adopt-collection")>()),
  adoptLocalCollection: vi.fn(),
  snapshotLocalCollection: vi.fn(),
  // Spied on for WHEN they run relative to the token; their bodies are IndexedDB
  // and a refetch, which are the card-collection and adopt-collection suites' job.
  holdForAdoption: vi.fn().mockImplementation(() => Promise.resolve()),
  releaseAdoptionHold: vi.fn().mockImplementation(() => Promise.resolve()),
}));

const queryClient = vi.hoisted(() => ({ refetchQueries: vi.fn() }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => queryClient }));

// Real in the app and spied on here, because the only thing this file has to say
// about it is WHEN it runs relative to the member token landing.
const carryTrophySeen = vi.hoisted(() => vi.fn());
vi.mock("@/lib/trophy-seen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/trophy-seen")>()),
  carryTrophySeen: (...args: unknown[]) => carryTrophySeen(...args),
}));

// Spied on for whether it runs at all; its body is the card-collection suite's job.
const carryPackToIdentity = vi.hoisted(() => vi.fn());
vi.mock("@/lib/card-collection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/card-collection")>()),
  carryPackToIdentity: (...args: unknown[]) => carryPackToIdentity(...args),
}));

// The state module is a singleton; read it the way the app does.
let lastState: AccountSyncState | null = null;
vi.mock("@/lib/account-sync-state", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/account-sync-state")>();
  return {
    ...mod,
    setAccountSyncState: (next: AccountSyncState) => {
      lastState = next;
      mod.setAccountSyncState(next);
    },
  };
});

const MEMBER_TOKEN = "m.00000000-0000-4000-8000-0000000000aa.9999999999999.sig";
const GUEST_TOKEN = "g.00000000-0000-4000-8000-0000000000e1.9999999999999.sig";
const user = { id: "user-1" } as User;
const held = {
  "ep-1": { eventParticipantId: "ep-1", pulledAt: 1, count: 1, tier: "base", edition: "standard" },
};

describe("signOutAccount", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.mocked(supabase.auth.signOut).mockResolvedValue({ error: null });
  });

  it("clears the member token, the handoff and a stale destination, keeping the admin and guest tokens", async () => {
    // The console is a separate door with its own clock and Lock (ADM-16); signing out of the
    // account used to send a commissioner back to the PIN gate.
    window.localStorage.setItem("wwbh:admin-token", "event.9999999999999.signature");
    window.localStorage.setItem("wwbh:member-token", "m.participant.9999999999999.signature");
    // Only a successful sync clears this, and a stale one is sent on every call as the player to
    // bind a first-time account to.
    window.localStorage.setItem("wwbh:account-handoff-token", MEMBER_TOKEN);
    // A destination nobody came back for.
    window.localStorage.setItem(
      "wwbh:auth-next",
      JSON.stringify({ next: "/players/pack", at: Date.now() }),
    );
    // Kept on purpose (see signOutAccount): it points at a guest's cards, and clearing it orphans
    // them.
    window.localStorage.setItem("wwbh:guest-token", GUEST_TOKEN);

    await signOutAccount();

    expect(supabase.auth.signOut).toHaveBeenCalled();
    expect(window.localStorage.getItem("wwbh:admin-token")).toBe("event.9999999999999.signature");
    expect(window.localStorage.getItem("wwbh:member-token")).toBeNull();
    expect(window.localStorage.getItem("wwbh:account-handoff-token")).toBeNull();
    expect(window.localStorage.getItem("wwbh:auth-next")).toBeNull();
    expect(window.localStorage.getItem("wwbh:guest-token")).toBe(GUEST_TOKEN);
  });
});

describe("useAccountSync", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    window.localStorage.setItem("wwbh:guest-token", GUEST_TOKEN);
    lastState = null;
    setAccountSyncState({ status: "idle", userId: null, message: null });
    vi.mocked(snapshotLocalCollection).mockResolvedValue(held);
    vi.mocked(syncAccountSession).mockResolvedValue({
      kind: "member",
      token: MEMBER_TOKEN,
      name: "Alice",
    } as never);
  });

  afterEach(() => {
    vi.useRealTimers();
    carryTrophySeen.mockReset();
    carryPackToIdentity.mockReset();
    vi.mocked(adoptLocalCollection).mockReset();
    vi.mocked(syncAccountSession).mockReset();
    vi.mocked(snapshotLocalCollection).mockReset();
    // Reset to the resolving default rather than just cleared: a test that makes
    // the hold reject would otherwise hand that to every test after it.
    vi.mocked(holdForAdoption)
      .mockReset()
      .mockImplementation(() => Promise.resolve());
    vi.mocked(releaseAdoptionHold)
      .mockReset()
      .mockImplementation(() => Promise.resolve());
  });

  async function settle() {
    // The retry loop backs off 1s, 2s, 4s, 8s; run past all of it.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
  }

  it("keeps the member token and drops the guest one once the cards are filed", async () => {
    vi.mocked(adoptLocalCollection).mockResolvedValue(1);
    renderHook(() => useAccountSync(user));
    await settle();

    expect(window.localStorage.getItem("wwbh:member-token")).toBe(MEMBER_TOKEN);
    expect(window.localStorage.getItem("wwbh:guest-token")).toBeNull();
    expect(adoptLocalCollection).toHaveBeenCalledWith(held);
    expect(lastState).toMatchObject({ status: "ready", userId: "user-1" });
  });

  it("carries the guest's ceremonies and holds their cards before the member token lands", async () => {
    // The hold must be down before the token lands, or another tab reconciles against an adoption
    // still in flight, and the trophy carry must too, or the ceremony replays. Asserted as device
    // state per call.
    window.localStorage.setItem("wwbh:device-id", "dev-1");
    const tokenNow = () => window.localStorage.getItem("wwbh:member-token");
    const tokenWhenCarried: (string | null)[] = [];
    const tokenWhenHeld: (string | null)[] = [];
    carryTrophySeen.mockImplementation(() => tokenWhenCarried.push(tokenNow()));
    vi.mocked(holdForAdoption).mockImplementation(() => {
      tokenWhenHeld.push(tokenNow());
      return Promise.resolve();
    });
    vi.mocked(syncAccountSession).mockResolvedValue({
      kind: "member",
      token: MEMBER_TOKEN,
      name: "Alice",
      id: "p-alice",
    } as never);
    vi.mocked(adoptLocalCollection).mockResolvedValue(1);

    renderHook(() => useAccountSync(user));
    await settle();

    expect(carryTrophySeen).toHaveBeenCalledWith("d:dev-1", "p-alice");
    expect(tokenWhenCarried).toEqual([null]);
    expect(holdForAdoption).toHaveBeenCalledWith("p-alice", held);
    expect(tokenWhenHeld).toEqual([null]);
    expect(releaseAdoptionHold).toHaveBeenCalledWith("p-alice", held, queryClient);
    // And the sync still finished, so this is an ordering change and nothing else.
    expect(tokenNow()).toBe(MEMBER_TOKEN);
  });

  it("does not publish the token when the hold could not be written", async () => {
    // Thrown into the retry loop like any other failed step; no token is on the
    // device yet, so there is nothing to take back off.
    vi.mocked(holdForAdoption).mockRejectedValue(new Error("Could not protect your cards"));
    vi.mocked(adoptLocalCollection).mockResolvedValue(1);
    renderHook(() => useAccountSync(user));
    await settle();

    expect(window.localStorage.getItem("wwbh:member-token")).toBeNull();
    expect(adoptLocalCollection).not.toHaveBeenCalled();
  });

  it("keeps the hold in place while the adoption is still in the air", async () => {
    // "Eventually released" would pass a hold dropped the moment the token landed,
    // which is exactly when another tab starts reconciling.
    let landed!: (n: number) => void;
    vi.mocked(syncAccountSession).mockResolvedValue({
      kind: "member",
      token: MEMBER_TOKEN,
      name: "Alice",
      id: "p-alice",
    } as never);
    vi.mocked(adoptLocalCollection).mockImplementation(
      () =>
        new Promise<number>((resolve) => {
          landed = resolve;
        }),
    );
    const { unmount } = renderHook(() => useAccountSync(user));
    // A beat, not `settle()`: the full backoff would start a second sync and `landed` resolve the
    // wrong one.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(holdForAdoption).toHaveBeenCalled();
    expect(releaseAdoptionHold).not.toHaveBeenCalled();

    await act(async () => {
      landed(1);
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(releaseAdoptionHold).toHaveBeenCalledWith("p-alice", held, queryClient);
    unmount();
  });

  it("takes the member token back off and lets the hold go when the cards cannot be filed", async () => {
    // The claim screen's rule: a member token with no upload behind it prunes the guest's cards.
    vi.mocked(adoptLocalCollection).mockRejectedValue(new Error("offline"));
    renderHook(() => useAccountSync(user));
    await settle();

    expect(window.localStorage.getItem("wwbh:member-token")).toBeNull();
    // The guest identity the cards live under survives, so nothing is orphaned.
    expect(window.localStorage.getItem("wwbh:guest-token")).toBe(GUEST_TOKEN);
    expect(lastState).toMatchObject({ status: "error", userId: "user-1" });
    // With no token there is nothing to hold, and no refetch to wait for; released on every
    // attempt.
    expect(releaseAdoptionHold).toHaveBeenCalled();
    for (const [, snapshot, client] of vi.mocked(releaseAdoptionHold).mock.calls) {
      expect(snapshot).toBe(held);
      expect(client).toBeUndefined();
    }
  });

  it("leaves a newer account's tokens alone when a stale adoption settles late", async () => {
    // Switch accounts mid-upload, then fail the first: the stale run must not take the second's
    // token.
    let rejectFirst: (e: Error) => void = () => {};
    vi.mocked(adoptLocalCollection)
      .mockImplementationOnce(
        () =>
          new Promise<number>((_, reject) => {
            rejectFirst = reject;
          }),
      )
      .mockResolvedValue(1);
    const SECOND_TOKEN = "m.00000000-0000-4000-8000-0000000000bb.9999999999999.sig";
    vi.mocked(syncAccountSession)
      .mockResolvedValueOnce({ kind: "member", token: MEMBER_TOKEN, name: "Alice" } as never)
      .mockResolvedValue({ kind: "member", token: SECOND_TOKEN, name: "Bob" } as never);

    const { rerender } = renderHook(({ u }) => useAccountSync(u), { initialProps: { u: user } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    rerender({ u: { id: "user-2" } as User });
    await settle();
    expect(window.localStorage.getItem("wwbh:member-token")).toBe(SECOND_TOKEN);

    // The stale retry fails too, so the guard inside the catch is what keeps the token.
    vi.mocked(adoptLocalCollection).mockRejectedValue(new Error("late again"));
    rejectFirst(new Error("late"));
    await settle();
    expect(window.localStorage.getItem("wwbh:member-token")).toBe(SECOND_TOKEN);
    expect(lastState).toMatchObject({ status: "ready", userId: "user-2" });
  });

  it("does not treat a refreshed User object for the same id as a new sign-in", async () => {
    // Supabase hands out a new session object per refresh; keyed on the object, a sync was
    // cancelled and never re-run.
    let resolveAdopt: (n: number) => void = () => {};
    vi.mocked(adoptLocalCollection).mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          resolveAdopt = resolve;
        }),
    );
    const { rerender } = renderHook(({ u }) => useAccountSync(u), { initialProps: { u: user } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    rerender({ u: { id: "user-1" } as User });
    resolveAdopt(1);
    await settle();

    expect(syncAccountSession).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("wwbh:member-token")).toBe(MEMBER_TOKEN);
    expect(window.localStorage.getItem("wwbh:guest-token")).toBeNull();
    expect(lastState).toMatchObject({ status: "ready", userId: "user-1" });
  });

  it("re-runs none of the sign-in work when the member token is renewed", async () => {
    // A renewal re-signs the same participant; the arrival steps must not replay for someone who
    // never changed.
    window.localStorage.setItem("wwbh:device-id", "dev-1");
    vi.mocked(syncAccountSession).mockResolvedValue({
      kind: "member",
      token: MEMBER_TOKEN,
      name: "Alice",
      id: "00000000-0000-4000-8000-0000000000aa",
    } as never);
    vi.mocked(adoptLocalCollection).mockResolvedValue(1);
    const { rerender } = renderHook(({ u }) => useAccountSync(u), { initialProps: { u: user } });
    await settle();
    const counts = () => ({
      sync: vi.mocked(syncAccountSession).mock.calls.length,
      trophies: carryTrophySeen.mock.calls.length,
      hold: vi.mocked(holdForAdoption).mock.calls.length,
      adopt: vi.mocked(adoptLocalCollection).mock.calls.length,
      release: vi.mocked(releaseAdoptionHold).mock.calls.length,
    });
    const before = counts();
    expect(before.sync).toBe(1);

    const RENEWED = "m.00000000-0000-4000-8000-0000000000aa.9999999999998.sig";
    act(() => {
      expect(refreshMemberToken(RENEWED)).toBe(true);
    });
    // The swap re-renders every subscriber; the host re-renders with it.
    rerender({ u: user });
    await settle();

    expect(counts()).toEqual(before);
    expect(window.localStorage.getItem("wwbh:member-token")).toBe(RENEWED);
    expect(window.localStorage.getItem("wwbh:member-name")).toBe("Alice");
    expect(lastState).toMatchObject({ status: "ready", userId: "user-1" });
  });

  it("still carries the pack when a renewal lands in the middle of the sync", async () => {
    // Compared as strings, a renewal looked like a switch and the guest's pack was left behind.
    window.localStorage.setItem("wwbh:device-id", "dev-1");
    vi.mocked(syncAccountSession).mockResolvedValue({
      kind: "member",
      token: MEMBER_TOKEN,
      name: "Alice",
      id: "00000000-0000-4000-8000-0000000000aa",
    } as never);
    vi.mocked(adoptLocalCollection).mockImplementation(async () => {
      refreshMemberToken("m.00000000-0000-4000-8000-0000000000aa.9999999999998.sig");
      return 1;
    });
    renderHook(() => useAccountSync(user));
    await settle();

    expect(carryPackToIdentity).toHaveBeenCalledWith(
      "d:dev-1",
      "m:00000000-0000-4000-8000-0000000000aa",
      expect.anything(),
    );
  });

  it("does not carry the pack once the device has become somebody else", async () => {
    window.localStorage.setItem("wwbh:device-id", "dev-1");
    vi.mocked(adoptLocalCollection).mockImplementation(async () => {
      window.localStorage.setItem(
        "wwbh:member-token",
        "m.00000000-0000-4000-8000-0000000000bb.9999999999999.sig",
      );
      return 1;
    });
    renderHook(() => useAccountSync(user));
    await settle();
    expect(carryPackToIdentity).not.toHaveBeenCalled();
  });

  it("still takes a renewed token off when the account goes away", async () => {
    // Compared as strings, a renewal left a lapsed account's player on the handset.
    vi.mocked(adoptLocalCollection).mockResolvedValue(1);
    const { rerender } = renderHook(({ u }) => useAccountSync(u), {
      initialProps: { u: user as User | null },
    });
    await settle();
    act(() => {
      refreshMemberToken("m.00000000-0000-4000-8000-0000000000aa.9999999999998.sig");
    });
    rerender({ u: null });
    await settle();
    expect(window.localStorage.getItem("wwbh:member-token")).toBeNull();
  });

  it("takes the previous account's member token off before the next account syncs", async () => {
    // syncAccount binds a first-time account to whatever `x-member-token` the
    // device sends. The token the last account's run wrote must not be it.
    vi.mocked(adoptLocalCollection).mockResolvedValue(1);
    const { rerender } = renderHook(({ u }) => useAccountSync(u), { initialProps: { u: user } });
    await settle();
    expect(window.localStorage.getItem("wwbh:member-token")).toBe(MEMBER_TOKEN);

    let seenAtSync: string | null = "unread";
    const SECOND_TOKEN = "m.00000000-0000-4000-8000-0000000000bb.9999999999999.sig";
    vi.mocked(syncAccountSession).mockImplementation(async () => {
      seenAtSync = window.localStorage.getItem("wwbh:member-token");
      return { kind: "member", token: SECOND_TOKEN, name: "Bob" } as never;
    });
    rerender({ u: { id: "user-2" } as User });
    await settle();

    expect(seenAtSync).toBeNull();
    expect(window.localStorage.getItem("wwbh:member-token")).toBe(SECOND_TOKEN);
  });

  it("takes the previous account's handoff token off too", async () => {
    // The same identity by another door: clearing only the member token moves the hole.
    window.localStorage.setItem("wwbh:account-handoff-token", MEMBER_TOKEN);
    vi.mocked(adoptLocalCollection).mockResolvedValue(1);
    const { rerender } = renderHook(({ u }) => useAccountSync(u), { initialProps: { u: user } });
    await settle();

    let seenAtSync: string | null = "unread";
    vi.mocked(syncAccountSession).mockImplementation(() => {
      seenAtSync = window.localStorage.getItem("wwbh:account-handoff-token");
      return Promise.resolve({ kind: "guest", token: GUEST_TOKEN } as never);
    });
    window.localStorage.setItem("wwbh:account-handoff-token", MEMBER_TOKEN);
    rerender({ u: { id: "user-2" } as User });
    await settle();

    expect(seenAtSync).toBeNull();
  });

  it("takes a previous account's token off even when the switch lands mid-sync", async () => {
    // An earlier visit's token was never written by this run, but a switch must still not leak it.
    const OLD_TOKEN = "m.00000000-0000-4000-8000-0000000000cc.9999999999999.sig";
    window.localStorage.setItem("wwbh:member-token", OLD_TOKEN);
    let seenAtSync: string | null = "unread";
    const SECOND_TOKEN = "m.00000000-0000-4000-8000-0000000000bb.9999999999999.sig";
    vi.mocked(syncAccountSession)
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockImplementation(async () => {
        seenAtSync = window.localStorage.getItem("wwbh:member-token");
        return { kind: "member", token: SECOND_TOKEN, name: "Bob" } as never;
      });
    vi.mocked(adoptLocalCollection).mockResolvedValue(1);

    const { rerender } = renderHook(({ u }) => useAccountSync(u), { initialProps: { u: user } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    rerender({ u: { id: "user-2" } as User });
    await settle();

    expect(seenAtSync).toBeNull();
    expect(window.localStorage.getItem("wwbh:member-token")).toBe(SECOND_TOKEN);
  });

  it("keeps a token it did not write on a device that has never synced", async () => {
    // The paper-code-then-sign-in path: the token IS the identity the account
    // should adopt, and the first request has to carry it.
    const CLAIM_TOKEN = "m.00000000-0000-4000-8000-0000000000cc.9999999999999.sig";
    window.localStorage.setItem("wwbh:member-token", CLAIM_TOKEN);
    let seenAtSync: string | null = "unread";
    vi.mocked(syncAccountSession).mockImplementation(async () => {
      seenAtSync = window.localStorage.getItem("wwbh:member-token");
      return { kind: "member", token: MEMBER_TOKEN, name: "Alice" } as never;
    });
    vi.mocked(adoptLocalCollection).mockResolvedValue(1);
    renderHook(() => useAccountSync(user));
    await settle();
    expect(seenAtSync).toBe(CLAIM_TOKEN);
  });

  const ADMIN_TOKEN = "00000000-0000-4000-8000-0000000000ff.9999999999999.signature";

  it.each([
    // The console outlives sign-out (ADM-16), but the token names no user. A fresh hook stands in
    // for the reload between sign-ins.
    ["takes off an admin token another account earned, even on a fresh page", "user-0", null, null],
    // ADM-16 itself: the commissioner signing back in keeps the console.
    ["keeps the admin token for the account that earned it", user.id, ADMIN_TOKEN, user.id],
    // A PIN unlock then a sign-in: left unowned, the next sign-out would hand the console on.
    ["binds an admin token nobody owned to the account that signs in", null, ADMIN_TOKEN, user.id],
  ])("%s", async (_, owner, token, ownerAfter) => {
    window.localStorage.setItem("wwbh:admin-token", ADMIN_TOKEN);
    if (owner) window.localStorage.setItem("wwbh:admin-token-owner", owner);
    let seenAtSync: string | null = "unread";
    vi.mocked(syncAccountSession).mockImplementation(async () => {
      seenAtSync = window.localStorage.getItem("wwbh:admin-token");
      return { kind: "member", token: MEMBER_TOKEN, name: "Alice" } as never;
    });
    vi.mocked(adoptLocalCollection).mockResolvedValue(1);

    renderHook(() => useAccountSync(user));
    await settle();

    expect(seenAtSync).toBe(token);
    expect(window.localStorage.getItem("wwbh:admin-token")).toBe(token);
    expect(window.localStorage.getItem("wwbh:admin-token-owner")).toBe(ownerAfter);
  });

  it("tries again a minute after giving up, without the user changing", async () => {
    // Keyed on the id, a token refresh no longer re-runs the effect, so the
    // retry has to be the hook's own.
    vi.mocked(adoptLocalCollection).mockRejectedValue(new Error("offline"));
    renderHook(() => useAccountSync(user));
    await settle();
    expect(lastState).toMatchObject({ status: "error" });
    const attempts = vi.mocked(syncAccountSession).mock.calls.length;
    expect(attempts).toBe(4);

    // The token was briefly on the device and the store may have been pruned, so the retry files
    // the original snapshot.
    vi.mocked(snapshotLocalCollection).mockResolvedValue({});
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    expect(vi.mocked(syncAccountSession).mock.calls.length).toBeGreaterThan(attempts);
    expect(snapshotLocalCollection).toHaveBeenCalledTimes(1);
    expect(adoptLocalCollection).toHaveBeenLastCalledWith(held);
  });

  it("reports an error, not 'no cards', when the store cannot be read, and recovers on retry", async () => {
    // A failed read must not be adopted as an empty collection: nothing is
    // remembered as held, the state is an error, and the retry reads afresh.
    vi.mocked(snapshotLocalCollection).mockRejectedValue(new Error("storage unavailable"));
    renderHook(() => useAccountSync(user));
    await settle();
    expect(lastState).toMatchObject({ status: "error" });
    expect(adoptLocalCollection).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("wwbh:member-token")).toBeNull();

    vi.mocked(snapshotLocalCollection).mockResolvedValue(held);
    vi.mocked(adoptLocalCollection).mockResolvedValue(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    expect(adoptLocalCollection).toHaveBeenLastCalledWith(held);
    expect(lastState).toMatchObject({ status: "ready" });
  });

  it("backs off between wakes and stops polling after a handful", async () => {
    vi.mocked(adoptLocalCollection).mockRejectedValue(new Error("offline"));
    renderHook(() => useAccountSync(user));
    // Wakes at 1, 2, 4, 8, 15, 15 minutes, in slices: React acts on each between them and arms the
    // next.
    async function hours(n: number) {
      for (let i = 0; i < n * 12; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(5 * 60_000);
        });
      }
    }
    await hours(2);
    const after = vi.mocked(syncAccountSession).mock.calls.length;
    // 4 attempts per run, 7 runs (the first plus six wakes).
    expect(after).toBe(28);
    await hours(2);
    expect(vi.mocked(syncAccountSession).mock.calls.length).toBe(after);
    // The radio coming back is still a reason to try.
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await settle();
    expect(vi.mocked(syncAccountSession).mock.calls.length).toBe(after + 4);
  });

  it("reads the store afresh after a sign-out, even for the same account", async () => {
    // Cards pulled as a guest in between exist only in the store, and an
    // exhausted retry budget from before the sign-out is not this sign-in's.
    vi.mocked(adoptLocalCollection).mockResolvedValue(1);
    const { rerender } = renderHook(({ u }) => useAccountSync(u), {
      initialProps: { u: user as User | null },
    });
    await settle();
    expect(snapshotLocalCollection).toHaveBeenCalledTimes(1);

    const later = { ...held, "ep-2": { ...held["ep-1"], eventParticipantId: "ep-2" } };
    vi.mocked(snapshotLocalCollection).mockResolvedValue(later);
    rerender({ u: null });
    rerender({ u: { id: "user-1" } as User });
    await settle();

    expect(snapshotLocalCollection).toHaveBeenCalledTimes(2);
    expect(adoptLocalCollection).toHaveBeenLastCalledWith(later);
  });

  it("does not let a stale run's late snapshot displace the next account's", async () => {
    // The first account's late read must not land in the shared slot, or the second rereads
    // post-prune.
    let resolveFirst: (c: Record<string, (typeof held)["ep-1"]>) => void = () => {};
    const first = { "ep-9": { ...held["ep-1"], eventParticipantId: "ep-9" } };
    vi.mocked(snapshotLocalCollection)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValue(held);
    vi.mocked(adoptLocalCollection).mockRejectedValue(new Error("offline"));

    const { rerender } = renderHook(({ u }) => useAccountSync(u), { initialProps: { u: user } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    rerender({ u: { id: "user-2" } as User });
    await settle();
    expect(lastState).toMatchObject({ status: "error", userId: "user-2" });

    resolveFirst(first);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    // The wake re-run adopted from the second account's own snapshot, and did
    // not have to read the store again to find it.
    expect(snapshotLocalCollection).toHaveBeenCalledTimes(2);
    expect(adoptLocalCollection).toHaveBeenLastCalledWith(held);
  });

  it("snapshots the store once, before the first token lands", async () => {
    // A re-read on retry would adopt whatever the prune had already left.
    vi.mocked(adoptLocalCollection)
      .mockRejectedValueOnce(new Error("flaky"))
      .mockRejectedValueOnce(new Error("flaky"))
      .mockResolvedValue(1);
    renderHook(() => useAccountSync(user));
    await settle();

    expect(snapshotLocalCollection).toHaveBeenCalledTimes(1);
    expect(adoptLocalCollection).toHaveBeenLastCalledWith(held);
    expect(window.localStorage.getItem("wwbh:member-token")).toBe(MEMBER_TOKEN);
    expect(lastState).toMatchObject({ status: "ready" });
  });
});
