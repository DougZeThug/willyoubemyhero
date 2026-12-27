import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { canTypeFlights, flightBetween } from "./lib/card-flight";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
    // A card opened from the vault crosses to its page and back again (card-flight.ts).
    defaultViewTransition: canTypeFlights()
      ? {
          types: ({ fromLocation, toLocation }) =>
            flightBetween(fromLocation?.pathname, toLocation.pathname),
        }
      : undefined,
  });

  return router;
};
