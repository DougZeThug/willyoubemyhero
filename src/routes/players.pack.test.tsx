// The pack screen must tell `useMyCollection` when no event is coming; the read-failed flag stays
// false out of season, so the counter sat dashed. Pinned at the call site.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import PackPage from "./players.pack";
import type { PackStatus } from "@/lib/pack";
import { leagueDay } from "@/lib/league-day";
import { cardUrlsKey, eventCardBackKey, packStatusKey } from "@/lib/query-keys";
import { EVENT_ID, makeBundle } from "@/test/fixtures";

const useEventBundle = vi.fn();
const useMyCollection = vi.fn();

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

const qc = vi.hoisted(() => ({
  setQueryData: vi.fn(),
  cancelQueries: vi.fn(),
  invalidateQueries: vi.fn(),
  getQueryData: vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: undefined }),
  useQueryClient: () => qc,
}));

vi.mock("@/hooks/use-event-bundle", () => ({ useEventBundle: () => useEventBundle() }));
vi.mock("@/hooks/use-my-collection", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useMyCollection: (...args: unknown[]) => useMyCollection(...args) };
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
vi.mock("@/hooks/use-daily-secret", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useSecretActor: () => "m:me",
    useMySecrets: () => ({ data: undefined }),
  };
});
const packStatus = vi.hoisted(() => ({ current: { data: undefined } as object }));
vi.mock("@/hooks/use-pack-status", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, usePackStatus: () => packStatus.current };
});
const streak = vi.hoisted(() => ({ current: { data: null } as object }));
vi.mock("@/hooks/use-streak", () => ({ useStreakStatus: () => streak.current }));
vi.mock("@/hooks/use-card-pulls", () => ({ useCardPullCounts: () => ({ data: undefined }) }));

/** How often the page asked for one answer again. */
const timesAsked = (key: readonly unknown[]) =>
  qc.invalidateQueries.mock.calls.filter(
    ([filter]) => JSON.stringify(filter.queryKey) === JSON.stringify(key),
  ).length;
/** The card back, and the cards with their introductions. */
const artAsked = () => [eventCardBackKey(EVENT_ID), cardUrlsKey(EVENT_ID)].map(timesAsked);

/** What `useMyCollection` was handed as its "no event is coming" argument. */
const noEventComingArg = () => useMyCollection.mock.calls.at(-1)?.[2];

beforeEach(() => {
  packStatus.current = { data: undefined };
  streak.current = { data: null };
  useEventBundle.mockReset();
  useMyCollection.mockReset().mockReturnValue({
    collection: {},
    collectedCount: 0,
    packsOpened: 0,
    dupes: 0,
    firstPackOn: null,
    ready: true,
    isMember: true,
    markCollected: vi.fn(),
  });
});

const bundle = (over: Record<string, unknown>) => ({
  event: undefined,
  bundle: undefined,
  loading: false,
  error: null,
  failedTables: [] as string[],
  realtimeDegraded: false,
  refetch: vi.fn(async () => {}),
  ...over,
});

describe("the pack screen's reconcile unblock", () => {
  it("tells the hook no event is coming when there is no combine on", () => {
    // The bug: a successful "nothing on" read, without which the counter reads "— / 0" forever.
    useEventBundle.mockReturnValue(bundle({}));
    render(<PackPage />);
    expect(noEventComingArg()).toBe(true);
  });

  it("still tells it so when the read broke outright", () => {
    useEventBundle.mockReturnValue(bundle({ error: new Error("offline") }));
    render(<PackPage />);
    expect(noEventComingArg()).toBe(true);
  });

  // The roster coalesced to `[]` by a failed read — the case an error check
  // alone cannot see, and the reason `failedTables` exists.
  it("still tells it so when the roster came back empty from a failure", () => {
    useEventBundle.mockReturnValue(
      bundle({
        event: { id: EVENT_ID, name: "Draft Combine", year: 2026, active: true },
        bundle: makeBundle(),
        failedTables: ["event_participants"],
      }),
    );
    render(<PackPage />);
    expect(noEventComingArg()).toBe(true);
  });

  it("says nothing of the sort while the answer is still on its way", () => {
    // An id may yet arrive. Unblocking here would settle the collection against
    // no server answer at all and state a count that is about to change.
    useEventBundle.mockReturnValue(bundle({ loading: true }));
    render(<PackPage />);
    expect(noEventComingArg()).toBe(false);
  });

  it("says nothing of the sort once a combine is on", () => {
    useEventBundle.mockReturnValue(
      bundle({
        event: { id: EVENT_ID, name: "Draft Combine", year: 2026, active: true },
        bundle: makeBundle(),
      }),
    );
    render(<PackPage />);
    expect(noEventComingArg()).toBe(false);
  });
});

