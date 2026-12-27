// The big screen, and the one route the §16 tracking cap does not reach.
//
// That cap exists for labels held at arm's length on a phone, where 0.3em on 9px
// text is what makes a tier name unreadable. This board is read from across a
// garden at 4xl and up, where the wide tracking is doing the opposite job — it
// is what keeps a word legible at distance. Its rows do link to card pages, but
// this is a screen watched from a sofa rather than held, so the touch floor is
// not its rule either.
import { createFileRoute, Link } from "@tanstack/react-router";
import { feedReadError, readFailedMessage } from "@/lib/feed-read";
import { useEventBundle } from "@/hooks/use-event-bundle";
import { useEventPhotoUrls, useEventCardUrls } from "@/hooks/use-photo-urls";
import { usePageAudio } from "@/hooks/use-page-audio";
import { IntroductionScreen } from "@/components/introduction-screen";
import { Wordmark } from "@/components/brand/brand-art";
import { ParticipantAvatar } from "@/components/participant-avatar";
import { formatTime } from "@/lib/format";
import { useStandingsRows } from "@/hooks/use-standings-rows";
import { currentAthlete } from "@/lib/current-athlete";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/tv")({
  head: () => ({
    meta: [
      { title: "TV Broadcast — Nobody Famous" },
      { name: "description", content: "Big-screen broadcast leaderboard for the draft combine." },
      { property: "og:title", content: "Nobody Famous — TV Broadcast" },
      { property: "og:description", content: "Full-screen leaderboard for spectators." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: TvPage,
});

function TvPage() {
  const feed = useEventBundle();
  const { event, bundle, loading, error, failedTables, realtimeDegraded, refetch } = feed;
  const eventId = event?.id ?? null;
  const sound = usePageAudio();
  const photos = useEventPhotoUrls(eventId);
  const cards = useEventCardUrls(eventId);

  // The same standings the board and the tier rules read. Ranking official *runs*
  // put a re-timed athlete on the big screen twice -- pushing a real finisher off
  // the bottom of sixteen -- kept a scratched one at slot 1 in front of the whole
  // party, and numbered a dead heat 1 and 2.
  const rows = useStandingsRows(bundle);

  // Same shape as /leaderboard, and the same blind spot it had: `standings`
  // ranks from the runs alone, so a failed roster read leaves the big screen
  // full of correctly-placed em dashes with nothing saying why.
  const read = feedReadError(failedTables);

  const { athlete: current, onClock } = currentAthlete(bundle?.participants ?? []);

  if ((loading || error) && !bundle) {
    return (
      <div className="card-bg grid min-h-screen place-items-center px-8 py-8 sm:px-10">
        <div className="text-center">
          <div className="nf-title text-4xl text-muted-foreground">
            {error ? "Can't reach the combine" : "Reading the combine…"}
          </div>
          {error && (
            <button onClick={() => void refetch()} className="nf-btn nf-btn-lg mt-6">
              Try again
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="card-bg min-h-screen px-page-x py-8 sm:px-10">
      {(realtimeDegraded || !!error) && (
        <div className="mb-4 rounded-md border border-warn/30 bg-warn/10 px-4 py-2 text-center text-lg font-bold text-warn">
          Live feed down — refreshing every few seconds
        </div>
      )}
      {read.roster && (
        // Its own banner rather than FeedPartialBanner, for the same reason the
        // one above is hand-rolled: this screen is read from across a garden.
        <div
          role="status"
          className="mb-4 rounded-md border border-warn/30 bg-warn/10 px-4 py-2 text-center text-lg font-bold text-warn"
        >
          Couldn&apos;t read the roster just now — retrying
        </div>
      )}
      <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <Wordmark className="mb-3 w-[190px]" />
          <h1 className="nf-title text-5xl">Draft Combine {event?.year ?? ""}</h1>
        </div>
        <div className="flex min-w-0 flex-wrap items-end gap-x-6 gap-y-3">
          <SoundButton {...sound} />
          {current && (
            <div className="text-right">
              <div className="nf-mark text-mint">{onClock ? "On the Clock" : "Up Next"}</div>
              <div className="nf-heading text-3xl text-primary">{current.participant.name}</div>
            </div>
          )}
        </div>
      </header>

      <div className="grid grid-cols-1 gap-x-10 md:grid-cols-2">
        {rows.slice(0, 16).map((row) => (
          <div
            key={row.run.id}
            className={cn(
              "flex items-center gap-3 border-b py-3.5 sm:gap-4",
              row.place === 1 ? "border-primary" : "border-line",
            )}
          >
            {/* place, not the row index: a three-way tie for first is three
                medals and a fourth place, not a medal for whoever sorted third. */}
            <span
              className={cn(
                "w-9 shrink-0 font-mono text-2xl font-medium sm:w-12 sm:text-3xl",
                row.place <= 3 ? "text-primary" : "text-muted-foreground",
              )}
            >
              {row.place}
            </span>
            <ParticipantAvatar
              name={row.ep?.participant.name ?? "?"}
              cardUrl={row.ep ? (cards.data?.[row.ep.id]?.front ?? null) : null}
              photoUrl={
                photos.data?.[row.ep?.id ?? ""] ?? row.ep?.participant.profile_image_url ?? null
              }
              size={56}
            />
            <div className="min-w-0 flex-1">
              {row.ep ? (
                <Link
                  to="/players/$id"
                  params={{ id: row.ep.id }}
                  className="block nf-heading truncate text-2xl leading-tight hover:text-primary"
                >
                  {row.ep.participant.name}
                </Link>
              ) : (
                <div className="nf-heading truncate text-2xl leading-tight">—</div>
              )}
              {row.ep?.participant.fantasy_team_name && (
                <div className="truncate text-sm text-muted-foreground">
                  {row.ep.participant.fantasy_team_name}
                </div>
              )}
            </div>
            <div className="shrink-0 font-mono text-2xl font-medium sm:text-4xl tabular-nums text-primary">
              {formatTime(row.run.official_time_ms)}
            </div>
          </div>
        ))}
        {rows.length === 0 && (
          <div className="nf-blank text-xl text-muted-foreground md:col-span-2">
            {/* The one read that can empty the board, not any of the seven — a
                failed splits or stations read cannot, and nor can the roster,
                which has its own banner above. */}
            {read.runs ? readFailedMessage("results") : "No official times yet."}
          </div>
        )}
      </div>
      <IntroductionScreen eventId={eventId} feed={feed} cards={cards.data} audio={sound.audio} />
    </div>
  );
}

/** Sound for the introductions. The press is also what the browser wants before it makes any. */
function SoundButton({ available, on, toggle }: ReturnType<typeof usePageAudio>) {
  if (!available) return null;
  return (
    <button type="button" onClick={toggle} className="nf-btn nf-btn-alt nf-btn-sm shrink-0">
      {on ? "Sound on" : "Sound off"}
    </button>
  );
}

export default TvPage;
