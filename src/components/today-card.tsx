import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeftRight, ArrowRight, ChevronRight, Flame } from "lucide-react";
import { StreakClaim } from "@/components/streak-claim";
import { StreakLadder } from "@/components/streak-ladder";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { PackCardBack } from "@/components/pack-card-back";
import { PACK_FOIL_MINI } from "@/lib/brand";
import type { ImageUrlSet } from "@/lib/media";
import { earlyLine, nextPackLabel, type PackStep } from "@/lib/pack";
import type { StreakMilestoneStatus } from "@/lib/streaks";
import type { StreakStatus } from "@/lib/streaks.functions";
import { cn } from "@/lib/utils";

/** Stable identity, so a defaulted prop cannot re-render the ladder every paint. */
const NONE_WAITING: readonly StreakMilestoneStatus[] = [];

/** Today's pack, as the vault sees it. `left` only means anything while torn. */
type TodayCardPack = {
  state: "loading" | "sealed" | "torn" | "done";
  left: number;
};

/**
 * What to do right now, as a ticket.
 *
 * The screen the app opens to used to answer this weakly and expensively: the
 * pack was a button whose label never changed, `resetsAt` was fetched on every
 * load and rendered nowhere, and a reward earned yesterday sat two taps away
 * behind Pack → summary (§3, §11). This is those three answers in the space the
 * counter stack used to take.
 *
 * EVERY NUMBER ARRIVES AS A PROP, like VaultHero next door and for the same two
 * reasons: it can be rendered in a test with a bag of values, and it cannot
 * mount a second copy of the queries the page above it already holds.
 *
 * FIXED HEIGHT is the other half of the brief: the ticket is one size while it is sealed, torn
 * or still being read, and only shrinks to one quiet line once it is spent. It settles through
 * five independent query results — pack state off IndexedDB, the secret's status, the streak, the
 * milestone ladder, trade offers — and each one landing used to push the shelves down under a
 * thumb that was already reaching for a card. An empty slot costs 16–44px; a grid that jumps
 * costs a mistap.
 */
