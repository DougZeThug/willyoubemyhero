// The spectator screen behind the QR code, where the Top 5 and the done counter
// sit one above the other and must agree.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import LivePage from "./live";
import { ACTIVE_RUN_VERSION } from "@/lib/active-run";
import { EVENT_ID, makeBundle, makeParticipant, makeRun, resetFixtureIds } from "@/test/fixtures";
import { engine, hearIntroduction, resetIntroductions } from "@/test/introductions";
import type { FinishPayload } from "@/hooks/use-finish-watcher";

const useEventBundle = vi.fn();
const { useRunConsole, useAdminSession } = vi.hoisted(() => ({
  useRunConsole: vi.fn((): { run: unknown; currentEp?: unknown } => ({ run: null })),
  useAdminSession: vi.fn((): { eventId: string } | null => null),
}));

vi.mock("@/hooks/use-event-bundle", () => ({
  useEventBundle: (...args: unknown[]) => useEventBundle(...args),
}));

const cardUrls = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
vi.mock("@/hooks/use-photo-urls", () => ({
  useEventPhotoUrls: () => ({ data: {} }),
  useEventCardUrls: () => cardUrls,
}));

vi.mock("@/lib/intro-channel", () => import("@/test/introductions"));
vi.mock("@/lib/intro.functions", () => import("@/test/introductions"));
vi.mock("@/lib/intro-films", () => import("@/test/introductions"));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: (fn: unknown) => fn,
}));
const watcher = vi.hoisted(() => ({ finish: (_: FinishPayload) => undefined as void }));
vi.mock("@/hooks/use-finish-watcher", () => ({
  useFinishWatcher: (_: unknown, onFinish: (finish: FinishPayload) => void) => {
    watcher.finish = onFinish;
  },
}));
vi.mock("@/hooks/use-run-console", () => ({ useRunConsole: () => useRunConsole() }));
vi.mock("@/lib/admin-token", () => ({ useAdminSession: () => useAdminSession() }));
vi.mock("@/hooks/use-account", () => ({ useAuthUser: () => ({ user: null, loading: false }) }));
vi.mock("@/components/hud-timer", () => ({
  HudTimer: (props: {
    paused: boolean;
    status: string;
    runningSinceMs: number;
    children: ReactNode;
  }) => (
    <div
      data-stub="hud-timer"
      data-paused={String(props.paused)}
      data-status={props.status}
      data-base={String(props.runningSinceMs)}
    >
      {props.children}
    </div>
  ),
}));
vi.mock("@/components/finish-celebration", () => ({
  FinishCelebration: (props: { name: string | null; onDone: () => void }) => (
    <div data-stub="finish-celebration">
      {props.name && <button onClick={props.onDone}>{props.name} finished</button>}
    </div>
  ),
}));
vi.mock("@/components/live-timing-bar", () => ({
  LiveTimingBar: () => <div data-stub="live-timing-bar" />,
}));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    Link: (props: { to: string; children: ReactNode }) => <a href={props.to}>{props.children}</a>,
  };
});

vi.mock("lucide-react", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const stubs: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(actual)) {
    stubs[name] =
      typeof value === "function"
        ? (props: Record<string, unknown>) => <svg data-lucide-stub={name} {...props} />
        : value;
  }
  return stubs;
});

function showBundle(
  over: Parameters<typeof makeBundle>[0],
  failedTables: string[] = [],
  error: Error | null = null,
) {
  useEventBundle.mockReturnValue({
    event: { id: EVENT_ID, name: "Draft Combine", year: 2026, active: true },
    bundle: makeBundle({ ...over, failed: failedTables }),
    loading: false,
    error,
    failedTables,
    realtimeDegraded: false,
    refetch: vi.fn(async () => {}),
  });
}

function athlete(
  id: string,
  name: string,
  status: string,
  over: Parameters<typeof makeParticipant>[0] = {},
) {
  return makeParticipant({
    participation_status: status,
    participant: { id, name, nickname: null },
    ...over,
  });
}

/** The commissioner's own run on this phone, as the console holds it. */
function adminRun(participantId: string, startedAt: number, clientKey = "ck-run") {
  useAdminSession.mockReturnValue({ eventId: EVENT_ID });
  return {
    v: ACTIVE_RUN_VERSION,
    clientKey,
    eventId: EVENT_ID,
    participantId,
    startedAtIso: new Date(startedAt).toISOString(),
    startedAt,
    status: "running",
    pauses: [],
    splits: [],
    penalties: [],
  };
}

const ALL_DONE = "Every athlete is done. Nice work.";

