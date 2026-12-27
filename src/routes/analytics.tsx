import { createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { useEventBundle } from "@/hooks/use-event-bundle";
import { listArchives } from "@/lib/media.functions";
import { PageHead } from "@/components/page-head";
import { formatTime } from "@/lib/format";
import { stationSplitStats } from "@/lib/card-stats";
import { standingsRows } from "@/hooks/use-standings-rows";
import {
  FeedDegradedBanner,
  FeedError,
  FeedLoading,
  FeedPartialBanner,
} from "@/components/feed-state";
import { feedReadError, readFailedMessage } from "@/lib/feed-read";
import { Button } from "@/components/ui/button";
import { RefreshCw } from "lucide-react";

export const Route = createFileRoute("/analytics")({
  head: () => ({
    meta: [
      { title: "Analytics — Nobody Famous" },
      {
        name: "description",
        content: "Split analysis, personal bests, and historical event archive.",
      },
      { property: "og:title", content: "Draft Combine — Analytics" },
      { property: "og:description", content: "Combine splits, personal bests, and archive." },
    ],
  }),
  component: AnalyticsPage,
});

function AnalyticsPage() {
  const { bundle, loading, error, failedTables, realtimeDegraded, refetch } = useEventBundle();
  const read = feedReadError(failedTables);
  const listFn = useServerFn(listArchives);
  const archives = useQuery({ queryKey: ["archives"], queryFn: () => listFn(), staleTime: 60_000 });

  const stationAverages = useMemo(() => stationSplitStats(bundle), [bundle]);

  // The board's own rows, so these ten names are ten off the leaderboard. Reducing
  // official runs per athlete asked nothing about contention, so a scratched
  // athlete could hold the #1 personal best on a screen whose sibling had already
  // dropped them -- two public pages naming a different fastest athlete off one
  // bundle. It also kept somebody whose only official run has no time yet, parked
  // at Infinity with an em dash where their time belongs.
  const bests = useMemo(() => {
    return standingsRows(bundle)
      .slice(0, 10)
      .map(({ run, place, ep }) => ({
        participantId: run.participant_id,
        place,
        name: ep?.participant.name ?? "?",
        bestMs: run.official_time_ms,
      }));
  }, [bundle]);

  // A pending fetch, a failed read and a combine nobody has run all used to
  // render the same "No split data yet." — the exact failure the live screen
  // was given feed-state.tsx for.
  if (loading && !bundle) {
    return (
      <div className="card-bg min-h-[var(--page-min-h)]">
        <div className="nf-page" data-narrow="">
          <FeedLoading label="Reading the splits…" />
        </div>
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <div className="card-bg min-h-[var(--page-min-h)]">
        <div className="nf-page" data-narrow="">
          <FeedError message={error.message} onRetry={() => void refetch()} />
        </div>
      </div>
    );
  }

  return (
    <div className="card-bg min-h-[var(--page-min-h)]">
      <div className="nf-page" data-narrow="">
        <PageHead
          title="Splits & records"
          back={{ to: "/league", label: "Back to the League" }}
          className="mb-6"
        />
        {(realtimeDegraded || !!error) && <FeedDegradedBanner className="mb-5" />}

        <section className="mb-10">
          <h2 className="nf-heading mb-3 border-b border-line pb-2 text-section">Station splits</h2>
          {stationAverages.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {read.splits ? readFailedMessage("splits") : "No split data yet."}
            </p>
          ) : (
            <>
              <div aria-hidden className="h-56 w-full">
                <ResponsiveContainer>
                  <BarChart
                    data={stationAverages}
                    margin={{ top: 8, right: 8, bottom: 8, left: -8 }}
                  >
                    {/* Tokens rather than Tailwind's stock slate and sky hexes, and one accent:
                        best is the number worth reading, average sits in neutral. */}
                    <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" />
                    <XAxis dataKey="name" stroke="var(--color-muted-foreground)" fontSize={12} />
                    <YAxis stroke="var(--color-muted-foreground)" fontSize={12} unit="s" />
                    <Tooltip
                      contentStyle={{
                        background: "var(--color-popover)",
                        border: "1px solid var(--color-border-strong)",
                        borderRadius: 8,
                      }}
                      labelStyle={{ color: "var(--color-foreground)" }}
                      formatter={(v) => `${v}s`}
                    />
                    <Bar
                      dataKey="avgSec"
                      fill="var(--color-muted-foreground)"
                      fillOpacity={0.45}
                      radius={[6, 6, 0, 0]}
                      name="Average"
                    />
                    <Bar
                      dataKey="bestSec"
                      fill="var(--color-primary)"
                      radius={[6, 6, 0, 0]}
                      name="Best"
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              {/* The same numbers as text: the chart needs a mouse to read a value off, and a
                  screen reader gets nothing from it at all. */}
              <table className="mt-4 w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-muted-foreground">
                    <th scope="col" className="py-2 font-medium">
                      Station
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      Average
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      Best
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {stationAverages.map((station) => (
                    <tr key={station.name} className="border-b border-line">
                      <th scope="row" className="py-2.5 pr-3 text-left font-semibold">
                        {station.name}
                      </th>
                      <td className="py-2.5 text-right font-mono text-muted-foreground">
                        {station.avgSec}s
                      </td>
                      <td className="py-2.5 text-right font-mono text-primary">
                        {station.bestSec}s
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </section>

        <section className="mb-10">
          <h2 className="nf-heading mb-3 border-b border-line pb-2 text-section">Personal bests</h2>
          {bests.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {read.runs || read.roster
                ? readFailedMessage("results")
                : "No official finishes yet."}
            </p>
          ) : (
            <ol>
              {bests.map((b) => (
                <li
                  // The participant, not the name: two athletes called Dave
                  // collided, and this list re-renders on every realtime nudge,
                  // which is where an undefined reconciliation goes wrong.
                  key={b.participantId}
                  className="nf-run"
                  data-podium={b.place <= 3 ? "" : undefined}
                >
                  <span className="nf-place">{String(b.place).padStart(2, "0")}</span>
                  <span className="min-w-0 flex-1 line-clamp-2 font-bold">{b.name}</span>
                  <span className="nf-time text-base">{formatTime(b.bestMs)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="mb-10">
          <h2 className="nf-heading mb-3 border-b border-line pb-2 text-section">Archive</h2>
          {/* A failed read, a pending one and a combine nobody has archived used
                to render the same "No archived events yet." */}
          {/* Nothing to show covers a cached [] too: after an empty read, a failed
                refetch leaves data at [] and must not pass for "never archived". */}
          {archives.isError && !archives.data?.length ? (
            <div className="flex flex-col items-start gap-2">
              <p className="text-sm text-muted-foreground">
                Couldn&apos;t read the archive just now.
              </p>
              <Button
                size="default"
                variant="secondary"
                className="min-h-11"
                onClick={() => void archives.refetch()}
              >
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Try again
              </Button>
            </div>
          ) : !archives.data?.length ? (
            <p className="text-sm text-muted-foreground">
              {archives.isPending ? "Reading the archive…" : "No archived events yet."}
            </p>
          ) : (
            <ul>
              {/* Stale rows are kept when a refetch fails, which would otherwise
                    pass for a fresh list. */}
              {archives.isError && (
                <li className="list-none">
                  <FeedPartialBanner message="Couldn't refresh the archive — showing what we had." />
                </li>
              )}
              {archives.data.map((a) => (
                <li key={a.id}>
                  <Link
                    to="/recap/$slug"
                    params={{ slug: a.slug }}
                    className="flex min-h-14 items-center justify-between gap-3 border-b border-line py-2 hover:text-primary"
                  >
                    <span className="font-semibold">
                      {a.event_name} {a.event_year ?? ""}
                    </span>
                    <span className="text-label text-muted-foreground">
                      {new Date(a.created_at).toLocaleDateString()}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

// The test files in this folder import the page component as the module's
// default. Route files normally export only `Route`, so re-export the
// component explicitly to keep those imports typed and resolvable.
export default AnalyticsPage;
