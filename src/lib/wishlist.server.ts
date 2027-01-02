import { nudge } from "./send-nudge";
import { getRequest } from "@tanstack/react-start/server";
import { adminDb } from "./admin-db.server";
import { wishOutput, type WishInput } from "./wishlist";
import { memberTokenIssuedAt } from "./session.server";

// Narrow extension until the next Supabase generation. Keep both the
// credentials and the untrusted RPC response on the server.
type WishDb = {
  rpc(
    name: "wishlist_request",
    args: { _me: string; _issued: string; _request: WishInput; _account: string | null },
  ): PromiseLike<{ data: unknown; error: unknown }>;
};

export async function runWishlist(
  session: { participantId: string; expiresAt: number },
  input: WishInput,
) {
  const req = getRequest();
  const origin = req.headers.get("origin");
  if (
    (origin !== null && origin !== new URL(req.url).origin) ||
    req.headers.get("sec-fetch-site") === "cross-site"
  )
    throw new Error("Invalid wishlist request");
  try {
    const db = await adminDb();
    const bearer = req.headers.get("authorization")?.match(/^Bearer (\S+)$/iu)?.[1];
    // A replaced account cannot use its old member pass after renewal.
    const user = bearer ? (await db.auth.getUser(bearer)).data.user : null;
    if (bearer && !user) return null;
    const { data, error } = await (db as unknown as WishDb).rpc("wishlist_request", {
      _me: session.participantId,
      _issued: new Date(memberTokenIssuedAt(session.expiresAt)).toISOString(),
      _account: user?.id ?? null,
      _request: input,
    });
    if (!error) {
      const result = wishOutput[input.action].nullable().parse(data);
      if (input.action === "send" && result && "retry" in result && !result.retry)
        await nudge(input.recipientId);
      return result;
    }
  } catch {
    // Neither PostgREST errors nor Zod issues belong in client or worker logs.
  }
  throw new Error("Wishlist unavailable");
}
