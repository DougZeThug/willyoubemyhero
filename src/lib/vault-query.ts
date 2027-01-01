import type { QueryClient } from "@tanstack/react-query";
import { getActiveEvent, getEventBundle } from "./event.functions";
import { activeEventKey, eventBundleKey } from "./query-keys";

/** Only public roster data belongs in the initial document, never collection or account reads. */
export async function loadVaultQueries(queryClient: QueryClient) {
  const event = await queryClient.ensureQueryData({
    queryKey: activeEventKey(),
    queryFn: () => getActiveEvent(),
    staleTime: 60_000,
  });
  if (!event) return;
  await queryClient.ensureQueryData({
    queryKey: eventBundleKey(event.id),
    queryFn: () => getEventBundle({ data: { eventId: event.id } }),
    staleTime: 3_000,
  });
}

export function dehydrateVaultQueries(queryClient: QueryClient) {
  // Explicit DTOs rather than Query's unknown data: the router must be able to
  // prove these are serializable, and no other cached query may cross this boundary.
  const eventState = queryClient.getQueryState(activeEventKey());
  const event =
    queryClient.getQueryData<Awaited<ReturnType<typeof getActiveEvent>>>(activeEventKey());
  return {
    activeEvent:
      // A failed public read also returns null. Leave it unseeded so the
      // browser can retry, rather than caching an absent event for a minute.
      eventState?.status === "success" && event
        ? { data: event, updatedAt: eventState.dataUpdatedAt }
        : null,
    bundles: queryClient
      .getQueryCache()
      .findAll({ queryKey: [eventBundleKey(null)[0]] })
      .flatMap((query) => {
        const eventId = query.queryKey[1];
        if (
          query.queryKey.length !== 2 ||
          typeof eventId !== "string" ||
          query.state.status !== "success"
        )
          return [];
        const data = queryClient.getQueryData<Awaited<ReturnType<typeof getEventBundle>>>(
          eventBundleKey(eventId),
        );
        return data ? [{ eventId, data, updatedAt: query.state.dataUpdatedAt }] : [];
      }),
  };
}

export function hydrateVaultQueries(
  queryClient: QueryClient,
  state: ReturnType<typeof dehydrateVaultQueries>,
) {
  if (
    state.activeEvent &&
    (queryClient.getQueryState(activeEventKey())?.dataUpdatedAt ?? 0) < state.activeEvent.updatedAt
  ) {
    queryClient.setQueryData(activeEventKey(), state.activeEvent.data, {
      updatedAt: state.activeEvent.updatedAt,
    });
  }
  for (const bundle of state.bundles) {
    const key = eventBundleKey(bundle.eventId);
    if ((queryClient.getQueryState(key)?.dataUpdatedAt ?? 0) < bundle.updatedAt) {
      queryClient.setQueryData(key, bundle.data, { updatedAt: bundle.updatedAt });
    }
  }
}
