import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuthUser } from "@/hooks/use-account";
import { useSecretActor } from "@/hooks/use-daily-secret";
import { useEnsureGuestSession } from "@/hooks/use-guest-session";
import { useAccountSyncState } from "@/lib/account-sync-state";
import { checkInToParty } from "@/lib/party.functions";
import { mySecretsKey, packStatusKey, partyCheckInKey, readAfresh } from "@/lib/query-keys";

/**
 * Puts whoever holds this phone on the party's list, by themselves, as soon as the page knows who
 * that is.
 *
 * A query although it writes, because asking twice changes nothing and because it has to follow the
 * person: a guest who signs in on this page is asked about again under their name.
 */
export function usePartyCheckIn(pass: string | undefined) {
  const qc = useQueryClient();
  const checkInFn = useServerFn(checkInToParty);
  const { user, loading } = useAuthUser();
  const sync = useAccountSyncState();
  // Somebody signed in whose player has not reached this phone yet. Checking in now would put a
  // guest on the list who is gone a second later.
  const settling = loading || sync.status === "syncing" || (!!user && sync.userId !== user.id);
  const session = useEnsureGuestSession(!!pass && !settling);
  const actor = useSecretActor();

  const answer = useQuery({
    queryKey: partyCheckInKey(actor, pass),
    queryFn: async () => {
      const res = await checkInFn({ data: { pass: pass! } });
      // What today's pack holds, and whether it is shut, has just changed for them.
      if (res.ok) await readAfresh(qc, packStatusKey(actor));
      if (res.ok && res.lateCardIds.length > 0) await readAfresh(qc, mySecretsKey(actor));
      return res;
    },
    enabled: !!pass && !!actor && !settling,
    refetchOnWindowFocus: false,
  });

  return {
    actor,
    answer: settling ? undefined : answer.data,
    failed: !settling && !answer.data && (answer.isError || (!actor && session.failed)),
    retry: () => (actor ? void answer.refetch() : session.retry()),
  };
}
