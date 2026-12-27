import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { motion } from "motion/react";
import { useEventBundle } from "@/hooks/use-event-bundle";
import { useEventPhotoUrls, useEventCardUrls } from "@/hooks/use-photo-urls";
import { ParticipantAvatar } from "@/components/participant-avatar";
import { MascotPose } from "@/components/brand/brand-art";
import { CombineTabs, PageHead } from "@/components/page-head";
import { formatTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Share2 } from "lucide-react";
import {
  FeedDegradedBanner,
  FeedError,
  FeedLoading,
  FeedPartialBanner,
} from "@/components/feed-state";
import { feedReadError, readFailedMessage } from "@/lib/feed-read";
import { Button } from "@/components/ui/button";
import { ResultCard } from "@/components/result-card";
import { toResultCardData, type ResultCardData } from "@/lib/result-card-data";
import { useCardExport } from "@/hooks/use-card-export";
import { useStandingsRows } from "@/hooks/use-standings-rows";

export const Route = createFileRoute("/leaderboard")({
  head: () => ({
    meta: [
      { title: "Leaderboard — Nobody Famous" },
      {
        name: "description",
        content: "Ranked results from the Nobody Famous fantasy draft combine.",
      },
      { property: "og:title", content: "Nobody Famous — Leaderboard" },
      { property: "og:description", content: "Official combine times, penalties, and splits." },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: "Draft Combine Leaderboard",
          url: "https://willyoubemyhero.com/leaderboard",
        }),
      },
    ],
  }),
  component: LeaderboardPage,
});

