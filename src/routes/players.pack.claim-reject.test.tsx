// A refused member token is dropped, flipping the actor, and a standing request re-ran as the guest
// past its latch, spending the pack. Its own file, since the actor must change.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useSyncExternalStore, type ReactNode } from "react";
import PackPage from "./players.pack";
import { EVENT_ID, makeBundle } from "@/test/fixtures";
import { leagueDay } from "@/lib/league-day";

/** One store every identity hook reads, so dropping the token moves actor and identity in one
 * render. */
const who = vi.hoisted(() => {
  let member = true;
  const listeners = new Set<() => void>();
  return {
    isMember: () => member,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dropMember() {
      member = false;
      for (const fn of listeners) fn();
    },
    reset() {
      member = true;
    },
  };
});

function useIsMember() {
  return useSyncExternalStore(who.subscribe, who.isMember, who.isMember);
}

const openPack = vi.hoisted(() => vi.fn());
/** What the server has said about today. Nothing yet, until a test says otherwise. */
const pack = vi.hoisted(() => ({ status: { data: undefined } as object, on: true }));
const loadPackState = vi.hoisted(() => vi.fn());
const clearMemberToken = vi.hoisted(() => vi.fn(() => who.dropMember()));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useNavigate: () => vi.fn(),
    Link: (props: { to: string; children: ReactNode }) => <a href={props.to}>{props.children}</a>,
  };
});

vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useServerFn: (fn: unknown) => fn };
});

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: undefined }),
  useQueryClient: () => ({
    setQueryData: vi.fn(),
    cancelQueries: vi.fn(() => Promise.resolve()),
    invalidateQueries: vi.fn(() => Promise.resolve()),
    getQueryData: vi.fn(),
  }),
}));

vi.mock("@/lib/pack.functions", () => ({ openPack }));

vi.mock("@/lib/member-token", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    clearMemberToken,
    useMemberSession: () =>
      useIsMember()
        ? { participantId: "me", expiresAt: Number.MAX_SAFE_INTEGER, token: "m.me.x.y", name: null }
        : null,
  };
});

vi.mock("@/hooks/use-daily-secret", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useSecretActor: () => (useIsMember() ? "m:me" : "g:guest"),
    useMySecrets: () => ({ data: undefined }),
  };
});

vi.mock("@/lib/device-id", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    deviceId: () => "device",
    usePackIdentity: () => (useIsMember() ? "m:me" : "d:device"),
  };
});

vi.mock("@/lib/card-collection", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, loadPackState, savePackState: vi.fn(() => Promise.resolve()) };
});

vi.mock("@/hooks/use-event-bundle", () => ({
  useEventBundle: () => ({
    event: pack.on ? { id: EVENT_ID, name: "Draft Combine", year: 2026, active: true } : null,
    bundle: pack.on ? makeBundle() : undefined,
    loading: false,
    error: null,
    failedTables: [] as string[],
    realtimeDegraded: false,
    refetch: vi.fn(() => Promise.resolve()),
  }),
}));
vi.mock("@/hooks/use-my-collection", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useMyCollection: () => ({
      collection: {},
      collectedCount: 0,
      packsOpened: 0,
      dupes: 0,
      firstPackOn: null,
      ready: true,
      isMember: true,
      markCollected: vi.fn(),
    }),
  };
});
vi.mock("@/hooks/use-photo-urls", () => ({
  useEventCardUrls: () => ({ data: undefined }),
  useEventCardBack: () => ({ data: undefined }),
}));
vi.mock("@/hooks/use-guest-session", () => ({
  useEnsureGuestSession: () => ({ failed: false, retry: vi.fn() }),
}));
vi.mock("@/hooks/use-print-settled", () => ({ usePrintSettled: () => true }));
vi.mock("@/hooks/use-quiet-stage", () => import("@/test/quiet-stage"));
vi.mock("@/hooks/use-back-step", () => import("@/test/back-step"));
vi.mock("@/hooks/use-pack-status", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, usePackStatus: () => pack.status };
});
vi.mock("@/hooks/use-streak", () => ({ useStreakStatus: () => ({ data: null }) }));
vi.mock("@/hooks/use-card-pulls", () => ({ useCardPullCounts: () => ({ data: undefined }) }));

beforeEach(async () => {
  who.reset();
  pack.status = { data: undefined };
  pack.on = true;
  clearMemberToken.mockClear();
  openPack.mockReset().mockRejectedValue(new Error("Claim your player first."));
  // Today's pack, dealt to the member. The resume path finds it on mount and asks
  // the server for the cards — which is the request the server turns away.
  loadPackState.mockReset().mockResolvedValue({
    dayKey: leagueDay(),
    identity: "m:me",
    ids: ["ep-1"],
    cards: [{ kind: "roster", id: "ep-1" }],
    revealed: [],
    cursor: 0,
  });
});

describe("a member token the server turns away", () => {
  it("drops the token without asking again as the guest", async () => {
    render(<PackPage />);

    await waitFor(() => expect(clearMemberToken).toHaveBeenCalledTimes(1));
    // The identity flip re-runs the resume load for the guest, which finds the
    // member's row is not theirs. By then any re-fire would already have gone.
    await waitFor(() => expect(loadPackState).toHaveBeenCalledTimes(2));

    expect(openPack).toHaveBeenCalledTimes(1);
    // Re-sealed for the gate, not parked on a "No signal" retry that can only
    // be refused again.
    expect(screen.queryByTestId("pack-retry")).toBeNull();
  });
});

