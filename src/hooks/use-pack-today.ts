import { useEffect } from "react";
import { usePackProgress } from "@/hooks/use-pack-progress";
import { usePackStatus } from "@/hooks/use-pack-status";
import { leagueDay } from "@/lib/league-day";
import { packResetAt, packStep } from "@/lib/pack";

/**
 * Today's pack for a screen that points at it and is not it: the row on this phone, the
 * server's answer, and what the two come to.
 */
export function usePackToday(actor: string | null) {
  const status = usePackStatus(actor);
  const progress = usePackProgress();
  const today = leagueDay(new Date(progress.now));

  // The row rolls over at the league's midnight by itself and the answer does not: a vault
  // left open overnight would go on calling the new pack spent.
  const { data, isFetching, refetch } = status;
  const day = data?.day ?? null;
  const old = day !== null && day !== today;
  useEffect(() => {
    if (old) void refetch();
  }, [old, today, refetch]);

  return {
    status: data,
    progress,
    step: packStep({ progress, status: data, asking: isFetching && (!data || old), today }),
    // The server's reset is the league's midnight, which is the clock the pack rolls over on;
    // the device's own is only the fallback for a phone the server has not answered yet.
    nextPackAt: packResetAt(old ? null : data?.resetsAt, progress.now),
  };
}
