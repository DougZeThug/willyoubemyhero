import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getCardLaunch } from "@/lib/card-launch.functions";
import { cardLaunchKey } from "@/lib/query-keys";

/** What is planned for the next launch. For the admin screens, which are the only ones it answers. */
export function useCardLaunch() {
  const fn = useServerFn(getCardLaunch);
  return useQuery({
    queryKey: cardLaunchKey(),
    queryFn: () => fn(),
    staleTime: 60_000,
    // A page left open says so by itself once the cards are out. An hour at the most, because a
    // launch some weeks away is a longer wait than a browser can count.
    refetchInterval: ({ state }) => {
      const at = state.data?.goesLiveAt;
      return at ? Math.min(3_600_000, Math.max(5_000, Date.parse(at) - Date.now() + 1_000)) : false;
    },
  });
}