const refetch = vi.fn();
const answer = (over: Partial<PackStatus>) => {
  const data: PackStatus = {
    claimed: true,
    day: leagueDay(),
    openedToday: false,
    dealable: true,
    secretsOwned: 0,
    resetsAt: null,
    ...over,
  };
  packStatus.current = { data, refetch };
  useEventBundle.mockReturnValue(
    bundle({
      event: { id: EVENT_ID, name: "Draft Combine", year: 2026, active: true },
      bundle: makeBundle(),
    }),
  );
};

/** Once the phone's own row has been read, which is a tick after the page is up. */
const title = () => screen.findByRole("heading", { level: 1 });

describe("what stands over a pack nobody has torn on this phone", () => {
  it("invites a tear while there is something in it", async () => {
    answer({});
    render(<PackPage />);
    expect(await title()).toHaveTextContent("Ready to rip?");
  });

  it("stops before the ceremony on a day with nothing to deal, and can look again", async () => {
    answer({ dealable: false });
    streak.current = { data: { current: 4, openedToday: false, startedOn: null, milestones: [] } };
    render(<PackPage />);
    expect(await title()).toHaveTextContent("Nothing to rip yet");
    expect(screen.getByText("Nothing is in the packs right now. Look again tomorrow.")).toBeInTheDocument(); // prettier-ignore
    // Not theirs to open, so not a streak to lose either.
    expect(document.body).not.toHaveTextContent(/streak/i);
    expect(screen.queryByRole("button", { name: /rip|open|tear/i })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("does not call a pack opened on another phone a fresh one", async () => {
    answer({ openedToday: true });
    render(<PackPage />);
    expect(await title()).toHaveTextContent("Already opened");
    expect(screen.getByText(/the same cards come out again/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replay today's pack" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tear open" })).toBeNull();
  });

  it("gives a special day's pack its own words", async () => {
    answer({ packSize: 5, title: "Happy New Year", line: "Five cards, today only." });
    render(<PackPage />);
    expect(await title()).toHaveTextContent("Happy New Year");
    expect(screen.getByText("Five cards, today only.")).toBeInTheDocument();
    expect(screen.getByText("5 prints in today's pack")).toBeInTheDocument();
  });

  it("holds a pack whose cards are not out yet, says when, and asks for nothing", async () => {
    const opensAt = new Date(`${leagueDay()}T17:01:00Z`).toISOString();
    answer({ dealable: false, packSize: 5, title: "Happy New Year", opensAt });
    render(<PackPage />);
    expect(await title()).toHaveTextContent("Almost time");
    expect(screen.getByText(/^Today's pack opens at \d+:01 [AP]M\.$/)).toBeInTheDocument();
    expect(screen.getByText("Not long now.")).toBeInTheDocument();
    // What it is made of stays a surprise, and it opens by itself.
    expect(document.body).not.toHaveTextContent("Happy New Year");
    expect(screen.queryByRole("button", { name: /rip|open|tear|try again/i })).toBeNull();
  });

  it("holds a pack that is still short of a card, and lets people ask again", async () => {
    refetch.mockClear();
    answer({ dealable: false, held: true, packSize: 5, title: "Happy New Year" });
    render(<PackPage />);
    expect(await title()).toHaveTextContent("Today's pack is delayed");
    expect(screen.getByText("Your draw is safe. We'll keep checking here.")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/almost|opens at|not long/i);
    expect(document.body).not.toHaveTextContent("Happy New Year");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  // A new card back and introductions can come out in the same second, and their own timers are
  // up to three hours.
  it.each([
    ["at a set time", { opensAt: `${leagueDay()}T17:01:00Z` }, "Almost time"],
    ["when somebody adds its card", { held: true, opensAt: null }, "Today's pack is delayed"],
  ])("asks for the art again once the pack is ready, %s", async (_, wait, held) => {
    qc.invalidateQueries.mockClear();
    answer({ dealable: false, ...wait });
    const page = render(<PackPage />);
    expect(await title()).toHaveTextContent(held);
    expect(artAsked()).toEqual([0, 0]);
    answer({});
    page.rerender(<PackPage />);
    expect(await title()).toHaveTextContent("Ready to rip?");
    expect(artAsked()).toEqual([1, 1]);
  });
});

describe("midnight, on a page that was left open", () => {
  const MIDNIGHT = Date.parse("2027-01-01T05:00:00Z"); // in New York
  const at = (seconds: number) =>
    vi.useFakeTimers({
      now: MIDNIGHT + seconds * 1000,
      toFake: ["Date", "setInterval", "clearInterval"],
    });
  const minutes = (n: number) => act(async () => void vi.advanceTimersByTime(n * 60_000));
  const asked = () => timesAsked(packStatusKey("m:me"));

  beforeEach(() => qc.invalidateQueries.mockClear());
  afterEach(() => vi.useRealTimers());

  it("asks the server, and shows the new day's pack the moment it answers", async () => {
    at(-30);
    answer({ day: "2026-12-31" });
    const page = render(<PackPage />);
    expect(await title()).toHaveTextContent("Ready to rip?");
    expect(asked()).toBe(0);
    await minutes(1);
    expect(asked()).toBe(1);
    answer({ day: "2027-01-01", packSize: 5, title: "Happy New Year" });
    page.rerender(<PackPage />);
    expect(await title()).toHaveTextContent("Happy New Year");
    await minutes(3);
    expect(asked()).toBe(1);
  });

  // It never saw the minute in which the pack was shut, so nothing had it waiting.
  it("asks for the art again on a phone that slept through the launch", async () => {
    at(-3600);
    answer({ day: "2026-12-31" });
    const page = render(<PackPage />);
    expect(await title()).toHaveTextContent("Ready to rip?");
    const before = artAsked();
    at(1800);
    answer({ day: "2027-01-01", packSize: 5, title: "Happy New Year" });
    page.rerender(<PackPage />);
    expect(await title()).toHaveTextContent("Happy New Year");
    expect(artAsked()).toEqual(before.map((n) => n + 1));
    // Afresh: a request that left before the launch would bring the old art, and count as new.
    for (const call of qc.invalidateQueries.mock.calls) expect(call).toHaveLength(1);
  });

  // It is still yesterday on the server, and that is the pack a tear would open.
  it("keeps asking on a phone whose clock is ahead", async () => {
    at(60);
    answer({ day: "2026-12-31", title: "The last one of the year" });
    render(<PackPage />);
    expect(await title()).toHaveTextContent("The last one of the year");
    const before = asked();
    await minutes(2);
    expect(asked()).toBe(before + 2);
    expect(await title()).toHaveTextContent("The last one of the year");
  });

  // The new day's cards would be kept as yesterday's, and sealed again halfway through.
  it("does not let go of a pack while it asks which day it is", async () => {
    at(60);
    answer({ day: "2026-12-31" });
    packStatus.current = { ...packStatus.current, isFetching: true };
    const page = render(<PackPage />);
    expect(await screen.findByRole("button", { name: "Getting your pack…" })).toBeDisabled();
    answer({ day: "2027-01-01" });
    page.rerender(<PackPage />);
    expect(await screen.findByRole("button", { name: "Tear open" })).toBeEnabled();
  });

  it("goes by the server on a phone whose clock is behind", async () => {
    at(-600);
    answer({ day: "2027-01-01", title: "Happy New Year" });
    render(<PackPage />);
    expect(await title()).toHaveTextContent("Happy New Year");
    await minutes(2);
    expect(await title()).toHaveTextContent("Happy New Year");
    expect(asked()).toBe(0);
  });
});
