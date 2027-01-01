import { getAccountHandoffToken } from "./account-handoff";
import { getAdminToken } from "./admin-token";
import { getGuestToken } from "./guest-token";
import { TOKEN_HEADERS } from "./token-format";

/**
 * Send whichever signed tokens this device holds with every server function.
 * require-auth.server.ts reads them back by the same header names.
 */
export function identityHeaders(member: string | null) {
  const tokens = {
    [TOKEN_HEADERS.admin]: getAdminToken(),
    [TOKEN_HEADERS.member]: member,
    [TOKEN_HEADERS.guest]: getGuestToken(),
    [TOKEN_HEADERS.accountHandoff]: getAccountHandoffToken(),
  };
  const headers: Record<string, string> = {};
  for (const [name, token] of Object.entries(tokens)) if (token) headers[name] = token;
  return headers;
}
