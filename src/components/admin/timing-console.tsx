import { lazy, Suspense, useState } from "react";
import { ConsoleNav, type Area } from "./console-nav";
import { PageHead } from "@/components/page-head";
import { useQueryClient } from "@tanstack/react-query";
import { clearAdminToken } from "@/lib/admin-token";
import { useEventBundle } from "@/hooks/use-event-bundle";
import { Card, CardContent } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

import { ParticipantAvatar } from "@/components/participant-avatar";
import { BigTimer } from "@/components/big-timer";
import { formatTime } from "@/lib/format";
import { Flag, Pause, Play, Lock, X, Trash2, RotateCcw } from "lucide-react";
import { useRunConsole } from "@/hooks/use-run-console";
import { FeedDegradedBanner } from "@/components/feed-state";
import { cn } from "@/lib/utils";
import { EventOpsPanel } from "@/components/admin/event-ops-panel";
import { StartCard } from "@/components/admin/start-card";
import { SplitStrip } from "@/components/admin/split-strip";

const FeatureManagement = lazy(() => import("./feature-management"));

export function TimingConsole({ named }: { named: boolean }) {
  const qc = useQueryClient();
  // The console watches the same event channel every spectator screen does
  // and was the one that never said when it was down.
  const { error: bundleError, realtimeDegraded } = useEventBundle();
  const rc = useRunConsole();
  const { event, run } = rc;
  const [area, choose] = useState<Area>("Timing");
  async function signOut() {
    clearAdminToken();
    await qc.invalidateQueries();
  }

  return (
    <div className="nf-page space-y-4">
      {/* The one that matters most: this is where a run is timed, and a
          console frozen behind a dead socket with nothing on screen saying
          so is the failure the health states were added for. */}
      {(realtimeDegraded || Boolean(bundleError)) && <FeedDegradedBanner />}

      <PageHead title="Admin">
        <Button variant="outline" className="rounded-full" onClick={signOut}>
          <Lock aria-hidden /> Lock
        </Button>
      </PageHead>
      <div className="flex items-center gap-2 text-sm font-semibold">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-mint" />
        {event?.name ?? "Combine"}
      </div>
      <ConsoleNav area={area} choose={choose} />
      {(area === "Timing" || run) && (
        <section className="space-y-3" aria-label="Timing">
          <h2 className="nf-heading">Timing Console</h2>
          {run ? (
            <ActiveRun rc={rc} />
          ) : (
            <StartCard
              event={event}
              participants={rc.participants}
              selectedParticipantId={rc.selectedParticipantId}
              onSelect={rc.setSelected}
              onStart={rc.startRun}
              onSetOnClock={rc.setOnClock}
            />
          )}
        </section>
      )}
      {area === "Features" &&
        (named ? (
          <Suspense fallback={<p role="status">Checking features…</p>}>
            <FeatureManagement />
          </Suspense>
        ) : (
          <Card className="space-y-2 p-5">
            <h2 className="nf-heading">Feature Management</h2>
            <p>
              Sign in with your admin account to manage features. If you used the event PIN, lock
              the console and reopen Admin while signed in.
            </p>
          </Card>
        ))}
      {event?.id && (
        <EventOpsPanel area={area} eventId={event.id} eventName={event.name ?? "Combine"} />
      )}
    </div>
  );
}

function ActiveRun({ rc }: { rc: ReturnType<typeof useRunConsole> }) {
  const {
    run,
    currentEp,
    paused,
    finished,
    finishing,
    finishedRun,
    finishSave,
    togglePause,
    finishRun,
    cancelRun,
  } = rc;
  if (!run) return null;
  return (
    <Card className={cn(paused ? "border-warn/60" : "border-primary/50")}>
      <CardContent className="p-4 sm:p-5">
        <ClockFace rc={rc} />
        {finished ? (
          <div className="mt-4 space-y-2">
            <p className="text-center text-sm text-warn">
              {finishSave.state === "saving"
                ? "Sending this run to the league…"
                : `${finishSave.error ?? "The save did not go through."} The run is safe on this phone — retry once you have signal.`}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {finishedRun && (
                <Button
                  size="lg"
                  onClick={() => finishSave.retry(finishedRun)}
                  disabled={finishing}
                  className="h-12 flex-1 sm:h-10 sm:min-w-28 sm:flex-none"
                >
                  <RotateCcw className="mr-1.5 h-4 w-4" />
                  {finishing ? "Saving…" : "Retry save"}
                </Button>
              )}
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    size="lg"
                    variant="ghost"
                    disabled={finishing}
                    className="h-12 w-full sm:h-10 sm:w-auto"
                  >
                    <Trash2 className="mr-1.5 h-4 w-4" /> Discard
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Discard this run?</AlertDialogTitle>
                    <AlertDialogDescription>
                      {`${currentEp?.participant.name ?? "This athlete"} ran ${formatTime(rc.elapsed)}.`}{" "}
                      Discarding throws that time away and puts them back in the queue. Nobody runs
                      the course twice, so there is no undo.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Keep it</AlertDialogCancel>
                    <AlertDialogAction onClick={cancelRun}>Discard</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button
              size="lg"
              variant={paused ? "default" : "secondary"}
              onClick={togglePause}
              className="h-12 flex-1 sm:h-10 sm:min-w-28 sm:flex-none"
            >
              {paused ? (
                <>
                  <Play className="mr-1.5 h-4 w-4" /> Resume
                </>
              ) : (
                <>
                  <Pause className="mr-1.5 h-4 w-4" /> Pause
                </>
              )}
            </Button>
            <Button
              size="lg"
              onClick={finishRun}
              disabled={finishing}
              className="h-12 flex-1 sm:h-10 sm:min-w-28 sm:flex-none"
            >
              <Flag className="mr-1.5 h-4 w-4" /> {finishing ? "Saving…" : "Finish"}
            </Button>
            <Button
              size="lg"
              variant="ghost"
              onClick={cancelRun}
              className="h-12 w-full sm:h-10 sm:w-auto"
            >
              <X className="mr-1.5 h-4 w-4" /> Cancel
            </Button>
          </div>
        )}

        <SplitStrip runConsole={rc} />

        {run.penalties.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-1 text-xs font-semibold text-muted-foreground">Penalties</h3>
            <ul className="space-y-1 text-sm">
              {run.penalties.map((p) => (
                <li key={p.clientKey} className="flex justify-between rounded bg-warn/10 px-2 py-1">
                  <span>{p.reason ?? "Penalty"}</span>
                  <span className="text-warn tabular">+{formatTime(p.penalty_ms)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ClockFace({ rc }: { rc: ReturnType<typeof useRunConsole> }) {
  const { elapsed, paused, finished, currentEp, statusLabel } = rc;
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex items-center gap-3">
        <ParticipantAvatar
          name={currentEp?.participant.name ?? "?"}
          photoUrl={currentEp?.participant.profile_image_url ?? null}
          size={64}
        />
        <div>
          <div
            className={cn(
              "text-xs font-semibold",
              finished ? "text-warn" : "text-muted-foreground",
            )}
          >
            {statusLabel}
          </div>
          <div className="font-display text-2xl font-black uppercase leading-tight">
            {currentEp?.participant.name ?? "—"}
          </div>
        </div>
      </div>
      <BigTimer runningSinceMs={elapsed} paused={paused || finished} />
    </div>
  );
}
