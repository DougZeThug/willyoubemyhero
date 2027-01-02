import { getRequest } from "@tanstack/react-start/server";
import { adminDb } from "./admin-db.server";
import { communityOutput, type CommunityInput } from "./community";
import { memberTokenIssuedAt } from "./session.server";

// Narrow extension until the next Supabase generation. Keep both the
// credentials and the untrusted RPC response on the server.
type CommunityDb = {
  rpc(
    name: "community_request",
    args: { _me: string; _issued: string; _request: CommunityInput; _account: string | null },
  ): PromiseLike<{ data: unknown; error: unknown }>;
};

export async function runCommunityRequest(
  session: { participantId: string; expiresAt: number },
  input: CommunityInput,
) {
  const req = getRequest();
  const origin = req.headers.get("origin");
  if (
    (origin !== null && origin !== new URL(req.url).origin) ||
    req.headers.get("sec-fetch-site") === "cross-site"
  )
    throw new Error("Invalid community request");
  try {
    const db = await adminDb();
    const bearer = req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    // A replaced account cannot use its old member pass after renewal.
    const user = bearer ? (await db.auth.getUser(bearer)).data.user : null;
    if (bearer && !user) return null;
    const { data, error } = await (db as unknown as CommunityDb).rpc("community_request", {
      _me: session.participantId,
      _issued: new Date(memberTokenIssuedAt(session.expiresAt)).toISOString(),
      _account: user?.id ?? null,
      _request: input,
    });
    if (!error) return communityOutput[input.action].nullable().parse(data);
  } catch {
    // Neither PostgREST errors nor Zod issues belong in client or worker logs.
  }
  throw new Error("Community unavailable");
}
