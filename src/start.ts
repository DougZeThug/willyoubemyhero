import { createStart, createMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/error-page";
import { browserSupabase } from "@/lib/browser-supabase";
import { identityHeaders } from "@/lib/attach-identity-headers";
import { getMemberToken, memberTokenParticipant } from "@/lib/member-token";

const errorMiddleware = createMiddleware().server(async ({ next, request }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    // Server-function calls must keep their message. Swallowing them into the
    // HTML error page is what made a failed run save read "Could not reach the
    // server" on a phone that had perfect signal — the real reason (an expired
    // admin session, a rejected row) never made it back to the console.
    if (new URL(request.url).pathname.startsWith("/_serverFn")) {
      console.error(error);
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

const attachSupabaseAuth = createMiddleware({ type: "function" }).client(async ({ next }) => {
  // Allow a routine renewal, but never redirect a read or write to a new
  // member during account lookup. The server still verifies the signed pass.
  const participant = memberTokenParticipant(getMemberToken());
  const supabase = browserSupabase();
  const token = supabase
    ? (await supabase.auth.getSession()).data.session?.access_token
    : undefined;
  const member = getMemberToken();
  if (memberTokenParticipant(member) !== participant)
    throw new Error("Member session changed. Try again.");
  const headers = identityHeaders(member);
  if (token) headers.Authorization = `Bearer ${token}`;
  return next({ headers });
});

export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth],
  requestMiddleware: [errorMiddleware],
}));