function LeaderboardPage() {
  const { event, bundle, loading, error, failedTables, realtimeDegraded, refetch } =
    useEventBundle();
  const photos = useEventPhotoUrls(event?.id ?? null);
  const cards = useEventCardUrls(event?.id ?? null);
  // A snapshot taken at tap time, not derived from `rows` on each render. A
  // realtime bundle update that dropped the row mid-export (a re-time, a
  // scratch) would otherwise unmount the offscreen card between the frame wait
  // and the rasterise, and the PNG came out blank or of a card that changed.
  const [shareData, setShareData] = useState<ResultCardData | null>(null);
  const { ref: cardRef, busy: sharing, exportCard } = useCardExport();
  // The same standings the tier rules use, not a second looser set. Ranking
  // official *runs* put a re-timed athlete on the board twice, kept a scratched
  // one's place, and numbered a dead heat 1 and 2 beside two champion cards —
  // the board contradicting the card on the same screen.
  const rows = useStandingsRows(bundle);
  // Everybody on the best time, so a dead heat is not given to whoever sorted first.
  const leaders = rows.filter((row) => row.place === 1);

  /**
   * The roster read failed while the runs read did not.
   *
   * Worth its own signal because it does NOT empty the board: `standings` ranks
   * from the runs alone, and drops its roster filter entirely when the roster is
   * empty — so a failed roster read draws every finisher in the right place at
   * the right time with an em dash where the name goes. The empty-state copy
   * below is the only other place this screen reads `failedTables`, and it can
   * never fire on that board, which is the one it most needed to.
   */
  const read = feedReadError(failedTables);

  async function handleShare(runId: string) {
    const row = rows.find((r) => r.run.id === runId);
    if (!row) return;
    setShareData(toResultCardData({ row, event, bundle, photos: photos.data }));
    await exportCard(`combine-${runId.slice(0, 8)}.png`, {
      fallback: "Could not export that card",
      // The offscreen card mounts on the render this state change causes, so
      // one frame is what it takes for the ref to be filled.
      prepare: () => new Promise((r) => requestAnimationFrame(() => r(null))),
    });
    setShareData(null);
  }

  if (loading && !bundle) {
    return (
      <div className="card-bg min-h-[var(--page-min-h)]">
        <div className="nf-page" data-narrow="">
          <FeedLoading label="Reading the standings…" />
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
        <PageHead title="Draft Combine" back={{ to: "/you", label: "Back to your pass" }} />
        <CombineTabs />
        {(realtimeDegraded || Boolean(error)) && <FeedDegradedBanner className="mb-4" />}
        {read.roster && (
          // The same sentence /live and /order use for this exact read, rather
          // than a fourth phrasing of it.
          <FeedPartialBanner className="mb-4" message={readFailedMessage("roster")} />
        )}
        {leaders.length > 0 && (
          <div className="nf-score mb-6">
            <p className="nf-mark text-mint">
              {leaders.length > 1 ? "Tied for first" : "Leader"} · {rows.length} finished
            </p>
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <p className="nf-heading min-w-0 text-[1.6875rem]">
                {leaders.map((row) => row.ep?.participant.name ?? "—").join(" and ")}
              </p>
              <p className="nf-time">{formatTime(leaders[0]?.run.official_time_ms ?? null)}</p>
            </div>
          </div>
        )}
        {rows.length === 0 ? (
          <div className="nf-blank text-sm text-muted-foreground">
            <MascotPose pose="sign" />
            {/* The one read that can empty the board, not any of the
                    seven: a failed splits or stations read cannot, and nor can
                    the roster — `standings` drops its filter, and the banner
                    above already names that read. Saying the results were
                    unreadable over a combine that simply has not started is the
                    same lie in the other direction. */}
            {read.runs
              ? readFailedMessage("results")
              : "No official times yet — check back after the first athlete crosses."}
          </div>
        ) : (
          <>
            <div className="flex justify-between gap-4 border-b border-line pb-2">
              <h2 className="nf-mark">Standings</h2>
              <span aria-hidden className="nf-mark pr-14">
                Official time
              </span>
            </div>
            {/* An ordered list, because it is one. The place is rendered separately for
                  the look, so the marker is suppressed. */}
            <ol className="list-none">
              {/* eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it */}
              {rows.map((row) => (
                <motion.li
                  key={row.run.id}
                  layout="position"
                  transition={{ type: "spring", duration: 0.5, bounce: 0.2 }}
                  className="nf-run"
                  data-podium={row.place <= 3 ? "" : undefined}
                >
                  <span className="nf-place">{String(row.place).padStart(2, "0")}</span>
                  <ParticipantAvatar
                    name={row.ep?.participant.name ?? "?"}
                    cardUrl={row.ep ? (cards.data?.[row.ep.id]?.front ?? null) : null}
                    photoUrl={
                      photos.data?.[row.ep?.id ?? ""] ??
                      row.ep?.participant.profile_image_url ??
                      null
                    }
                    size={40}
                  />
                  {/* Name, pick and time as one wrapping group: at 320px the
                        row was a 36px rank, a 40px avatar, a 44px share button
                        and a 100px time in 288px, which left the name nothing
                        and truncated it to an initial. `basis-24` is the floor
                        that makes the time drop to a second line instead —
                        wrapping below ~375px and staying on one line above it. */}
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5">
                    <div className="min-w-0 flex-1 basis-24">
                      {row.ep ? (
                        <Link
                          to="/players/$id"
                          params={{ id: row.ep.id }}
                          className="flex min-h-11 items-center hover:text-primary"
                        >
                          {/* Clamped, not truncated: at text-lg in a basis-24
                                column "Carol Crush" lost its tail at 430 as well
                                as at 320, and a leaderboard that will not say
                                whose row it is has stopped being one (§23 F8's
                                rule, one screen over). */}
                          <span className="line-clamp-2 font-bold leading-tight">
                            {row.ep.participant.name}
                          </span>
                        </Link>
                      ) : (
                        <div className="truncate font-bold leading-tight">—</div>
                      )}
                      {/* No line at all rather than a dash: a column of "—"
                            under every name is placeholder noise (unslop audit). */}
                      {(teamLine(row.ep) != null || row.run.penalty_ms > 0) && (
                        <div className="line-clamp-2 text-meta text-muted-foreground">
                          {teamLine(row.ep)}
                          {teamLine(row.ep) != null && row.run.penalty_ms > 0 && " · "}
                          {row.run.penalty_ms > 0 && (
                            <span className="text-warn">
                              +{formatTime(row.run.penalty_ms)} pen.
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    {row.ep?.selected_draft_position != null && (
                      <Badge
                        variant="outline"
                        className="hidden border-primary/40 text-primary sm:inline-flex"
                      >
                        Pick #{row.ep.selected_draft_position}
                      </Badge>
                    )}
                    <div className="nf-time text-base">{formatTime(row.run.official_time_ms)}</div>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-11 w-11 text-muted-foreground hover:text-primary"
                    // Thirteen buttons carrying the identical label read as
                    // thirteen identical controls out of context.
                    aria-label={`Share ${row.ep?.participant.name ?? "this"} result card`}
                    onClick={() => handleShare(row.run.id)}
                    // The whole group, not this row. One cardRef and one
                    // offscreen ResultCard serve all thirteen, so a tap on B
                    // while A is still exporting repoints that single node and
                    // A's PNG rasterises B under A's filename — Bob's card,
                    // saved as Alice's, into the group chat. Whichever handler
                    // lands first then clears sharingRunId and unmounts the
                    // node under the other. Same shape as secret-cards-panel's
                    // setBusyId.
                    disabled={sharing}
                  >
                    <Share2 className="h-4 w-4" />
                  </Button>
                </motion.li>
              ))}
            </ol>
          </>
        )}
      </div>
      {/* Offscreen card for PNG export. aria-hidden: it is a rendering of a
          row that is already on the page. */}
      {shareData && (
        <div
          aria-hidden
          style={{ position: "fixed", top: -10000, left: -10000, pointerEvents: "none" }}
        >
          <ResultCard ref={cardRef} data={shareData} />
        </div>
      )}
    </div>
  );
}

export default LeaderboardPage;

type TeamNames = { fantasy_team_name?: string | null; nickname?: string | null };

/** The line under a name: team, else nickname, else nothing at all. */
function teamLine(ep: { participant: TeamNames } | null | undefined): string | null {
  return ep?.participant.fantasy_team_name ?? ep?.participant.nickname ?? null;
}
