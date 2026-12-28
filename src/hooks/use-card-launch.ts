import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getCardLaunch } from "@/lib/card-launch.functions";
import { cardLaunchKey } from "@/lib/query-keys";

/** What is planned for the next launch. For the admin screens, which are the only ones it answers. */
export function useCardLaunch() {
  const fn = useServerFn(getCardLaunch);
  return useQuery({ queryKey: cardLaunchKey(), queryFn: () => fn(), staleTime: 60_000 });
}
