import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useFreshThrough, usePrivateSession } from "./use-private-session";
import { isOnlineNow } from "./use-online";
import { getMemberToken, type MemberSession } from "@/lib/member-token";
import { communityRequest, getCommunitySummary } from "@/lib/community.functions";
import type { CommunityInput, CommunityOutput } from "@/lib/community";
import { communitySummaryKey } from "@/lib/query-keys";

export { useFreshThrough };

let serial = 0;
const generations = new WeakMap<MemberSession, number>();
function generation(session: MemberSession) {
  let id = generations.get(session);
  if (!id) generations.set(session, (id = ++serial));
  return id;
}

// Never place the key in a link, router state, storage or telemetry.
let target: { key: string; generation: number; until: number } | null = null;
export function rememberCommunityTarget(key: string | null, session: MemberSession | null) {
  target =
    key && session ? { key, generation: generation(session), until: Date.now() + 15000 } : null;
}
export function takeCommunityTarget() {
  const entry = target;
  target = null;
  return entry && entry.until > Date.now() && entry.generation === serial ? entry.key : null;
}

export function useCommunity() {
  const { active, id, session, online, waiting, blocked } = usePrivateSession(generation);
  const call = useServerFn(communityRequest);
  const readSummary = useServerFn(getCommunitySummary);
  const qc = useQueryClient();
  const request = useCallback(
    async <A extends CommunityInput>(data: A, signal?: AbortSignal) => {
      const current = () =>
        active &&
        !signal?.aborted &&
        !document.hidden &&
        isOnlineNow() &&
        getMemberToken() === active.token;
      if (!current()) throw new Error("Session changed");
      // Account lookup in start.ts is asynchronous. A replacement pass,
      // even for the same participant, cannot authorize the old tap.
      const checkedFetch: typeof fetch = (url, options) => {
        if (!current()) throw new Error("Session changed");
        return fetch(url, options);
      };
      const options = { signal, fetch: checkedFetch };
      const response =
        data.action === "summary"
          ? await readSummary({ ...options, data: { action: "summary" } })
          : await call({ ...options, data });
      if (!current()) throw new Error("Session changed");
      if (!["list", "summary", "sharing", "preview"].includes(data.action))
        qc.invalidateQueries({ queryKey: communitySummaryKey(id) });
      // The server chooses and validates the output schema by this discriminant.
      return response as CommunityOutput[A["action"]] | null;
    },
    [active, call, id, qc, readSummary],
  );
  const query = useQuery({
    queryKey: communitySummaryKey(id),
    enabled: id !== null,
    queryFn: async ({ signal }) => ({
      start: Date.now(),
      value: await request({ action: "summary" }, signal),
    }),
    gcTime: 0,
    staleTime: 10000,
    retry: false,
    refetchInterval: 45000,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  const fresh = useFreshThrough(query.data?.start ?? 0);
  const summary = active && fresh && !query.isError ? (query.data?.value ?? null) : null;
  return {
    summary,
    scope: summary ? `${id}-${summary.scope}` : null,
    pending: Boolean(
      session &&
      !blocked &&
      (waiting || (active && (query.isPending || (!fresh && query.isFetching)))),
    ),
    failed: Boolean((session && blocked) || (active && query.isError)),
    offline: !online,
    retry: () => {
      if (blocked) window.location.reload();
      else query.refetch();
    },
    request,
  };
}
