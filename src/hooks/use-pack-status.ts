import { packStatusKey } from "@/lib/query-keys";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { packHeld } from "@/lib/pack";
import { getPackStatus } from "@/lib/pack.functions";

/**
 * Has today's pack been opened?
 *
 * No realtime subscription: pack_opens is deliberately absent from the realtime
 * publication, because a broadcast would tell every connected phone that
 * somebody just opened something. Window focus is refresh enough for a
 * once-a-day pack.
 */
export function usePackStatus(actorId: string | null | undefined) {
  const fn = useServerFn(getPackStatus);
  return useQuery({
    queryKey: packStatusKey(actorId),
    queryFn: () => fn(),
    // Gated on the actor, so signing in as somebody else in a garden never
    // paints the previous person's state out of the cache.
    enabled: !!actorId,
    staleTime: 60_000,
    // A pack that opens later today opens by itself, on a phone nobody has touched. The second on
    // top is for a phone whose clock runs ahead, which would ask too early and wait for a reload.
    // One that runs behind would ask minutes late, so it is never more than a minute. Nor is it
    // for a pack that is shut until somebody adds the card it promises.
    refetchInterval: ({ state }) => {
      if (!packHeld(state.data)) return false;
      const at = state.data?.opensAt;
      return at ? Math.min(60_000, Math.max(1_000, Date.parse(at) - Date.now() + 1_000)) : 60_000;
    },
  });
}
