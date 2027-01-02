import { getRequestHeader } from "@tanstack/react-start/server";
import { adminDb } from "./admin-db.server";
import { activeEventId } from "./active-event.server";
import { noStore } from "./no-store.server";
import { verifyAdminToken } from "./session.server";
import { TOKEN_HEADERS } from "./token-format";

// Opening the menu must never mint an admin session or undo Lock. Check
// account access even on a fresh handset that hasn't visited /admin yet.
export async function canOpenAdmin() {
  noStore();
  const event = await activeEventId();
  if (!event) return false;
  const claim = verifyAdminToken(getRequestHeader(TOKEN_HEADERS.admin));
  if (claim?.eventId === event && !claim.userId) return true;
  const bearer = getRequestHeader("authorization")?.match(/^Bearer (\S+)$/iu)?.[1];
  if (!bearer) return false;
  const db = await adminDb();
  const account = await db.auth.getUser(bearer);
  if (account.error) return false;
  const { data, error } = await db
    .from("admin_accounts")
    .select("user_id")
    .eq("user_id", account.data.user.id)
    .maybeSingle();
  return !error && Boolean(data);
}
