import type { CSSProperties } from "react";
import { STREAK_MILESTONES, ribbonAt, rungAway } from "@/lib/streaks";
import type { StreakStatus } from "@/lib/streaks.functions";

/**
 * The five streak rewards as one ribbon, gold as far as this run has got.
 *
 * They were five medals with the same flame on them, and nothing said that one follows from the
 * other. A reward from a run that has ended since stays gold, past the end of the gold ribbon.
 */
export function StreakRibbon({
  streak,
  won,
  onOpen,
}: {
  streak: StreakStatus | undefined;
  /** The rewards reached in any run. */
  won: ReadonlySet<number>;
  onOpen: () => void;
}) {
  const run = streak && streak.current > 0 ? streak : null;
  return (
    <div className="nf-days">
      <ol style={{ "--at": ribbonAt(run?.current ?? 0) } as CSSProperties}>
        {STREAK_MILESTONES.map(({ days, label }) => {
          const waits = run?.milestones.some((m) => m.days === days && m.earned && !m.claimed);
          return (
            <li key={days} data-won={won.has(days) ? "" : undefined}>
              <span aria-hidden className="nf-days-stop">
                {days}
              </span>
              <span className="min-w-0">
                <span className="block font-bold leading-tight">{label}</span>{" "}
                {(won.has(days) || run) && (
                  <span className="nf-days-state">
                    {waits ? "Waiting" : won.has(days) ? "Earned" : rungAway(run!, days)}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      <button type="button" className="nf-days-more" onClick={onOpen}>
        What each one pays
      </button>
    </div>
  );
}
