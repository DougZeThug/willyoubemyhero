import { errorMessage } from "@/lib/errors";
import { eventBundleKey } from "@/lib/query-keys";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useEventBundle } from "@/hooks/use-event-bundle";
import { useEventPhotoUrls, useEventCardUrls } from "@/hooks/use-photo-urls";
import { useEventAdmin } from "@/hooks/use-event-admin";
import { recordDraftSelection, undoLastDraftSelection } from "@/lib/admin-write.functions";
import { ParticipantAvatar } from "@/components/participant-avatar";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatTime } from "@/lib/format";
import { standingsRows } from "@/hooks/use-standings-rows";
import { ClipboardList, Undo2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { FeedDegradedBanner, FeedError, FeedLoading } from "@/components/feed-state";
import { feedReadError, readFailedMessage } from "@/lib/feed-read";

export const Route = createFileRoute("/draft")({
  head: () => ({
    meta: [
      { title: "Draft Order — Will YOU Be My Hero? Draft Combine" },
      { name: "description", content: "Live draft pick selection based on combine results." },
      { property: "og:title", content: "Will YOU Be My Hero? Draft Combine — Draft" },
      {
        property: "og:description",
        content: "Combine winners select their fantasy draft positions live.",
      },
    ],
  }),
  component: DraftPage,
});

// eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it
function DraftPage() {
  const { event, bundle, loading, error, failedTables, realtimeDegraded, refetch } =
    useEventBundle();
  const read = feedReadError(failedTables);
  const photos = useEventPhotoUrls(event?.id ?? null);
  const cards = useEventCardUrls(event?.id ?? null);
  const recordFn = useServerFn(recordDraftSelection);
  const undoFn = useServerFn(undoLastDraftSelection);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();

  // The board used to wait on the realtime subscription alone. With the socket
  // down — a blocked websocket, a throttled tab — a pick landed in the database
  // and the picker was still staring at their own name.
  const refresh = () => qc.invalidateQueries({ queryKey: eventBundleKey(event?.id) });

  const isAdmin = useEventAdmin(event?.id);

  const { rankings, taken, currentPicker } = useMemo(() => {
    const parts = bundle?.participants ?? [];
    // The picking order IS the leaderboard's order, which is why this cannot keep
    // a comparator of its own. The hand-inlined one ranked official runs, so it
    // queued anybody re-timed twice and held a turn for somebody the board had
    // already dropped -- the one thing the draft board is not allowed to do is
    // disagree with the leaderboard about who was faster.
    // Two different holes, and standings() only closes one of them. It drops a
    // run whose athlete is missing from a roster it HAS -- which is the orphan
    // case, and has to be done there because `place` counts faster runs, so
    // filtering this late leaves everyone's number already shifted.
    //
    // This filter is for the other one: a failed event_participants read
    // coalesces to [], and standings() treats an empty roster as an archived
    // snapshot rather than blanking an old recap's board, so it keeps every row.
    // `parts` is empty too, so every `ep` here is undefined and the unguarded
    // dereference in `ranking.find` below took the whole screen down with a
    // TypeError -- on the one code path that has a degraded state to show.
    const ranking = standingsRows(bundle).filter(
      (row): row is typeof row & { ep: NonNullable<(typeof row)["ep"]> } => row.ep != null,
    );
    const takenSet = new Set(
      parts.filter((p) => p.selected_draft_position != null).map((p) => p.selected_draft_position!),
    );
    const currentPicker = ranking.find((row) => row.ep.selected_draft_position == null) ?? null;
    return { rankings: ranking, taken: takenSet, currentPicker };
  }, [bundle]);

  const totalPositions = bundle?.participants.length ?? 0;

  async function pick(pos: number) {
    if (!currentPicker || !event?.id) return;
    setBusy(true);
    try {
      await recordFn({
        data: {
          eventId: event.id,
          participantId: currentPicker.ep.participant_id,
          draftPosition: pos,
        },
      });
      await refresh();
      toast.success(`${currentPicker.ep.participant?.name} picks #${pos}`);
    } catch (e) {
      toast.error(errorMessage(e, "Failed"));
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (!event?.id) return;
    setBusy(true);
    try {
      const res = await undoFn({ data: { eventId: event.id } });
      await refresh();
      // An empty board used to answer ok, so this said "Undid last pick" over a
      // draft nobody had started.
      if (res.ok) toast.success("Undid last pick");
      else toast.info("No picks to undo yet");
    } catch (e) {
      toast.error(errorMessage(e, "Failed"));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !bundle) {
    return (
      <div className="circuit-bg min-h-[var(--page-min-h)]">
        <div className="mx-auto max-w-5xl px-4 py-10">
          <FeedLoading label="Reading the draft board…" />
        </div>
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <div className="circuit-bg min-h-[var(--page-min-h)]">
        <div className="mx-auto max-w-5xl px-4 py-10">
          <FeedError message={error.message} onRetry={() => void refetch()} />
        </div>
      </div>
    );
  }

  return (
    <div className="circuit-bg min-h-[var(--page-min-h)]">
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-6">
        {(realtimeDegraded || !!error) && <FeedDegradedBanner />}
        <div className="flex items-end justify-between gap-2 border-b border-primary/20 pb-4">
          <div>
            <div className="flex items-center gap-2 text-primary">
              <ClipboardList className="h-5 w-5" />
              <span className="font-display text-xs font-bold uppercase tracking-[0.08em]">
                Draft
              </span>
            </div>
            <h1 className="mt-1 font-display text-3xl font-black uppercase leading-none">
              Draft Board
            </h1>
          </div>
          {isAdmin && (
            <Button onClick={undo} disabled={busy} size="sm" variant="secondary">
              <Undo2 className="mr-1.5 h-4 w-4" />
              Undo last
            </Button>
          )}
        </div>

        {currentPicker ? (
          <Card className="hud-bezel border-primary/40 hud-glow">
            <CardContent className="flex items-center gap-4 p-5">
              <ParticipantAvatar
                name={currentPicker.ep.participant?.name ?? "?"}
                cardUrl={cards.data?.[currentPicker.ep.id]?.front ?? null}
                photoUrl={
                  photos.data?.[currentPicker.ep.id] ??
                  currentPicker.ep.participant?.profile_image_url ??
                  null
                }
                size={72}
              />
              <div className="flex-1">
                <div className="text-xs font-bold uppercase tracking-[0.08em] text-primary">
                  On the clock
                </div>
                <Link
                  to="/players/$id"
                  params={{ id: currentPicker.ep.id }}
                  // `inline-flex items-center` and the floor, because a bare
                  // inline <a> is only as tall as its line box — 36px here,
                  // under the §18 floor, and the one control in the app still
                  // below it when the third pass measured. This route was in no
                  // sweep, which is the only reason it survived.
                  className="inline-flex min-h-11 items-center font-display text-3xl font-black uppercase hover:text-primary pointer-fine:min-h-0"
                >
                  {currentPicker.ep.participant?.name}
                </Link>
                <div className="text-xs text-muted-foreground">
                  Combine time {formatTime(currentPicker.run.official_time_ms)}
                  {isAdmin ? " · Tap a position below to lock the pick" : ""}
                </div>
              </div>
            </CardContent>
          </Card>
        ) : (
          <Card className="hud-bezel border-white/10">
            <CardContent className="p-6 text-center text-sm text-muted-foreground">
              {/* The two tables the board is built from, not any of the seven:
                  a failed splits or stations read cannot empty the clock, and
                  counting it put a retry alarm over a draft that was visibly
                  finished. Same narrowing the leaderboard and /tv make. */}
              {read.roster || read.runs
                ? readFailedMessage("combine")
                : rankings.length === 0
                  ? "No combine results yet. Draft board opens once athletes finish."
                  : "All picks are in. Congrats on a clean draft."}
            </CardContent>
          </Card>
        )}

        <div>
          <h2 className="mb-3 font-display text-lg font-bold uppercase tracking-wider text-muted-foreground">
            Positions
          </h2>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-6">
            {Array.from({ length: totalPositions }, (_, i) => i + 1).map((pos) => {
              const holder = bundle?.participants.find((p) => p.selected_draft_position === pos);
              const isTaken = taken.has(pos);
              return (
                <button
                  key={pos}
                  onClick={() => isAdmin && !isTaken && currentPicker && pick(pos)}
                  disabled={isTaken || !isAdmin || !currentPicker || busy}
                  className={cn(
                    "aspect-square rounded-lg border p-2 text-left transition duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] enabled:active:scale-[0.97]",
                    isTaken
                      ? "border-primary/60 bg-primary/15 hud-glow"
                      : isAdmin && currentPicker
                        ? "border-primary/40 bg-white/5 hover:border-primary hover:bg-primary/10 hover:hud-glow"
                        : "border-white/5 bg-white/5 opacity-70",
                  )}
                >
                  <div
                    className={cn(
                      "font-display text-3xl font-black tabular leading-none",
                      isTaken ? "text-primary" : "text-foreground",
                    )}
                  >
                    {pos}
                  </div>
                  <div className="mt-2 text-label font-bold uppercase tracking-[0.08em] text-muted-foreground">
                    {holder?.participant?.name ?? (isTaken ? "" : "Open")}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export default DraftPage;
