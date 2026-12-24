// One message to one Realtime topic, sent from a server function.
//
// Every topic in this app is public: private channels authorize through RLS on
// realtime.messages against a per-user session the app does not have. So anybody
// can listen to what is sent here and anybody can send to the same topic, and each
// caller says for itself why that is safe.

/** New Supabase API keys are opaque strings, not bearer JWTs. */
function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

/** Realtime is never on the critical path, so nothing may wait long for it. */
const SEND_TIMEOUT_MS = 2_000;

/**
 * Send it, and answer whether Realtime took it. Never throws, whatever happens.
 *
 * The REST endpoint rather than `supabaseAdmin.channel(t).send(...)`: supabase-js
 * does fall back to this same URL for an unsubscribed channel, but it builds a
 * RealtimeChannel bound to the socket and leaves it in the client's registry —
 * machinery a Worker isolate that is about to be torn down has no use for.
 *
 * Await it rather than leaving it floating. The isolate can be reclaimed the moment
 * the response is sent and there is no `waitUntil` reachable from a server function,
 * so a floating promise may simply never flush. The abort signal is what keeps that
 * honest: a Realtime that hangs costs the caller two seconds and no more.
 *
 * `label` starts the log lines. They carry the status and NOTHING ELSE: a topic in
 * a log, beside the id it was derived from, would undo the point of deriving it.
 */
export async function broadcast(
  label: string,
  message: { topic: string; event: string; payload: Record<string, unknown> },
): Promise<boolean> {
  try {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return false;

    const headers: Record<string, string> = {
      "content-type": "application/json",
      apikey: key,
    };
    // Same distinction client.server.ts makes, and for the same reason: an opaque
    // key presented as a bearer token is rejected.
    if (!isNewSupabaseApiKey(key)) headers.Authorization = `Bearer ${key}`;

    const res = await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers,
      // `private` is stated rather than left to default, so somebody changing the
      // posture has to read the note at the top.
      body: JSON.stringify({ messages: [{ ...message, private: false }] }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    // Never leave a body unread in a Worker isolate.
    await res.body?.cancel();
    if (!res.ok) console.warn(`[${label}] broadcast refused: ${res.status}`);
    return res.ok;
  } catch (error) {
    console.warn(`[${label}] broadcast failed`, error);
    return false;
  }
}
