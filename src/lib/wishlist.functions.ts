import { createServerFn } from "@tanstack/react-start";
import { requireMemberSession } from "./require-auth.server";
import { noStore } from "./no-store.server";
import { runWishlist } from "./wishlist.server";
import { wishInput } from "./wishlist";

export const wishlistRequest = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const parsed = wishInput.safeParse(input);
    if (!parsed.success || parsed.data.action === "read")
      throw new Error("Invalid wishlist request");
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const session = await requireMemberSession();
    noStore();
    return runWishlist(session, data);
  });

// Reads are separate from commands so a visit cannot request a mutation.
// Both are member-only POSTs to keep private data out of caches and URLs.
export const getWishlistState = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const parsed = wishInput.safeParse(input);
    if (!parsed.success || parsed.data.action !== "read")
      throw new Error("Invalid wishlist request");
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const session = await requireMemberSession();
    noStore();
    return runWishlist(session, data);
  });