// eslint-disable-next-line complexity -- one ticket in four states; each is a word or two
export function TodayCard({
  pack,
  packWaiting,
  step,
  back = null,
  nextPackAt,
  now,
  streak,
  streakPending = false,
  waiting = NONE_WAITING,
  canClaim = false,
  claiming = false,
  claimError = null,
  offline = false,
  onClaim,
  tradeUnread = 0,
  children,
}: {
  pack: TodayCardPack;
  /** Today's pack is still sealed, and this device has an identity to open it. See `packWaiting`. */
  packWaiting: boolean;
  /**
   * What the pack is good for, once the server has been heard as well. Only the two things the
   * row on this phone cannot know are read off it here: that there is nothing to deal, and
   * that today's was opened on another phone. A ticket for either would be a lie.
   */
  step?: PackStep;
  /** The back this event's cards wear, for the stub of an opened pack. */
  back?: ImageUrlSet | null;
  /**
   * When the next pack lands, as an ISO instant, or null when nobody knows.
   *
   * `PackStatus.resetsAt` is the league's midnight in America/New_York, which is
   * the clock the pack now rolls over on everywhere — the device's own midnight
   * is only the fallback for a phone the server has not answered yet.
   */
  nextPackAt: string | null;
  /** The pack poll's clock, so the countdown re-renders with the day tick. */
  now: number;
  streak: StreakStatus | null;
  /**
   * Whether a streak answer is still coming.
   *
   * The ticket's stub is torn off once the answer is known to be zero, and its
   * width is held until then: a stub that arrived late would narrow the button
   * beside it under a thumb already on its way down.
   */
  streakPending?: boolean;
  /** The rewards waiting, the next one first. */
  waiting?: readonly StreakMilestoneStatus[];
  canClaim?: boolean;
  claiming?: boolean;
  claimError?: string | null;
  offline?: boolean;
  onClaim?: () => void;
  tradeUnread?: number;
  /**
   * What stands between the ticket and the slips: the display. A reward or an offer is heard of
   * late, and the cards must not step down under a thumb that was on its way to one.
   */
  children?: ReactNode;
}) {
  const [ladderOpen, setLadderOpen] = useState(false);
  const running = !!streak && streak.current > 0;
  // Alive but not yet extended today. `walkStreak` anchors on today or yesterday
  // and returns a dead run otherwise, so `current > 0` IS alive and `openedToday`
  // is the whole at-risk question. Not while nobody can open one: there is nothing to do yet.
  const atRisk = running && !streak.openedToday && step?.kind !== "early";
  const done = pack.state === "done";
  const early = step?.kind === "early" ? step : null;
  const none = (step?.kind === "none" || !!early) && pack.state === "sealed";
  const elsewhere = step?.kind === "spent" && step.elsewhere;
  const spent = done || none || elsewhere;

  const claim = (waiting.length > 0 || claimError) && (
    <StreakClaim
      waiting={waiting}
      canClaim={canClaim}
      claiming={claiming}
      error={claimError}
      offline={offline}
      onClaim={onClaim}
      testId="today-streak-claim"
      next="/players"
    />
  );

  return (
    <>
      <section aria-label="Today" data-testid="today-card" className="@container">
        <div className={cn("nf-ticket", spent && "nf-ticket-spent")}>
          {pack.state === "loading" ? (
            // Not "sealed" while we do not know. Painting "Open today's pack" over
            // a pack somebody is halfway through, then swapping the label under
            // their thumb, is the failure the pack screen's own `stateLoaded`
            // guard exists for.
            <p role="status" className="nf-ticket-main">
              <span className="sr-only">Checking today&apos;s pack…</span>
            </p>
          ) : none ? (
            <p className="nf-ticket-main pl-4">
              <span className="nf-ticket-says">
                <b className="nf-ticket-title">{early ? "Almost time" : "No pack today"}</b>
                <small className="block">
                  {early
                    ? earlyLine(early.opensAt)
                    : "Nothing is in the packs right now. Look again tomorrow."}
                </small>
              </span>
            </p>
          ) : (
            <Link
              to="/players/pack"
              className="nf-ticket-main"
              // What the control does, in the words it has always had. The print on the
              // ticket is a shout, and a shout is a poor thing to be read out.
              aria-label={elsewhere ? "See today's cards again" : ticketLabel(pack)}
            >
              <span className="nf-ticket-pack" aria-hidden>
                {done || elsewhere ? (
                  <span className="nf-ticket-back">
                    <PackCardBack art={back} inGrid className="rounded-[3px]" />
                  </span>
                ) : (
                  <img src={PACK_FOIL_MINI} width={180} height={270} alt="" draggable={false} />
                )}
              </span>
              <span className="nf-ticket-says">
                <b className="nf-ticket-title">
                  {elsewhere ? "Already opened" : ticketTitle(pack)}
                </b>
                <small className="block">
                  {done || elsewhere
                    ? nextPackLabel(nextPackAt, now)
                    : pack.state === "torn"
                      ? `${pack.left} ${pack.left === 1 ? "card" : "cards"} left`
                      : (step?.kind === "open" && step.title) || "Ready to open"}
                </small>
              </span>
              <span className="nf-ticket-go" aria-hidden>
                <ArrowRight className="h-[18px] w-[18px]" strokeWidth={2.4} />
                {/* The foil's own mint, and generic on purpose: "unopened" is the news,
                    and whether a secret is in there is the pack's to break. */}
                {packWaiting && <i data-testid="pack-waiting-dot" className="nf-ticket-dot" />}
              </span>
            </Link>
          )}

          {(running || streakPending) && (
            <div data-testid="streak-slot" className="nf-ticket-stub">
              {running && (
                <button
                  type="button"
                  onClick={() => setLadderOpen(true)}
                  aria-haspopup="dialog"
                  aria-label={`Day ${streak.current} of your streak${atRisk ? ". Keep it alive" : ""}. See the rewards`}
                >
                  <Flame
                    aria-hidden
                    data-testid="streak-flame"
                    className={cn("h-[18px] w-[18px]", streak.openedToday && "streak-flame-pulse")}
                  />
                  <b>
                    {streak.current} {streak.current === 1 ? "day" : "days"}
                  </b>
                  {/* The at-risk state in words and not only as a flame that stopped: a
                      run that ended yesterday is alive and one missed evening from gone. */}
                  <small>{atRisk ? "Keep it alive" : "Streak"}</small>
                </button>
              )}
            </div>
          )}
        </div>

        {running && (
          <Drawer open={ladderOpen} onOpenChange={setLadderOpen} shouldScaleBackground={false}>
            <DrawerContent className="max-h-[90dvh]">
              <DrawerHeader>
                <DrawerTitle>Your streak</DrawerTitle>
                <DrawerDescription>One pack a day, and what the run pays.</DrawerDescription>
              </DrawerHeader>
              <div className="overflow-y-auto px-5 pb-6">
                <StreakLadder streak={streak} waiting={waiting} claim={claim} />
              </div>
            </DrawerContent>
          </Drawer>
        )}
      </section>

      {children}

      {claim && <div className="nf-slip">{claim}</div>}

      {/* Only when there is something to answer. The Trade tab carries the same news
          permanently, but its dot is easy to miss under a thumb on the screen you are
          already looking at. */}
      {tradeUnread > 0 && (
        <Link to="/players/trade" className="nf-slip hover:text-primary">
          <ArrowLeftRight aria-hidden className="h-[18px] w-[18px] text-mint" />
          <span className="flex-1 font-semibold">Offer waiting</span>
          <span className="text-label text-muted-foreground">Review it</span>
          <ChevronRight aria-hidden className="h-4 w-4 text-muted-foreground" />
        </Link>
      )}
    </>
  );
}

function ticketTitle(pack: TodayCardPack): string {
  if (pack.state === "done") return "View recap";
  return pack.state === "torn" ? "Finish pack" : "Daily pack";
}

/** Singular at one, like every count here. */
function ticketLabel(pack: TodayCardPack): string {
  if (pack.state === "done") return "View today's recap";
  if (pack.state !== "torn") return "Open today's pack";
  return `Finish your pack · ${pack.left} ${pack.left === 1 ? "card" : "cards"} left`;
}