describe("the pack screen's recovery and hint chrome", () => {
  it("offers another go without a signal, and a way home when there is nothing to deal", async () => {
    openPack.mockReset().mockRejectedValue(new Error("offline"));
    const { unmount } = render(<PackPage />);
    const retry = await screen.findByTestId("pack-retry");
    expect(retry.getAttribute("type")).toBe("button");
    expect(screen.getByRole("heading", { name: "No signal" })).toBeInTheDocument();
    expect(screen.getByText("Today's pack is still yours.")).toBeInTheDocument();
    unmount();

    openPack.mockReset().mockResolvedValue({ ok: false });
    render(<PackPage />);
    expect(await screen.findByRole("heading", { name: "Nothing to deal today" })).toBeVisible();
    expect(screen.queryByTestId("pack-retry")).toBeNull();
    expect(screen.getByRole("link", { name: /see my vault/i })).toHaveAttribute("href", "/players");
  });

  it("has a button for whoever cannot drag, under the seam for whoever can", async () => {
    loadPackState.mockReset().mockResolvedValue(null);
    pack.status = { data: { secretsOwned: 0 } };
    render(<PackPage />);
    expect(await screen.findByRole("button", { name: "Tear the pack open" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tear open" })).toBeEnabled();
  });

  it("offers neither until the server has said there is a pack, and a way to ask again", async () => {
    loadPackState.mockReset().mockResolvedValue(null);
    const { rerender } = render(<PackPage />);
    expect(await screen.findByRole("button", { name: "Getting your pack…" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Tear the pack open" })).toBeNull();

    const refetch = vi.fn();
    pack.status = { data: undefined, isError: true, refetch };
    rerender(<PackPage />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/it's still yours/i)).toBeInTheDocument();
  });

  it("does not play a pack to the end for a phone that cannot fetch it", async () => {
    loadPackState.mockReset().mockResolvedValue(null);
    pack.status = { data: { secretsOwned: 0 } };
    const signal = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    render(<PackPage />);
    expect(await screen.findByText("No signal. Your pack will wait for you.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tear the pack open" })).toBeNull();
    signal.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event("online")));
    expect(screen.getByRole("button", { name: "Tear open" })).toBeEnabled();
  });
});

describe("a pack that was torn and refused", () => {
  const says = (over: object) => ({
    data: {
      claimed: true,
      day: leagueDay(),
      openedToday: false,
      dealable: true,
      secretsOwned: 0,
      resetsAt: null,
      ...over,
    },
  });
  beforeEach(() => openPack.mockReset().mockResolvedValue({ ok: false }));

  it.each([
    [/^Opens at \d+:01/, { opensAt: `${leagueDay()}T17:01:00Z` }],
    ["Today's pack is delayed", { held: true, opensAt: null }],
  ])("is sealed again once the pack it was too early for is ready: %s", async (name, wait) => {
    pack.status = says({ dealable: false, ...wait });
    const page = render(<PackPage />);
    expect(await screen.findByRole("heading", { name })).toBeVisible();
    pack.status = says({});
    page.rerender(<PackPage />);
    expect(await screen.findByRole("heading", { name: "Ready to rip?" })).toBeVisible();
    expect(openPack).toHaveBeenCalledTimes(1);
  });

  it("is there to look at when another phone opened it first", async () => {
    pack.status = says({ dealable: false, opensAt: `${leagueDay()}T17:01:00Z` });
    const page = render(<PackPage />);
    expect(await screen.findByRole("heading", { name: /^Opens at/ })).toBeVisible();
    pack.status = says({ openedToday: true });
    page.rerender(<PackPage />);
    expect(await screen.findByRole("heading", { name: "Already opened" })).toBeVisible();
  });

  // Sealed again without a word, it would be torn and refused in circles.
  it("says so when the status still promised one", async () => {
    pack.status = says({});
    const page = render(<PackPage />);
    expect(await screen.findByRole("heading", { name: "Nothing to deal today" })).toBeVisible();
    pack.status = says({});
    page.rerender(<PackPage />);
    expect(screen.getByRole("heading", { name: "Nothing to deal today" })).toBeVisible();
  });
});

describe("between combines", () => {
  it("says there is no pack rather than getting one for ever", async () => {
    loadPackState.mockReset().mockResolvedValue(null);
    pack.status = { data: { secretsOwned: 0 } };
    pack.on = false;
    render(<PackPage />);
    expect(await screen.findByText("No pack to open right now.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Getting your pack…" })).toBeNull();
  });
});

describe("the dealing slot while the signal is slow", () => {
  const SLOW = /slow signal — it's yours either way/i;

  it("stays wordless until 3s, then says so politely, and drops it once the deal lands", async () => {
    vi.useFakeTimers();
    try {
      let land!: (v: { ok: false }) => void;
      openPack.mockReset().mockReturnValue(new Promise((r) => (land = r)));
      render(<PackPage />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(screen.getByTestId("pack-dealing")).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_800);
      });
      expect(screen.queryByText(SLOW)).toBeNull();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      const line = screen.getByText(SLOW);
      expect(line).toHaveAttribute("role", "status");
      expect(screen.getByTestId("pack-dealing").closest(".nf-pack-scene")).toContainElement(line);

      await act(async () => {
        land({ ok: false });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.queryByText(SLOW)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("hands over to the retry card at the 8s timeout without keeping the line", async () => {
    vi.useFakeTimers();
    try {
      openPack.mockReset().mockReturnValue(new Promise(() => {}));
      render(<PackPage />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(screen.getByTestId("pack-dealing")).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_400);
      });
      expect(screen.getByText(SLOW)).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(screen.getByTestId("pack-retry")).toBeInTheDocument();
      expect(screen.queryByText(SLOW)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
