import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useWishlist, useFreshThrough } from "@/hooks/use-wishlist";
import { rememberPrint } from "@/lib/wish-focus";
import { plainClick } from "@/lib/plain-click";
export function WishInterest({
  day,
  slot,
  leave,
}: {
  day: string;
  slot: number;
  leave: () => void;
}) {
  const { state, request, id } = useWishlist(true);
  const scope = state?.live || state?.pending ? state.scope : null;
  const qc = useQueryClient();
  const result = useQuery({
    queryKey: ["wishlist", id, scope, "receipt", day],
    enabled: Boolean(scope),
    staleTime: 30000,
    refetchInterval: 45000,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      if (!scope) return null;
      const at = Date.now();
      const ref = await request({ action: "receipt", scope, day }, signal);
      if (!ref) return null;
      const interest = await request({ action: "receipt", scope, day, key: ref.key }, signal);
      if (interest) qc.invalidateQueries({ queryKey: ["wishlist", id, "state"] });
      return { interest, at };
    },
  });
  const fresh = useFreshThrough(result.data?.at ?? 0);
  const line = result.data?.interest;
  if (
    !state?.available ||
    !state.joined ||
    state.pending ||
    !scope ||
    !fresh ||
    result.isError ||
    line?.slot !== slot ||
    !line.count ||
    !line.focus
  )
    return null;
  const focus = line.focus;
  return (
    <Link
      to="/players/trade"
      search={{ wishlist: 1 }}
      className="flex min-h-11 w-full items-center text-left text-body font-bold underline"
      onClick={(e) => {
        if (plainClick(e)) {
          leave();
          rememberPrint(scope, focus);
        }
      }}
    >
      Fits {line.count} {line.count === 1 ? "collector’s wishlist" : "collectors’ wishlists"}
    </Link>
  );
}
