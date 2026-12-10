// Does mocking lucide-react with simple stubs fix the two empty-splits tests?
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import AnalyticsPage from "./analytics";
import {
  EVENT_ID,
  makeBundle,
  makeParticipant,
  makeRun,
  makeSplit,
  makeStation,
  resetFixtureIds,
} from "@/test/fixtures";

const useEventBundle = vi.fn();

vi.mock("@/hooks/use-event-bundle", () => ({
  useEventBundle: (...args: unknown[]) => useEventBundle(...args),
}));

vi.mock("@/lib/media.functions", () => ({
  listArchives: vi.fn(async () => []),
}));

vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useServerFn: (fn: unknown) => fn };
});

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    Link: (props: { to: string; children: ReactNode }) => <a href={props.to}>{props.children}</a>,
  };
});

vi.mock("@tanstack/react-query", () => ({
  useQuery: vi.fn(() => ({ data: undefined })),
}));

// Stub the classic-runtime icon and chart libraries: their precompiled dists
// create elements through React.createElement, and a stubbed module cannot
// hand React an undefined element type.
vi.mock("lucide-react", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const stubs: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(actual)) {
    if (typeof value === "function") {
      stubs[name] = (props: Record<string, unknown>) => <svg data-lucide-stub={name} {...props} />;
    } else {
      stubs[name] = value;
    }
  }
  return stubs;
});

vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const stubs: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(actual)) {
    // ResponsiveContainer is a forwardRef object rather than a function, so the
    // typeof test below lets the REAL one through — and it reaches for a
    // ResizeObserver jsdom does not have. It only ever wrapped children.
    if (name === "ResponsiveContainer") {
      stubs[name] = (props: { children?: ReactNode }) => <div>{props.children}</div>;
      continue;
    }
    // BarChart carries the whole computed series in one prop, and spreading an
    // array onto an <svg> stringifies it to "[object Object]". Serialising it
    // is the only seam a test has on what the page actually plots — everything
    // else about these bars is drawn inside recharts.
    if (name === "BarChart") {
      stubs[name] = (props: { data?: unknown; children?: ReactNode }) => (
        <svg data-recharts-stub="BarChart" data-series={JSON.stringify(props.data)}>
          {props.children}
        </svg>
      );
      continue;
    }
    if (typeof value !== "function") {
      stubs[name] = value;
      continue;
    }
    stubs[name] = (props: Record<string, unknown>) => <svg data-recharts-stub={name} {...props} />;
  }
  return stubs;
});

/** What the "Average Split by Station" chart was handed, station by station. */
function plotted(): { name: string; avgSec: number; bestSec: number }[] {
  const chart = document.querySelector("[data-recharts-stub='BarChart']");
  return JSON.parse(chart?.getAttribute("data-series") ?? "[]");
}

/** Hand the page this bundle, settled and healthy unless `over` says otherwise. */
function serve(bundle: Parameters<typeof makeBundle>[0] = {}, over: Record<string, unknown> = {}) {
  useEventBundle.mockReturnValue({
    event: { id: EVENT_ID, name: "Draft Combine", year: 2026, active: true },
    bundle: makeBundle(bundle),
    loading: false,
    error: null,
    failedTables: [],
    realtimeDegraded: false,
    refetch: vi.fn(() => Promise.resolve()),
    ...over,
  });
}

/** A finished athlete with a name the page prints. */
const athlete = (id: string, name: string, over: Parameters<typeof makeParticipant>[0] = {}) =>
  makeParticipant({
    participation_status: "finished",
    participant: { id, name, nickname: null },
    ...over,
  });

/** Each athlete with one official run at the given time. */
function race(...entries: [ReturnType<typeof makeParticipant>, number | null][]) {
  serve({
    participants: entries.map(([p]) => p),
    runs: entries.map(([p, ms]) =>
      makeRun({ participant_id: p.participant_id, official_time_ms: ms }),
    ),
  });
}

/** One athlete, one run, and these stations with these segment times each. */
function withSplits(...stations: [ReturnType<typeof makeStation>, (number | null)[]][]) {
  const runner = makeParticipant({ participation_status: "finished" });
  const run = makeRun({ participant_id: runner.participant_id });
  serve({
    participants: [runner],
    stations: stations.map(([station]) => station),
    runs: [run],
    splits: stations.flatMap(([station, segments]) =>
      segments.map((ms) =>
        makeSplit({ run_id: run.id, station_id: station.id, segment_time_ms: ms }),
      ),
    ),
  });
}

const sled = (station_order = 1) =>
  makeStation({ name: "Sled Push", short_name: "SLED", station_order });

beforeEach(() => {
  resetFixtureIds();
  useEventBundle.mockReset();
  serve();
});

describe("AnalyticsPage station averages", () => {
  it("shows the split-read failure when only stations succeeded", async () => {
    serve({ failed: ["splits"] }, { event: null, failedTables: ["splits"] });
    render(<AnalyticsPage />);
    await waitFor(() =>
      expect(screen.getByText("Couldn't read the splits just now — retrying.")).toBeInTheDocument(),
    );
    expect(screen.queryByText("No split data yet.")).not.toBeInTheDocument();
  });

  it.each([
    ["the read came back empty", () => serve()],
    ["stations exist but nobody has run", () => serve({ stations: [sled()] })],
    // Rows exist, so the "no splits" guard above does not fire; without this
    // the page drew a full chart of zero bars and claimed it was data.
    ["nothing was measured at all", () => withSplits([sled(), [null, null]])],
  ])("says there is no split data yet when %s", (_, setup) => {
    setup();
    render(<AnalyticsPage />);
    expect(screen.getByText("No split data yet.")).toBeInTheDocument();
  });
});

