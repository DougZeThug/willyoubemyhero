// Run server code in a test with a real Request behind it, so the auth guards read real signed
// tokens off real headers via h3's AsyncLocalStorage. setup-server.ts makes the server functions
// callable.
import { TOKEN_HEADERS } from "@/lib/token-format";
import { createServerEntry } from "@tanstack/react-start/server";

/** Run `fn` inside a request whose headers are `headers`. */
async function withRequestHeaders<T>(
  headers: Record<string, string>,
  fn: () => T | Promise<T>,
): Promise<T> {
  const request = new Request("http://localhost/_serverFn/test", {
    method: "POST",
    headers,
  });

  let result: unknown;
  let failure: unknown;
  let threw = false;

  // `createServerEntry().fetch` scopes the request as production does but turns throws into a 500,
  // so the callback captures its error and we rethrow it.
  const entry = createServerEntry({
    fetch: async () => {
      try {
        result = await fn();
      } catch (error) {
        threw = true;
        failure = error;
      }
      return new Response(null, { status: 204 });
    },
  });

  await entry.fetch(request, {});

  if (threw) throw failure;
  return result as T;
}

type CallOptions = {
  /** Payload for the function's validator. */
  data?: unknown;
  /** Request headers — `x-admin-token` / `x-member-token` drive the auth guards. */
  headers?: Record<string, string>;
  /** Context a middleware would have supplied in production (e.g. `{ userId }`). */
  context?: Record<string, unknown>;
};

/** Loose on purpose: a validator-less server fn takes `data: undefined`, and `never[]` fits every
 * shape; the cast inside pays for it. */
type AnyServerFn = (...args: never[]) => unknown;

export function callServerFn<T = unknown>(
  fn: AnyServerFn,
  { data, headers = {}, context }: CallOptions = {},
): Promise<T> {
  const invoke = fn as unknown as (opts: {
    data?: unknown;
    context?: Record<string, unknown>;
  }) => Promise<T>;
  return withRequestHeaders(headers, () => invoke({ data, context }));
}

/** Header bag for a request carrying an admin token. */
export function adminHeaders(token: string) {
  return { [TOKEN_HEADERS.admin]: token };
}

/** Header bag for a request carrying a member token. */
export function memberHeaders(token: string) {
  return { [TOKEN_HEADERS.member]: token };
}

/** Header bag for a request carrying an anonymous guest token. */
export function guestHeaders(token: string) {
  return { [TOKEN_HEADERS.guest]: token };
}
