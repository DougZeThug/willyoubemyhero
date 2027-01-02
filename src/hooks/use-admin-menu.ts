import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuthUser } from "./use-account";
import { useActiveEvent } from "./use-active-event";
import { isHeldByAnotherAccount } from "./use-event-admin";
import { useAdminSession } from "@/lib/admin-token";
import { getAdminMenuAccess } from "@/lib/admin-menu.functions";

export function useAdminMenu() {
  const access = useServerFn(getAdminMenuAccess);
  const { user, loading } = useAuthUser();
  const admin = useAdminSession();
  const event = useActiveEvent().data;
  const unlocked = Boolean(
    event?.id && admin?.eventId === event.id && !isHeldByAnotherAccount(admin, user?.id),
  );
  const enabled = !loading && Boolean(event?.id && (user || unlocked));
  const result = useQuery({
    queryKey: ["admin-menu", event?.id, user?.id, unlocked],
    queryFn: ({ signal }) => access({ signal }),
    enabled,
    gcTime: 0,
    retry: false,
  });
  return enabled && result.isSuccess && result.data;
}