describe("AnalyticsPage personal bests", () => {
  it("drops a scratched athlete the leaderboard has already dropped", () => {
    // Both routes are public and read one bundle. Filtering official runs without
    // asking about contention let this screen name a fastest athlete that
    // /leaderboard did not, live, the moment the commissioner scratched them.
    race(
      [athlete("p-clean", "Alice Ace"), 90_000],
      [athlete("p-gone", "Dave Dropout", { participation_status: "scratched" }), 40_000],
    );

    render(<AnalyticsPage />);
    expect(screen.queryByText("Dave Dropout")).toBeNull();
    expect(screen.getByText("Alice Ace")).toBeInTheDocument();
    expect(screen.getByText("1:30.00")).toBeInTheDocument();
  });

  it("gives two athletes who share a name distinct keys", () => {
    // key={b.name} collided. React warns and its reconciliation of the list stops
    // being defined across updates — and this list re-renders on every realtime
    // nudge, which is exactly when a row would swap its time for the other Dave's.
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    race([athlete("p-a", "Dave"), 50_000], [athlete("p-b", "Dave"), 60_000]);

    render(<AnalyticsPage />);
    expect(screen.getAllByText("Dave")).toHaveLength(2);
    expect(warn.mock.calls.flat().join(" ")).not.toMatch(/same key/i);
    warn.mockRestore();
  });

  it("leaves out an athlete whose only official run has no time yet", () => {
    // Math.min over `?? Infinity` gave them a top-ten row with an em dash where
    // the time belongs — the state a live combine passes through every run.
    race([athlete("p-t", "Alice Ace"), 60_000], [athlete("p-u", "Bob Bison"), null]);

    render(<AnalyticsPage />);
    expect(screen.queryByText("Bob Bison")).toBeNull();
    expect(screen.getByText("Alice Ace")).toBeInTheDocument();
  });
});

describe("the station chart", () => {
  it("gives two stations called the same thing each its own average and its own best", () => {
    // Nothing stops one event having two stations with the same name: no unique
    // index on stations.name, and neither upsertStation nor the admin panel
    // checks. Bucketed by name their splits pooled, and since a row is still
    // emitted per station both rows read the merged average (10.5s) and the
    // global minimum (5s) -- so the slow station was credited with a best it
    // never produced, and neither average was anybody's.
    withSplits([sled(1), [5_000, 7_000]], [sled(2), [12_000, 18_000]]);
    render(<AnalyticsPage />);

    expect(plotted()).toEqual([
      { name: "Sled Push", avgSec: 6, bestSec: 5 },
      { name: "Sled Push", avgSec: 15, bestSec: 12 },
    ]);
  });

  it("leaves a split nobody measured out of the average and the best", () => {
    // 10s and 20s measured, one never taken. Counting the third as 0 made the
    // average 10s — a number no athlete ran, under a bar labelled "Average".
    // And the loud one: 0 beats every real time, so a single unmeasured split
    // made the whole station's "Best" bar read 0.00s.
    withSplits([sled(), [10_000, 20_000, null]]);
    render(<AnalyticsPage />);
    expect(plotted()).toEqual([{ name: "Sled Push", avgSec: 15, bestSec: 10 }]);
  });

  it("leaves a station nobody reached off the chart rather than drawn as a 0.00s best", () => {
    // Everybody DNF'd before the second station, so it has no split rows at all.
    // The unmeasured-split fix above skips null rows; a station with no rows
    // still fell back to 0, and on the archive a 0.00s "Best" reads as the
    // fastest time anybody ran anywhere.
    const unreached = makeStation({ name: "Beer Mile", short_name: "BEER", station_order: 2 });
    withSplits([sled(), [10_000]], [unreached, []]);
    render(<AnalyticsPage />);

    expect(plotted()).toEqual([{ name: "Sled Push", avgSec: 10, bestSec: 10 }]);
  });
});

describe("AnalyticsPage archive", () => {
  const row = {
    id: "arch-1",
    slug: "combine-2025",
    event_name: "Draft Combine",
    event_year: 2025,
    created_at: "2025-08-01T12:00:00Z",
  };
  const query = (result: Record<string, unknown>) =>
    vi.mocked(useQuery).mockReturnValue(result as never);

  afterEach(() => {
    vi.mocked(useQuery).mockImplementation((() => ({ data: undefined })) as never);
  });

  it("says nothing has been archived only when the read succeeded and was empty", () => {
    query({ data: [], isError: false, isPending: false });
    render(<AnalyticsPage />);
    expect(screen.getByText("No archived events yet.")).toBeInTheDocument();
  });

  it("says the read is pending rather than empty", () => {
    query({ data: undefined, isError: false, isPending: true });
    render(<AnalyticsPage />);
    expect(screen.getByText("Reading the archive…")).toBeInTheDocument();
    expect(screen.queryByText("No archived events yet.")).not.toBeInTheDocument();
  });

  it.each([
    ["when the read failed and there is nothing to show", undefined],
    // A cached [] is not "nothing to show" evidence once the refetch has failed.
    ["rather than calling a failed refresh of an empty archive empty", []],
  ])("offers a retry %s", (_, data) => {
    const refetch = vi.fn();
    query({ data, isError: true, isPending: false, refetch });
    render(<AnalyticsPage />);
    expect(screen.getByText("Couldn't read the archive just now.")).toBeInTheDocument();
    expect(screen.queryByText("No archived events yet.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it.each([
    ["keeps the rows it has but admits a failed refresh", true],
    ["lists the archive with no warning when the read is healthy", false],
  ])("%s", (_, failed) => {
    query({ data: [row], isError: failed, isPending: false, refetch: vi.fn() });
    render(<AnalyticsPage />);
    expect(screen.getByText(/Draft Combine 2025/)).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't refresh the archive/) !== null).toBe(failed);
  });
});
