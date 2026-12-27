import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { LevelPips } from "@/components/level-pips";
import { StreakFlame } from "@/components/streak-flame";
import { formatDay } from "@/lib/format";
import { secretTierStyle } from "@/lib/secret-rarity";
import {
  STREAK_MILESTONES,
  STREAK_RESET_MILESTONE,
  STREAK_RESET_NOTE,
  nextMilestone,
  nextMilestoneLine,
  rungAway,
  streakClaimNeeds,
  streakState,
  waitingLine,
  waitingRewards,
  type StreakMilestoneStatus,
} from "@/lib/streaks";
import type { StreakHistoryEntry, StreakStatus } from "@/lib/streaks.functions";
import { cn } from "@/lib/utils";

/** The streak's own colour, as the Today card and the flame use it. */
const AMBER = "oklch(0.82 0.19 85)";

/**
 * The whole ladder, and what it has paid.
 *
 * The Today card's strip says the same rungs in the height of one control,
 * because home has one job and it is not teaching. This is the long form: what
 * each rung is worth, which ones are behind you, and the cards the ones behind
 * you handed over. §11 asked for both and the strip was only half of it.
 *
 * Deliberately READ-ONLY. Claiming lives on the Today card and on the pack
 * summary — the two screens where the run was actually extended — and a third
 * button here would be a third place for a once-a-run action to half-happen. A
 * claimable rung gets a line pointing home instead.
 */
