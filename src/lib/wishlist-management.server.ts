import { getRequest } from "@tanstack/react-start/server";
import { adminDb } from "./admin-db.server";
import { activeEventId } from "./active-event.server";
import { requireNamedAdmin } from "./require-auth.server";
import { verifyAdminToken } from "./session.server";
import { TOKEN_HEADERS } from "./token-format";
import { noStore } from "./no-store.server";
import type { ManagementCommand } from "./wishlist-management";

type ManagementDb = {
  rpc(
    name: "manage_wishlist",
    args: { _admin: string; _event: string; _request: ManagementCommand | { action: "read" } },
  ): PromiseLike<{ data: unknown; error: unknown }>;
};

// An account-bound admin token can survive signing out. The current bearer
// and the signed admin claim must still identify the same person.
export async function runManagement(command: ManagementCommand | { action: "read" }) {
  noStore();
  const request = getRequest();
  const bearer = request.headers.get("authorization")?.match(/^Bearer (\S+)$/iu)?.[1];
  const claim = verifyAdminToken(request.headers.get(TOKEN_HEADERS.admin));
  if (
    !claim?.userId ||
    !bearer ||
    request.headers.get("origin") !== new URL(request.url).origin ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    return null;
  try {
    const event = await activeEventId();
    if (!event || event !== claim.eventId) return null;
    await requireNamedAdmin(event);
    const db = await adminDb();
    const account = await db.auth.getUser(bearer);
    if (account.error || account.data.user.id !== claim.userId) return null;
    const { data, error } = await (db as unknown as ManagementDb).rpc("manage_wishlist", {
      _event: event,
      _admin: claim.userId,
      _request: command,
    });
    if (error) throw new Error();
    return data;
  } catch {
    throw new Error("Could not verify feature settings");
  }
}