beforeEach(() => {
  resetFixtureIds();
  useEventBundle.mockReset();
  useRunConsole.mockReset();
  useRunConsole.mockReturnValue({ run: null });
  useAdminSession.mockReset();
  useAdminSession.mockReturnValue(null);
  resetIntroductions();
  cardUrls.data = {};
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("LivePage standings", () => {
  it("lists somebody re-timed once in the Top 5, and the counter agrees", () => {
    // The Top 5 ranked runs while the counter beside it already counted
    // athletes, so a re-timed athlete made the screen contradict itself.
    const twice = athlete("p-1", "Alice Ace", "finished");
    const once = athlete("p-2", "Bob Bison", "finished");
    showBundle({
      participants: [twice, once],
      runs: [
        makeRun({ participant_id: twice.participant_id, official_time_ms: 70_000 }),
        makeRun({ participant_id: twice.participant_id, official_time_ms: 55_000 }),
        makeRun({ participant_id: once.participant_id, official_time_ms: 80_000 }),
      ],
    });

    render(<LivePage />);
    expect(screen.getAllByText("Alice Ace")).toHaveLength(1);
    expect(screen.getByText("2/2 done")).toBeInTheDocument();
  });

  it("counts a dq'd run out of both halves, so the field can finish", () => {
    // standings() drops a dq'd athlete but fieldSize did not, so the tally could never close.
    const clean = athlete("p-c", "Alice Ace", "finished");
    const dqd = athlete("p-d", "Dave Dropout", "finished");
    showBundle({
      participants: [clean, dqd],
      runs: [
        makeRun({ participant_id: clean.participant_id, official_time_ms: 60_000 }),
        makeRun({ participant_id: dqd.participant_id, official_time_ms: 40_000, status: "dq" }),
      ],
    });

    render(<LivePage />);
    expect(screen.getByText("1/1 done")).toBeInTheDocument();
    expect(screen.getByText(ALL_DONE)).toBeInTheDocument();
    expect(screen.queryByText("Dave Dropout")).toBeNull();
  });

  it("does not congratulate the field while a scratched athlete pads the count", () => {
    // Done counted a scratched finisher that total excluded, declaring everyone done too early.
    const queued = athlete("p-q", "Cara Carter", "queued");
    const gone = athlete("p-g", "Dave Dropout", "scratched");
    showBundle({
      participants: [queued, gone],
      runs: [makeRun({ participant_id: gone.participant_id, official_time_ms: 40_000 })],
    });

    render(<LivePage />);
    expect(screen.queryByText(ALL_DONE)).toBeNull();
    expect(screen.getByText("0/1 done")).toBeInTheDocument();
    expect(screen.queryByText("Dave Dropout")).toBeNull();
  });
});

describe("LivePage when the runs read fails", () => {
  // A failed runs read coalesces to an empty list, so the board is empty for a
  // reason that is not "nobody has finished" — and the page used to say so anyway.
  const UNREAD = "Couldn't read the results just now — retrying.";
  const NONE = "No official times yet.";

  // prettier-ignore
  it.each([
    // Not a zero tally over results it could not read.
    ["says the results could not be read, not that there are none", ["runs"], [UNREAD, "—/2 done"], [NONE, "0/2 done"]],
    ["still says no official times for a combine that simply has none", [], [NONE, "0/2 done"], [UNREAD]],
    ["is not moved by a failed read of some other table", ["splits"], [NONE, "0/2 done"], [UNREAD]],
  ])("%s", (_, failed, shown, hidden) => {
    const participants = [
      makeParticipant({ participation_status: "finished" }),
      makeParticipant({ participation_status: "queued" }),
    ];
    showBundle({ participants, runs: [] }, failed);
    render(<LivePage />);
    for (const text of shown) expect(screen.getByText(text)).toBeInTheDocument();
    for (const text of hidden) expect(screen.queryByText(text)).toBeNull();
  });
});

describe("LivePage crowd clock", () => {
  const ring = () => document.querySelector('[data-stub="hud-timer"]') as HTMLElement;

  it("keeps the official clock without showing the crowd athlete when the timed row disappears", () => {
    const timed = athlete("p-timed", "Timed Taylor", "queued");
    const crowd = athlete("p-crowd", "Crowd Casey", "running", {
      on_clock_since: new Date(Date.now() - 5_000).toISOString(),
    });
    showBundle({ participants: [timed, crowd], runs: [] });
    const run = adminRun(timed.participant_id, Date.now() - 10_000, "ck-deleted");
    useRunConsole.mockReturnValue({ run, currentEp: timed });
    const { rerender } = render(<LivePage />);
    const hero = ring().parentElement as HTMLElement;
    expect(within(hero).getByRole("link", { name: "Timed Taylor" })).toBeInTheDocument();

    showBundle({ participants: [crowd], runs: [] });
    useRunConsole.mockReturnValue({ run, currentEp: null });
    rerender(<LivePage />);
    expect(ring().dataset.paused).toBe("false");
    expect(ring().dataset.status).toBe("Running");
    expect(within(hero).getByText("Timed athlete unavailable.")).toBeInTheDocument();
    expect(within(hero).queryByRole("link")).not.toBeInTheDocument();
    expect(within(hero).queryByText("Crowd Casey")).not.toBeInTheDocument();
    expect(within(ring()).queryByText("CC")).not.toBeInTheDocument();
    expect(ring().querySelector("img")).toBeNull();
    expect(within(hero).queryByText("Unofficial")).not.toBeInTheDocument();
  });

  // Running with no on_clock_since (an old row) used to count from page load and hide "Unofficial".
  // prettier-ignore
  it.each([
    ["holds the ring still when the athlete on the clock has no stamp to count from", null, "true"],
    ["holds it still on a stamp it cannot parse, too", "not a time", "true"],
    ["counts from the stamp when there is one", new Date(Date.now() - 5_000).toISOString(), "false"],
  ])("%s, captioned Unofficial", (_, on_clock_since, paused) => {
    showBundle({ participants: [athlete("p-r", "Alice Ace", "running", { on_clock_since })], runs: [] });
    render(<LivePage />);
    expect(ring().dataset.status).toBe("On the Clock");
    expect(ring().dataset.paused).toBe(paused);
    expect(screen.getByText("Unofficial")).toBeInTheDocument();
  });

  it("hands the ring to the crowd's clock without jumping back when the admin run ends", () => {
    // The crowd base was memoised on the stamp alone, so it held the Date.now()
    // from when the stamp last changed and the ring jumped backward at the handoff.
    const T0 = Date.parse("2026-07-28T12:00:00.000Z");
    const running = athlete("p-r", "Alice Ace", "running", {
      on_clock_since: new Date(T0).toISOString(),
    });
    showBundle({ participants: [running], runs: [] });
    const run = adminRun(running.participant_id, T0);
    const now = vi.spyOn(Date, "now").mockReturnValue(T0 + 5_000);
    useRunConsole.mockReturnValue({ run, currentEp: running });

    const { rerender } = render(<LivePage />);
    expect(ring().dataset.base).toBe("5000");

    now.mockReturnValue(T0 + 65_000);
    useRunConsole.mockReturnValue({ run: null });
    rerender(<LivePage />);
    expect(ring().dataset.base).toBe("65000");

    // A refetch with the same stamp must not re-anchor the running ring.
    now.mockReturnValue(T0 + 70_000);
    rerender(<LivePage />);
    expect(ring().dataset.base).toBe("65000");
  });
});

describe("LivePage introductions", () => {
  const next = athlete("p-next", "Cara Carter", "queued", { id: "ep-next" });
  const other = (status: string) => athlete("p-other", "Bob Bison", status, { id: "ep-other" });
  const film = () => screen.queryByRole("dialog", { name: "Introducing Cara Carter" });

  beforeEach(() => {
    vi.useFakeTimers();
    cardUrls.data = { "ep-next": { front: { large: "/c.webp", intro: "/c.intro.webp" } } };
    showBundle({ participants: [next, other("queued")] });
  });

  it.each<[string, () => void]>([
    ["somebody goes on the clock", () => showBundle({ participants: [next, other("running")] })],
    ["the roster cannot be read", () => showBundle({ participants: [] }, ["event_participants"])],
    ["the read fails", () => showBundle({ participants: [next] }, [], new Error("offline"))],
  ])("AC 5: plays one without sound, and is gone when %s", async (_label, badNews) => {
    const { rerender } = render(<LivePage />);
    await hearIntroduction("ep-next");
    expect(film()).toBeInTheDocument();
    expect(engine.last().audio).toBeNull();

    badNews();
    rerender(<LivePage />);
    expect(film()).toBeNull();
    expect(engine.film.dispose).toHaveBeenCalled();
  });

  it("waits until the finish before it has been celebrated", async () => {
    render(<LivePage />);
    act(() =>
      watcher.finish({ runId: "run-1", name: "Bob Bison", timeMs: 61_000, deltaMs: 0 } as never),
    );
    await hearIntroduction("ep-next");
    expect(film()).toBeNull();
    act(() => screen.getByRole("button", { name: "Bob Bison finished" }).click());
    expect(film()).toBeInTheDocument();
  });
});
