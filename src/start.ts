import { createStart, createMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/error-page";
import { browserSupabase } from "@/lib/browser-supabase";
import { identityHeaders } from "@/lib/attach-identity-headers";
import { getMemberToken } from "@/lib/member-token";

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
  // Bind the request to the signed pass present when the caller started it.
  // A handoff during account lookup must not redirect a read or a write.
  const member = getMemberToken();
  const supabase = browserSupabase();
  const token = supabase
    ? (await supabase.auth.getSession()).data.session?.access_token
    : undefined;
  if (getMemberToken() !== member) throw new Error("Member session changed. Try again.");
  const headers = identityHeaders(member);
  if (token) headers.Authorization = `Bearer ${token}`;
  return next({ headers });
});

export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth],
  requestMiddleware: [errorMiddleware],
}));