export function StreakLadder({
  streak,
  history,
  historyLoading = false,
  waiting: offered,
  claim,
}: {
  streak: StreakStatus | undefined;
  /** Left out where the ladder is a glance and not the record: no history is drawn. */
  history?: readonly StreakHistoryEntry[];
  historyLoading?: boolean;
  /**
   * What the control beside this offers, next one first. Left out where there is no control:
   * the answer itself says it then. The two differ for the moment between a claim and the
   * answer that knows about it, and this must not still call that reward waiting.
   */
  waiting?: readonly StreakMilestoneStatus[];
  /** The control that cashes the waiting rung, on the screen that has one. */
  claim?: ReactNode;
}) {
  // Nothing at zero, on the same rule the flame and the pack summary keep: a
  // ladder shown to somebody who has never opened a pack is a list of things
  // they have not done.
  if (!streak || streak.current <= 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Open a pack to start a streak. Three days in a row pays a bonus secret.
      </p>
    );
  }

  const waiting = offered ?? waitingRewards(streak.milestones);
  const claimable = waiting[0] ?? null;
  const next = nextMilestone(streak.current);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <StreakFlame streak={streak} compact className="shrink-0" />
        <span className="text-badge font-semibold" style={{ color: AMBER }}>
          Day {streak.current}
        </span>
        <span className="text-sm text-muted-foreground">{streakState(streak)}</span>
      </div>
      {/* Above the rungs, because it is the one of them there is something to do about. Not
          over a reward that is waiting already, which has its own line and button below. */}
      {!claimable && (
        <p className="mt-1 text-pretty text-sm font-semibold">
          {nextMilestoneLine(streak, streakClaimNeeds(streak))}
        </p>
      )}

      <ol className="mt-3 space-y-1">
        {STREAK_MILESTONES.map((m) => {
          const status = streak.milestones.find((s) => s.days === m.days);
          const earned = status?.earned ?? streak.current >= m.days;
          const waits = waiting.some((w) => w.days === m.days);
          const note = waits ? rungNote(m.days, waiting, streak.canClaim) : null;
          const claimed = status?.claimed || (status?.earned && !waits) || false;
          return (
            <li
              key={m.days}
              className="flex min-h-11 items-center gap-3 rounded-lg px-2 py-1.5"
              style={
                earned
                  ? { background: `color-mix(in oklab, ${AMBER} 12%, transparent)` }
                  : undefined
              }
            >
              <span
                aria-hidden
                className={cn(
                  "flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-1 text-meta font-bold tabular-nums",
                  earned ? "text-background" : "border text-muted-foreground",
                )}
                style={
                  earned
                    ? { background: AMBER }
                    : { borderColor: `color-mix(in oklab, ${AMBER} 35%, transparent)` }
                }
              >
                {m.days}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-badge font-semibold">{m.label}</span>
                <span className="block text-meta text-muted-foreground">{m.blurb}</span>
                {note && <span className="block text-meta text-muted-foreground">{note}</span>}
              </span>
              {/* The state in words, never the colour alone. "Claimed" beats
                  "reached" where both are true: it is the later fact. */}
              <span
                className={cn(
                  "shrink-0 text-meta text-muted-foreground",
                  m === next && "font-semibold",
                )}
                style={m === next ? { color: AMBER } : undefined}
              >
                {claimed ? "Claimed" : earned ? "Waiting" : rungAway(streak, m.days)}
                {earned && (
                  <span className="sr-only">
                    {claimed
                      ? ` — ${m.label} claimed`
                      : ` — ${m.label} reached and not yet claimed`}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>

      {/* The control says what is waiting in its own words, so the line is only for the
          screen that has none. */}
      {claim ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">{claim}</div>
      ) : (
        claimable && (
          <div className="mt-2">
            <p className="text-sm text-muted-foreground">
              {waitingLine(waiting)}
              {claimable.days === STREAK_RESET_MILESTONE && ` ${STREAK_RESET_NOTE}`}
            </p>
            {/* A button rather than a word in the sentence: it is a thing to tap,
                and an inline link is a 20px target on the one screen whose whole
                point is that a setting can be found and used. */}
            <Link to="/players" className="nf-btn nf-btn-alt nf-btn-sm mt-2 inline-flex">
              Claim it on the vault
            </Link>
          </div>
        )
      )}

      {history && <StreakHistory entries={history} loading={historyLoading} />}
    </div>
  );
}

/**
 * What "Waiting" is waiting for, on the rung itself.
 *
 * The missing account is real, and it was two sections up under ACCOUNT, which is not where
 * somebody reading a rung is looking (§23 F12). Only on the rung that is next to be cashed:
 * one reason, once. And the biggest one says why it is not the one on the button.
 *
 * Under the label rather than in the state word, which is shrink-0 and would squeeze the
 * label rather than wrap.
 */
function rungNote(
  days: number,
  waiting: readonly StreakMilestoneStatus[],
  canClaim: boolean,
): string | null {
  if (days === waiting[0]?.days) return canClaim ? null : "An account is what claims it.";
  return days === STREAK_RESET_MILESTONE
    ? "Collected last, because it starts your streak over."
    : null;
}

/**
 * What the rungs actually paid.
 *
 * Every run, not just this one — the whole point is that a streak you broke in
 * July still handed you a card, and `getStreakStatus` cannot say so because its
 * flags reset with the run.
 *
 * Rendered as names and level pips rather than cards: the cards live in the
 * vault, and a shelf of them here would be a second collection screen.
 */
function StreakHistory({
  entries,
  loading,
}: {
  entries: readonly StreakHistoryEntry[];
  loading: boolean;
}) {
  if (loading) {
    return <p className="mt-4 text-meta text-muted-foreground">Reading your rewards…</p>;
  }
  if (entries.length === 0) return null;

  return (
    <div className="mt-4">
      <h3 className="text-badge font-semibold text-primary">What you claimed</h3>
      <ul className="mt-2 space-y-1">
        {entries.map((e) => (
          <li
            key={`${e.streakStartedOn}-${e.milestone}`}
            className="flex min-h-11 items-center gap-3 border-b border-white/5 py-1.5 last:border-0"
          >
            <span className="w-20 shrink-0 text-meta text-muted-foreground">
              {formatDay(e.claimedOn)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">
                {/* A rung the commissioner has since retired still has a number,
                    which is the one thing about it that was ever persisted. */}
                {e.label ?? `${e.milestone} days`}
              </span>
              {e.card && (
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-meta text-muted-foreground">{e.card.name}</span>
                  <LevelPips tier={e.card.tier} />
                  <span
                    className="text-meta"
                    style={{ color: secretTierStyle(e.card.tier).accent }}
                  >
                    {secretTierStyle(e.card.tier).label}
                  </span>
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
