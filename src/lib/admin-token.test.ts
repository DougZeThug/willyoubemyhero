// Client-side handling of the commissioner token. This does not verify the
// signature — only the server can — but it is what decides whether the admin
// console renders, and it must never hold on to a token the server will reject.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  bindAdminTokenTo,
  clearAdminToken,
  getAdminToken,
  setAdminToken,
  useAdminSession,
} from "./admin-token";

const KEY = "wwbh:admin-token";
const OWNER_KEY = "wwbh:admin-token-owner";
const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";

function tokenExpiring(at: number) {
  return `${EVENT_ID}.${at}.signature`;
}

const VALID = () => tokenExpiring(Date.now() + 60_000);
const EXPIRED = () => tokenExpiring(Date.now() - 1);

function store(token: string, owner?: string) {
  window.localStorage.setItem(KEY, token);
  if (owner) window.localStorage.setItem(OWNER_KEY, owner);
}

const stored = () => [window.localStorage.getItem(KEY), window.localStorage.getItem(OWNER_KEY)];

// Counts the same-tab announcements `change` makes.
function heard(change: () => void) {
  const listener = vi.fn();
  window.addEventListener("wwbh:admin-token-changed", listener);
  change();
  window.removeEventListener("wwbh:admin-token-changed", listener);
  return listener.mock.calls.length;
}

beforeEach(() => {
  window.localStorage.clear();
});

describe("getAdminToken", () => {
  it("returns null when nothing is stored, and a well-formed unexpired token when one is", () => {
    expect(getAdminToken()).toBeNull();
    const token = VALID();
    store(token);
    expect(getAdminToken()).toBe(token);
  });

  // prettier-ignore
  it.each([
    ["too few segments", () => "event.123"],
    ["too many segments", () => "event.123.sig.extra"],
    ["an empty event id", () => ".123.sig"],
    ["a non-numeric expiry", () => `${EVENT_ID}.soon.sig`],
    ["junk", () => "garbage"],
    ["an expiry in the past", EXPIRED],
  ])("rejects a token with %s", (_label, token) => {
    store(token());
    expect(getAdminToken()).toBeNull();
  });

  it("evicts a rejected token instead of leaving it to be retried forever", () => {
    store("garbage");
    getAdminToken();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("evicts the owner with an expired token", () => {
    store(EXPIRED(), "user-a");
    getAdminToken();
    expect(window.localStorage.getItem(OWNER_KEY)).toBeNull();
  });
});

describe("setAdminToken / clearAdminToken", () => {
  it.each([null, "user-a"])("stores and removes the token, with owner %s", (owner) => {
    const token = VALID();
    setAdminToken(token, owner);
    expect(stored()).toEqual([token, owner]);
    clearAdminToken();
    expect(stored()).toEqual([null, null]);
  });

  it("drops a previous owner when a PIN unlock has nobody signed in", () => {
    // Otherwise the old owner would be pinned to a token they never earned.
    setAdminToken(VALID(), "user-a");
    setAdminToken(VALID(), null);
    expect(window.localStorage.getItem(OWNER_KEY)).toBeNull();
  });

  it("announces both changes, since storage events only fire in other tabs", () => {
    expect(
      heard(() => {
        setAdminToken(VALID(), null);
        clearAdminToken();
      }),
    ).toBe(2);
  });
});

describe("bindAdminTokenTo", () => {
  // The token names no user and, since ADM-16, outlives a sign-out. This is
  // what stops the next account signed in on the handset from holding the last
  // one's console.
  it("takes off a token another account earned", () => {
    setAdminToken(VALID(), "user-a");
    // The console on screen has to hear about it.
    expect(heard(() => bindAdminTokenTo("user-b"))).toBe(1);
    expect(stored()).toEqual([null, null]);
  });

  it.each([
    ["keeps the token for the account that earned it", "user-a"],
    ["gives a token nobody owned to the account that signs in", null],
  ])("%s", (_, owner) => {
    const token = VALID();
    setAdminToken(token, owner);
    bindAdminTokenTo("user-a");
    expect(stored()).toEqual([token, "user-a"]);
  });

  it("claims nothing when there is no live token", () => {
    store(EXPIRED());
    bindAdminTokenTo("user-a");
    expect(stored()).toEqual([null, null]);
  });
});

describe("useAdminSession", () => {
  const session = () => renderHook(() => useAdminSession()).result;

  it("is null with nothing stored", () => {
    expect(session().current).toBeNull();
  });

  it("reports the stored session", () => {
    const expiresAt = Date.now() + 60_000;
    store(tokenExpiring(expiresAt));
    expect(session().current).toEqual({
      eventId: EVENT_ID,
      expiresAt,
      token: tokenExpiring(expiresAt),
      owner: null,
    });
  });

  it("reports who the session belongs to", () => {
    // /admin will not paint the console for a token another account holds.
    store(VALID(), "user-a");
    expect(session().current?.owner).toBe("user-a");
  });

  it("picks up a sign-in that happens while mounted", () => {
    const result = session();
    expect(result.current).toBeNull();
    act(() => setAdminToken(VALID(), null));
    expect(result.current?.eventId).toBe(EVENT_ID);
  });

  it("drops the session on sign-out", () => {
    store(VALID());
    const result = session();
    expect(result.current).not.toBeNull();
    act(() => clearAdminToken());
    expect(result.current).toBeNull();
  });

  it("reacts to a sign-in from another tab", () => {
    const result = session();
    store(VALID());
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: KEY }));
    });
    expect(result.current?.eventId).toBe(EVENT_ID);
  });

  it("expires the session on its own without any event", () => {
    vi.useFakeTimers();
    try {
      store(tokenExpiring(Date.now() + 30_000));
      const result = session();
      expect(result.current).not.toBeNull();
      // The hook re-reads every minute so a console left open goes cold.
      act(() => {
        vi.advanceTimersByTime(61_000);
      });
      expect(result.current).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops listening after unmount", () => {
    const remove = vi.spyOn(window, "removeEventListener");
    renderHook(() => useAdminSession()).unmount();
    expect(remove).toHaveBeenCalledWith("storage", expect.any(Function));
    expect(remove).toHaveBeenCalledWith("wwbh:admin-token-changed", expect.any(Function));
    remove.mockRestore();
  });
});
