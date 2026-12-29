import { useId } from "react";
import { Link } from "@tanstack/react-router";
import { offlineReason } from "@/hooks/use-online";
import {
  STREAK_RESET_MILESTONE,
  STREAK_RESET_NOTE,
  rewardLine,
  rewardName,
  waitingLine,
  type StreakMilestoneStatus,
} from "@/lib/streaks";
import { throughDoor } from "@/lib/way-out";

/**
 * The claim control for an earned streak rung: the button when this device can
 * claim, the way to an account when it cannot. Beside it what it pays, because "day 3" is
 * when it was earned and not what the card is. And what is behind it: how many more are
 * waiting, or that this one starts the run over.
 *
 * Nothing waiting leaves only the line about the last claim, if there is one: a reward that
 * was collected while its answer got lost has no button left to say it under.
 *
 * Fragment on purpose — the strip and the pack summary wrap it differently.
 * Failures read as a line, never a toast: a toast announces the reward to whoever
 * is glancing at the phone over your shoulder.
 */
export function StreakClaim({
  waiting,
  canClaim,
  claiming,
  error,
  offline,
  onClaim,
  testId,
  next,
  waitingNote = "",
}: {
  /** The rewards waiting, the next one first. See `waitingRewards`. */
  waiting: readonly StreakMilestoneStatus[];
  canClaim: boolean;
  claiming: boolean;
  error: string | null;
  offline: boolean;
  onClaim?: () => void;
  testId: string;
  /** Where signing in lands, so the person comes back to the screen they left. */
  next: "/players" | "/players/pack";
  /** Said after what is waiting. */
  waitingNote?: string;
}) {
  const paysId = useId();
  const reward = waiting[0];
  const failed = error && (
    <span className="text-meta leading-snug text-muted-foreground">{error}</span>
  );
  if (!reward) return failed;
  const pays = (
    <b id={paysId} className="font-semibold text-foreground">
      {rewardLine(reward)}
    </b>
  );

  if (canClaim) {
    // The reset is said before the tap that causes it, and it is always the last one waiting.
    const note =
      reward.days === STREAK_RESET_MILESTONE
        ? STREAK_RESET_NOTE
        : waiting.length > 1
          ? `${waiting.length - 1} more after this one.`
          : null;
    return (
      <>
        <button
          type="button"
          onClick={onClaim}
          disabled={claiming || offline}
          // Not over the reason it can't be pressed: an element has one description.
          aria-describedby={offline ? undefined : paysId}
          {...offlineReason(offline)}
          className="nf-btn nf-btn-alt nf-btn-sm disabled:opacity-55"
          data-testid={testId}
        >
          {claiming ? "Opening…" : `Claim ${rewardName(reward)}`}
        </button>
        <span className="min-w-0 flex-1 basis-24 text-meta leading-snug text-muted-foreground">
          {pays} {note}
        </span>
        {failed}
      </>
    );
  }
  return (
    <>
      <Link
        to="/auth"
        state={throughDoor}
        search={{ mode: "signup", next }}
        aria-describedby={paysId}
        className="nf-btn nf-btn-alt nf-btn-sm"
      >
        Sign in to claim
      </Link>
      {/* Deliberately not "claim your player": thirteen people are on the roster
          and everyone else is here to watch. An account is something anybody can
          have, and it is what keeps the card. */}
      <span className="text-meta leading-snug text-muted-foreground">
        {pays} {waitingLine(waiting)}
        {waitingNote}
      </span>
    </>
  );
}
