import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { canTypeFlights, flightBetween } from "./lib/card-flight";
import { routeTree } from "./routeTree.gen";
import { dehydrateVaultQueries, hydrateVaultQueries } from "./lib/vault-query";

export const getRouter = () => {
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    // Carry only the loader's public reads across SSR so the browser does not
    // repeat the event -> roster waterfall after downloading the route code.
    dehydrate: () => ({ publicVault: dehydrateVaultQueries(queryClient) }),
    hydrate: ({ publicVault }) => {
      hydrateVaultQueries(queryClient, publicVault);
    },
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
