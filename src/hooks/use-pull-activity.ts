import { useEffect, useId, useRef, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuthUser } from "./use-account";
import { useDocumentVisible } from "./use-document-visible";
import { useMemberQuery } from "./use-member-query";
import { isOnlineNow, useIsOnline } from "./use-online";
import { useAccountSyncState } from "@/lib/account-sync-state";
import { getMemberToken, memberTokenParticipant, useMemberSession } from "@/lib/member-token";
import { acknowledgePulls, getPullHistory, getPullSummary } from "@/lib/pull-activity.functions";
import { pullActivityKey, pullHistoryKey, pullSummaryKey, readAfresh } from "@/lib/query-keys";

/** Check the same storage as the middleware, even between a storage event and a render. */
export function stillReading(member: string | null): member is string {
  return Boolean(member) && isOnlineNow() && memberTokenParticipant(getMemberToken()) === member;
}

function usePullMember() {
  const session = useMemberSession();
  const sync = useAccountSyncState();
  const account = useAuthUser();
  const online = useIsOnline();
  // The regular device snapshot checks once an hour. Cover the exact expiry too.
  const until = session?.expiresAt;
  useEffect(() => {
    if (!until) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    function schedule(expiry: number) {
      const left = expiry - Date.now();
      if (left < 0) getMemberToken();
      else timer = setTimeout(() => schedule(expiry), Math.min(2_000_000_000, left + 1));
    }
    schedule(until);
    return () => clearTimeout(timer);
  }, [until]);
  if (account.loading || !online || !session) return null;
  if (
    account.user
      ? sync.status !== "ready" || sync.userId !== account.user.id
      : sync.status !== "idle"
  )
    return null;
  return session.participantId;
}

export const privateRead = {
  gcTime: 0,
  staleTime: 0,
  refetchOnWindowFocus: "always",
  refetchOnReconnect: "always",
} as const;

/** TanStack listens to visibility changes. A second window can take focus without hiding this one. */
export function usePullBadge() {
  const { newPull, member } = usePullActivity();
  const qc = useQueryClient();
  useEffect(() => {
    if (!member) return undefined;
    const refresh = async () => {
      if (stillReading(member))
        await qc.invalidateQueries({ queryKey: pullActivityKey(member) }, { cancelRefetch: false });
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [member, qc]);
  return newPull;
}

export function usePullActivity() {
  const member = usePullMember();
  const read = useServerFn(getPullSummary);
  const query = useMemberQuery({
    queryKey: pullSummaryKey(member),
    enabled: Boolean(member),
    ...privateRead,
    queryFn: async () => {
      if (!stillReading(member)) return null;
      const answer = await read();
      return stillReading(member) ? answer : null;
    },
  });
  const summary = member && !query.isError ? query.data : null;
  const newPull = Boolean(summary?.eligible && summary.indicator && summary.unread);
  return {
    member,
    summary,
    newPull,
    pending: Boolean(member) && query.isPending,
    refreshing: query.isFetching,
    failed: Boolean(member) && query.isError,
    retry: () => query.refetch(),
  };
}

export type PullActivity = ReturnType<typeof usePullActivity>;

export function usePullHistory(member: string, enabled: boolean) {
  const visit = useId();
  const read = useServerFn(getPullHistory);
  // Refresh the pages already on screen, without jumping to a pack that just landed.
  const head = useRef<string | null>(null);
  const qc = useQueryClient();
  const queryKey = pullHistoryKey(member, visit);
  const query = useInfiniteQuery({
    queryKey,
    enabled,
    ...privateRead,
    retry: false,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      if (!stillReading(member)) throw new Error("Session changed");
      const page = await read({
        data: pageParam ? { cursor: pageParam } : { head: head.current ?? undefined },
      });
      if (signal.aborted || !stillReading(member)) throw new Error("Session changed");
      if (!pageParam) head.current = page.moments[0]?.key ?? null;
      return page;
    },
    getNextPageParam: (page) => page.next,
  });
  // A removed receipt can invalidate the anchor. Only an explicit retry starts over.
  function restart() {
    head.current = null;
    return qc.resetQueries({ queryKey, exact: true });
  }
  return { query, restart };
}

/** Only a row actually entering the viewport earns a receipt. Never mark a whole page on fetch. */
export function useSeenPull(member: string, key: string, enabled: boolean) {
  const visible = useDocumentVisible();
  const row = useRef<HTMLElement>(null);
  const sent = useRef(false);
  const mark = useServerFn(acknowledgePulls);
  const qc = useQueryClient();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = row.current;
    if (
      !enabled ||
      !visible ||
      failed ||
      sent.current ||
      !el ||
      typeof IntersectionObserver === "undefined"
    )
      return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting && entry.intersectionRect.height > 0))
        return;
      if (!el.isConnected || document.hidden || sent.current || !stillReading(member)) return;
      observer.disconnect();
      sent.current = true;
      mark({ data: { keys: [key] } })
        .then(async () => {
          if (stillReading(member)) await readAfresh(qc, pullSummaryKey(member));
        })
        .catch(() => {
          sent.current = false;
          if (stillReading(member)) setFailed(true);
        });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [member, key, enabled, visible, failed, mark, qc]);
  return { row, failed, retry: () => setFailed(false) };
}
