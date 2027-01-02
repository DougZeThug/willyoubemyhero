import { useEffect, useId, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Page, Story } from "@/lib/community";
import type { useCommunity } from "./use-community";

export type CommunityRequest = ReturnType<typeof useCommunity>["request"];

const privateRead = {
  gcTime: 0,
  retry: false,
  staleTime: 0,
  refetchInterval: 45_000,
  refetchOnWindowFocus: "always",
} as const;

// Time the oldest page from the start of the request. Appending a page or
// replacing one reaction must never renew the lease on the rest of the list.
function useExpired(start: number | undefined) {
  const [expired, setExpired] = useState<number>();
  useEffect(() => {
    if (!start) return;
    const timer = window.setTimeout(
      () => setExpired(start),
      Math.max(0, start + 60_000 - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [start]);
  return start !== undefined && start === expired;
}

type FeedPage = Page & { start: number };

export function useHighlights(scope: string, request: CommunityRequest) {
  const visit = useId();
  const key = ["community-feed", scope, visit];
  const client = useQueryClient();
  const head = useRef<string | null>(null);
  const query = useInfiniteQuery({
    ...privateRead,
    queryKey: key,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }): Promise<FeedPage> => {
      const start = Date.now();
      const page = await request(
        pageParam
          ? { action: "list", cursor: pageParam }
          : { action: "list", head: head.current ?? undefined },
        signal,
      );
      if (signal.aborted || !page || Date.now() - start >= 60_000) throw new Error("Unavailable");
      if (!pageParam) head.current = page.head;
      return { ...page, start };
    },
    getNextPageParam: (page) => page.next,
  });
  const first = query.data?.pages[0];
  const expired = useExpired(first?.start);

  function restart() {
    head.current = null;
    void client.resetQueries({ queryKey: key, exact: true });
  }

  async function reconcile(id: string, replacement: Story | null) {
    await client.cancelQueries({ queryKey: key, exact: true });
    client.setQueryData(
      key,
      (data: typeof query.data) =>
        data && {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            stories: page.stories.flatMap((story) =>
              story.key === id ? (replacement ?? []) : story,
            ),
          })),
        },
    );
    void query.refetch();
  }
  return {
    query,
    restart,
    reconcile,
    page: !expired && !query.isRefetchError && first ? first : null,
    stories:
      !expired && !query.isRefetchError ? (query.data?.pages.flatMap((p) => p.stories) ?? []) : [],
  };
}

export function useSharing(scope: string, request: CommunityRequest) {
  const visit = useId();
  const query = useQuery({
    ...privateRead,
    queryKey: ["community-sharing", scope, visit],
    queryFn: async ({ signal }) => {
      const start = Date.now();
      const result = await request({ action: "sharing" }, signal);
      if (!result || signal.aborted || Date.now() - start >= 60_000) throw new Error("Unavailable");
      return { result, start };
    },
  });
  const expired = useExpired(query.data?.start);
  return { query, sharing: expired || query.isError ? null : query.data?.result };
}

// Writes are explicit taps only. A response to a dismissed sheet cannot
// close a later one or restore its data after a phone changes hands.
export function useCommunityAction() {
  const mounted = useRef(false);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function submit<T>(
    send: () => Promise<T>,
    settle: (result: T) => void,
    failure: string,
    recover?: () => void,
  ) {
    if (busy.current) return;
    busy.current = true;
    setError("");
    setPending(true);
    try {
      const result = await send();
      if (mounted.current) settle(result);
    } catch {
      if (mounted.current) {
        setError(failure);
        recover?.();
      }
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }
  return { pending, error, setError, submit };
}
