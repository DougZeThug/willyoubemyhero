import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { User2, Trophy, Radio } from "lucide-react";
import { useEventBundle } from "@/hooks/use-event-bundle";
import { useEventPhotoUrls, useEventCardUrls } from "@/hooks/use-photo-urls";
import { ParticipantAvatar } from "@/components/participant-avatar";
import { HudTimer } from "@/components/hud-timer";
import { FinishCelebration } from "@/components/finish-celebration";
import { IntroductionScreen } from "@/components/introduction-screen";
import { formatTime } from "@/lib/format";
import { Card, CardContent } from "@/components/ui/card";
import { useFinishWatcher, type FinishPayload } from "@/hooks/use-finish-watcher";
import { INTRODUCTIONS_ON_LIVE } from "@/lib/introductions";
import { currentAthlete, idleFieldState } from "@/lib/current-athlete";
import { standingsRows } from "@/hooks/use-standings-rows";
import { outOfContention } from "@/lib/standings";
import { FeedDegradedBanner, FeedError, FeedLoading } from "@/components/feed-state";
import { feedReadError, readFailedMessage } from "@/lib/feed-read";
import { hudStatus, onClockElapsedMs, type HudStatus, type OnClockEntry } from "@/lib/live-clock";
import { useLiveHud } from "@/hooks/use-live-hud";
import { LiveTimingBar } from "@/components/live-timing-bar";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/live")({
  head: () => ({
    meta: [
      { title: "Live Spectator — Will YOU Be My Hero? Draft Combine" },
      {
        name: "description",
        content:
          "Spectator broadcast view of the draft combine — timer, current athlete, and leaderboard.",
      },
      { property: "og:title", content: "Will YOU Be My Hero? Draft Combine — Live" },
      { property: "og:description", content: "Read-only broadcast feed of the timed combine." },
      { property: "og:type", content: "website" },
      // `summary`, not `summary_large_image`: a large card with no og:image
      // renders as a big empty rectangle, and every link to this app went into
      // a group chat looking like that. Switch it back the day a route sets an
      // og:image worth the space.
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: LivePage,
});

/**
 * The six ring states, worded. `hudStatus` decides which one is true; this only
 * says it, the same split `idleFieldState` and the empty-state copy below use.
 */
const HUD_STATUS_LABEL: Record<HudStatus, string> = {
  running: "Running",
  paused: "Paused",
  "on-clock": "On the Clock",
  "up-next": "Up next",
  loading: "Loading",
  standby: "Standby",
};

type Bundle = NonNullable<ReturnType<typeof useEventBundle>["bundle"]>;
type EventParticipant = Bundle["participants"][number];
type TimedParticipant = NonNullable<ReturnType<typeof useLiveHud>["timedEp"]>;
type Athlete = EventParticipant | TimedParticipant;
type CardUrls = ReturnType<typeof useEventCardUrls>;
type PhotoUrls = ReturnType<typeof useEventPhotoUrls>;
type Leader = { run: Bundle["runs"][number]; place: number; ep: EventParticipant | undefined };

function LivePage() {
  const feed = useEventBundle();
  const { event, bundle, loading, error, failedTables, realtimeDegraded, refetch } = feed;
  const read = feedReadError(failedTables);
  const eventId = event?.id ?? null;
  const photos = useEventPhotoUrls(eventId);
  const cards = useEventCardUrls(eventId);
  /**
   * Queue of finish celebrations. A single bundle update can contain several
   * newly-official runs, and React 19 batches synchronous setState calls, so
   * appending keeps every finisher instead of letting the last one overwrite
   * the rest.
   */
  const [celebrationQueue, setCelebrationQueue] = useState<FinishPayload[]>([]);
  const currentCelebration = celebrationQueue[0] ?? null;

  // The commissioner's console, mounted here so timing can happen on the
  // broadcast view. It reads the same single active run as /admin; spectators
  // never see any of its controls.
  const hud = useLiveHud(eventId);

  const { current, onClock, leaderboard, done, total } = useMemo(() => {
    const parts = bundle?.participants ?? [];
    const slot = currentAthlete(parts);
    // The board's own rows. Ranking official runs listed anybody re-timed twice
    // in a Top 5 of five, beside a counter that had already learned to count them
    // once -- the screen contradicting itself.
    const excluded = outOfContention(bundle ?? { participants: [], runs: [] });
    const placed = standingsRows(bundle);
    return {
      current: slot.athlete,
      onClock: slot.onClock,
      leaderboard: placed.slice(0, 5),
      // Both halves of this fraction drop exactly the same people, which is the
      // only way the tally can ever close. Counting distinct athletes across every
      // official run counted the scratched ones, so one scratched finisher pushed
      // done past total and printed "Every athlete is done. Nice work." over a
      // queue that was still moving.
      //
      // The denominator is outOfContention rather than fieldSize because being out
      // has two grounds and fieldSize can only see one: it takes roster rows, which
      // carry no participant id, so a run marked dq is invisible to it. An athlete
      // whose roster row says finished but whose run was dq'd left the numerator
      // and stayed in the denominator, and the field could never reach all-done.
      done: placed.length,
      total: parts.filter((p) => !excluded.has(p.participant_id)).length,
    };
  }, [bundle]);

  useFinishWatcher(bundle, (finish) => {
    setCelebrationQueue((q) => [...q, finish]);
  });

  // "Everyone is done" is only true when there was somebody to be done. It used
  // to be what the page said before the first fetch had even returned.
  const emptyReason = {
    "roster-failed": readFailedMessage("roster"),
    "no-roster": "No roster yet. The commissioner sets the field.",
    "all-done": "Every athlete is done. Nice work.",
    waiting: "Nobody on the clock right now.",
  }[idleFieldState(done, total, read.roster)];

  if (loading && !bundle) {
    return (
      <div className="circuit-bg min-h-[var(--page-min-h)]">
        <div className="mx-auto max-w-6xl px-4 pb-6 pt-10">
          <FeedLoading />
        </div>
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <div className="circuit-bg min-h-[var(--page-min-h)]">
        <div className="mx-auto max-w-6xl px-4 pb-6 pt-10">
          <FeedError message={error.message} onRetry={() => void refetch()} />
        </div>
      </div>
    );
  }

  return (
    <div className="circuit-bg min-h-[var(--page-min-h)]">
      <div className="mx-auto max-w-6xl space-y-6 px-4 pb-6 pt-4 sm:pt-6">
        <div className="flex items-center justify-center gap-2 text-primary">
          <Radio className="h-4 w-4 motion-safe:animate-pulse" />
          {/* The page's only h1, so the sections below aren't orphaned h2s. */}
          <h1 className="text-label font-semibold">Live · Spectator</h1>
        </div>

        {(realtimeDegraded || !!error) && <FeedDegradedBanner />}

        <LiveHero
          current={current}
          timedEp={hud.timedEp}
          onClock={onClock}
          adminRun={hud.adminRun}
          runBaseMs={hud.runBaseMs}
          loading={loading}
          cards={cards}
          photos={photos}
          emptyReason={emptyReason}
        />

        {hud.isAdmin && <LiveTimingBar console={hud.console} />}

        <LiveTopFive
          leaderboard={leaderboard}
          runsFailed={read.runs}
          done={done}
          total={total}
          cards={cards}
          photos={photos}
        />
      </div>
      <FinishCelebration
        runId={currentCelebration?.runId ?? null}
        name={currentCelebration?.name ?? null}
        timeMs={currentCelebration?.timeMs ?? null}
        deltaMs={currentCelebration?.deltaMs ?? null}
        onDone={() => setCelebrationQueue((q) => q.slice(1))}
      />
      {INTRODUCTIONS_ON_LIVE && (
        <IntroductionScreen
          eventId={eventId}
          feed={feed}
          cards={cards.data}
          // A garden full of phones, each a moment behind the next. The sound is on the TV.
          audio={null}
          hold={currentCelebration !== null}
        />
      )}
    </div>
  );
}

/**
 * The card front and photo a row shows for an athlete, in the order they win.
 *
 * Both the ring and the board pick the same three values the same way, and they
 * used to spell the fallback chain out twice. The `?? ""` is a lookup that
 * cannot match rather than a branch: there is no athlete, so there is no photo.
 */
function avatarFor(ep: Athlete | null | undefined, cards: CardUrls, photos: PhotoUrls) {
  return {
    name: ep?.participant.name ?? "?",
    cardUrl: ep ? (cards.data?.[ep.id]?.front ?? null) : null,
    photoUrl: photos.data?.[ep?.id ?? ""] ?? ep?.participant.profile_image_url ?? null,
  };
}

/**
 * The big ring, and whoever is inside it.
 *
 * Its own component rather than a block inside LivePage, because the ring
 * answers to two clocks -- the run a commissioner is timing on this device and
 * the crowd's unofficial counter -- and choosing between them, the athlete they
 * belong to and the word above them was most of what the page was doing.
 */
function LiveHero({
  current,
  timedEp,
  onClock,
  adminRun,
  runBaseMs,
  loading,
  cards,
  photos,
  emptyReason,
}: {
  current: EventParticipant | null;
  timedEp: TimedParticipant | null;
  onClock: boolean;
  adminRun: ReturnType<typeof useLiveHud>["adminRun"];
  runBaseMs: number | null;
  loading: boolean;
  cards: CardUrls;
  photos: PhotoUrls;
  emptyReason: string;
}) {
  // Memoised on the stamp rather than recomputed each render: HudTimer restarts
  // its interpolation whenever runningSinceMs changes, so a fresh Date.now()
  // every render would re-anchor the clock on every bundle refetch.
  // Read structurally: on_clock_since is newer than the checked-in generated
  // types (supabase/migrations/20260821120000_on_clock_since.sql), the same way
  // card-rarity.ts declares card_rarity for itself.
  const onClockSince = onClock ? ((current as OnClockEntry | null)?.on_clock_since ?? null) : null;
  // `timing` is a dep so the base is re-read at the moment the admin run ends.
  // While a run is being timed the ring shows runBaseMs and this value goes
  // unused, so on the stamp alone it would still hold the Date.now() from when
  // the stamp last changed and the ring would jump backward at the handoff. It
  // is a boolean, so it changes once at that edge and never re-anchors the
  // clock on a bundle refetch.
  const timing = adminRun !== null;
  const onClockElapsed = useMemo(
    () => onClockElapsedMs({ on_clock_since: onClockSince }, Date.now()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onClockSince, timing],
  );
  // Somebody is on the clock but there is nothing real to count from: a row put
  // on the clock before on_clock_since existed, or a stamp that will not parse.
  // The lib answers null for exactly this, and reading that as 0 on a running
  // ring counted up from whenever this page loaded — undercounting, restarting
  // on every reload, and back to the very clock on_clock_since was added to
  // retire. A ring held at zero is honest about knowing nothing; a moving one
  // is not.
  const onClockUnanchored = onClock && onClockElapsed === null;

  // An active run owns the clock even if its roster row has disappeared.
  // Never put the queue's athlete under someone else's official timer.
  const shown = adminRun ? timedEp : current;
  const art = avatarFor(shown, cards, photos);

  return (
    <div className="flex flex-col items-center">
      <HudTimer
        runningSinceMs={runBaseMs ?? onClockElapsed ?? 0}
        paused={adminRun ? adminRun.status !== "running" : !onClock || onClockUnanchored}
        status={
          HUD_STATUS_LABEL[
            hudStatus({
              timingStatus: adminRun?.status ?? null,
              onClock,
              hasCurrent: current !== null,
              loading,
            })
          ]
        }
        size={340}
      >
        {shown ? (
          <ParticipantAvatar
            name={art.name}
            cardUrl={art.cardUrl}
            photoUrl={art.photoUrl}
            size={220}
            className="opacity-80"
          />
        ) : (
          <User2 className="h-40 w-40 text-primary/60" strokeWidth={1.25} />
        )}
      </HudTimer>
      {/* On onClock alone: an unstamped ring is still the crowd's clock rather
          than the official one, and is the case that most needs saying so. */}
      {!adminRun && onClock && (
        <div className="mt-1 text-label text-muted-foreground">Unofficial</div>
      )}
      {shown ? (
        <div className="mt-4 text-center">
          <Link
            to="/players/$id"
            params={{ id: shown.id }}
            className="font-display text-3xl font-black uppercase tracking-wide hover:text-primary"
          >
            {shown.participant.name}
          </Link>
          {shown.participant.fantasy_team_name && (
            <div className="text-xs text-muted-foreground">
              {shown.participant.fantasy_team_name}
            </div>
          )}
        </div>
      ) : (
        <div className="mt-4 text-center text-xs text-muted-foreground">
          {adminRun ? "Timed athlete unavailable." : emptyReason}
        </div>
      )}
    </div>
  );
}

/** The board, and the tally that has to agree with it. */
function LiveTopFive({
  leaderboard,
  runsFailed,
  done,
  total,
  cards,
  photos,
}: {
  leaderboard: Leader[];
  /**
   * The runs read failed, which the bundle coalesces to an empty list — so the
   * board is empty and the tally is zero for a reason that is not "nobody has
   * finished". The same read tv.tsx and leaderboard.tsx tell apart.
   */
  runsFailed: boolean;
  done: number;
  total: number;
  cards: CardUrls;
  photos: PhotoUrls;
}) {
  return (
    <Card className="hud-bezel border-primary/20">
      <CardContent className="p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold text-primary/80">Top 5</h2>
          <span className="text-label text-muted-foreground">
            {/* An unread count is a dash, not a zero. */}
            {runsFailed ? "—" : done}/{total} done
          </span>
          <Trophy className="h-3.5 w-3.5 text-primary/60" />
        </div>
        {leaderboard.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {runsFailed ? readFailedMessage("results") : "No official times yet."}
          </p>
        ) : (
          <ol className="space-y-1.5">
            {leaderboard.map((row) => {
              const art = avatarFor(row.ep, cards, photos);
              return (
                <motion.li
                  key={row.run.id}
                  layout="position"
                  transition={{ type: "spring", duration: 0.5, bounce: 0.2 }}
                  className="flex items-center gap-2 rounded-md border border-primary/5 bg-panel px-2 py-2"
                >
                  <span
                    className={cn(
                      "grid h-7 w-7 place-items-center rounded-full text-meta font-black",
                      row.place === 1
                        ? "bg-primary text-primary-foreground"
                        : "bg-primary/10 text-primary",
                    )}
                  >
                    {row.place}
                  </span>
                  <ParticipantAvatar
                    name={art.name}
                    cardUrl={art.cardUrl}
                    photoUrl={art.photoUrl}
                    size={32}
                  />
                  {row.ep ? (
                    <Link
                      to="/players/$id"
                      params={{ id: row.ep.id }}
                      className="flex min-h-11 min-w-0 flex-1 items-center hover:text-primary"
                    >
                      <span className="line-clamp-2 text-sm font-semibold uppercase tracking-wide">
                        {row.ep.participant.name}
                      </span>
                    </Link>
                  ) : (
                    <span className="flex-1 line-clamp-2 text-sm font-semibold uppercase tracking-wide">
                      —
                    </span>
                  )}
                  <span className="timer-digits tabular text-primary text-lg">
                    {formatTime(row.run.official_time_ms)}
                  </span>
                </motion.li>
              );
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

export default LivePage;
