import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuthUser } from "./use-account";
import { useDocumentVisible } from "./use-document-visible";
import { isOnlineNow, useIsOnline } from "./use-online";
import { useAccountSyncState } from "@/lib/account-sync-state";
import { getMemberToken, useMemberSession, type MemberSession } from "@/lib/member-token";
import { getWishlistState, wishlistRequest } from "@/lib/wishlist.functions";
import type { WishInput, WishOutput } from "@/lib/wishlist";

let serial = 0;
const generations = new WeakMap<MemberSession, number>();
function generation(session: MemberSession) {
  let id = generations.get(session);
  if (!id) generations.set(session, (id = ++serial));
  return id;
}

export function useFreshThrough(timestamp: number) {
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!timestamp) return () => undefined;
      const timer = setTimeout(notify, Math.max(0, timestamp + 60000 - Date.now()));
      return () => clearTimeout(timer);
    },
    [timestamp],
  );
  return useSyncExternalStore(
    subscribe,
    () => timestamp > 0 && Date.now() - timestamp < 60000,
    () => false,
  );
}

function useWishSession() {
  const session = useMemberSession();
  const account = useAuthUser();
  const sync = useAccountSyncState();
  const online = useIsOnline();
  const visible = useDocumentVisible();
  const blocked = account.unread || sync.status === "error";
  const waiting =
    account.loading ||
    (account.user
      ? sync.status !== "ready" || sync.userId !== account.user.id
      : sync.status !== "idle");
  const active = online && visible && !waiting ? session : null;
  const id = active ? generation(active) : null;
  const until = session?.expiresAt;
  useEffect(() => {
    if (!until) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    function check(expiry: number) {
      const left = expiry - Date.now();
      if (left < 0) getMemberToken();
      else timer = setTimeout(() => check(expiry), Math.min(2_000_000_000, left + 1));
    }
    check(until);
    return () => clearTimeout(timer);
  }, [until]);
  return { active, id, session, online, waiting, blocked };
}

export function useWishlist(poll = false) {
  const { active, id, online, blocked, session } = useWishSession();
  const call = useServerFn(wishlistRequest);
  const read = useServerFn(getWishlistState);
  const qc = useQueryClient();
  const request = useCallback(
    async <A extends WishInput>(data: A, signal?: AbortSignal) => {
      function check() {
        if (
          !active ||
          blocked ||
          signal?.aborted ||
          document.hidden ||
          !isOnlineNow() ||
          getMemberToken() !== active.token
        )
          throw new Error("Session changed");
      }
      check();
      const guardedFetch: typeof fetch = (url, options) => {
        check();
        return fetch(url, options);
      };
      const result =
        data.action === "read"
          ? await read({ data, signal, fetch: guardedFetch })
          : await call({ data, signal, fetch: guardedFetch });
      check();
      if (
        ["add", "surprise", "remove", "join", "private", "hide", "undo", "seen", "send"].includes(
          data.action,
        )
      )
        await qc.invalidateQueries({ queryKey: ["wishlist", id] });
      return result as WishOutput[A["action"]] | null;
    },
    [active, blocked, call, read, id, qc],
  );
  const query = useQuery({
    queryKey: ["wishlist", id, "state"],
    enabled: Boolean(active) && !blocked,
    queryFn: async ({ signal }) => ({
      at: Date.now(),
      state: await request({ action: "read" }, signal),
    }),
    gcTime: 0,
    staleTime: 5000,
    retry: false,
    refetchInterval: (q) => (poll && q.state.data?.state ? 40000 : false),
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  const fresh = useFreshThrough(query.data?.at ?? 0);
  useEffect(() => {
    const clear = () => {
      qc.removeQueries({ queryKey: ["wishlist", id] });
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) qc.invalidateQueries({ queryKey: ["wishlist", id] });
    };
    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("pageshow", restore);
    };
  }, [qc, id]);
  const failed = query.isError || blocked;
  const state = active && fresh && !failed ? query.data?.state : null;
  return {
    state,
    failed,
    online,
    session,
    request,
    retry: () => (blocked ? window.location.reload() : query.refetch()),
    loading: query.isPending,
    suspended: !active || failed || query.isPending || !fresh,
    owner: session ? generation(session) : null,
    id,
  };
}
export type Wishes = ReturnType<typeof useWishlist>;
