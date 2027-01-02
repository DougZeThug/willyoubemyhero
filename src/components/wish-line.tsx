import { Bookmark } from "lucide-react";
import { LineLink } from "./line-row";
import type { WishState } from "@/lib/wishlist";
import { useWishlist } from "@/hooks/use-wishlist";

export function WishLine({ state, className }: { state: WishState; className?: string }) {
  const detail = state.pending
    ? "Check after your pack"
    : state.fresh
      ? "A card on your wishlist is available."
      : (state.detail ??
        (!state.live
          ? "Matching paused"
          : state.items.length
            ? `${state.items.length} of 8 saved${state.joined ? "" : " · Matching off"}`
            : "Find a card or follow a set"));
  return (
    <LineLink
      to="/players/trade"
      search={{ wishlist: 1 }}
      icon={<Bookmark className="text-violet" />}
      title="Wishlist"
      detail={detail}
      className={className}
    />
  );
}
export function PausedWishlist() {
  const { state } = useWishlist(true);
  return state && !state.live ? <WishLine state={state} /> : null;
}
