import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useAuthUser } from "./use-account";
import { useDocumentVisible } from "./use-document-visible";
import { useIsOnline } from "./use-online";
import { useAccountSyncState } from "@/lib/account-sync-state";
import { getMemberToken, useMemberSession, type MemberSession } from "@/lib/member-token";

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

export function usePrivateSession(generation: (session: MemberSession) => number) {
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
