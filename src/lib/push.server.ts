import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { adminDb } from "./admin-db.server";
import { sqlNull } from "./rpc-null";
import { timingSafeEq } from "./session.server";

const alias = z.string().regex(/^pull_[0-9a-f]{64}$/);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const binding = z.object({ alias, subscription: hash });
type Binding = z.infer<typeof binding>;
const claim = binding.extend({ lease: z.string().uuid() });
const project = "exUpvbkPunrEKfGQew3K";
export const pullOrigin = "https://willyoubemyhero.com";
type Proof = "active" | "revoked" | "unverified";
type Outcome = "accepted" | "unknown" | "limited" | "failed";
type Provider = {
  verify: (b: Binding) => Promise<Proof>;
  send: (recipient: string) => Promise<Outcome>;
};

function https(raw: string | undefined) {
  if (!raw || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  return url.protocol === "https:" &&
    !url.port &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    url.pathname !== "/"
    ? url
    : null;
}

function post(token: string, data: unknown): RequestInit {
  return {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
    signal: AbortSignal.timeout(4000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  };
}

// Progressier documents add({id}) and recipients.id, but no attestation API.
// The separate trusted verifier contract must be implemented for this project.
// No success inferred from permission, add(), a timer or a provider POST.
export function progressier(env = process.env, transport = fetch): Provider | null {
  const endpoint = https(env.PULL_PROGRESSIER_ENDPOINT);
  const verifier = https(env.PULL_BINDING_VERIFIER);
  const key = env.PULL_PROGRESSIER_TOKEN?.trim();
  const secret = env.PULL_BINDING_SECRET?.trim();
  const scheduler = env.PULL_CRON_SECRET?.trim();
  const credentials = new Set([key, secret, scheduler]);
  if (
    env.PULL_PUSH_ENABLED !== "true" ||
    env.PULL_EXCLUSIVE_ID_PROJECT !== project ||
    (scheduler?.length ?? 0) < 32 ||
    !endpoint ||
    !/(^|\.)progressier\.(app|com)$/.test(endpoint.hostname) ||
    !key ||
    !verifier ||
    !secret ||
    credentials.size !== 3 ||
    [env.SESSION_SECRET, env.SUPABASE_SERVICE_ROLE_KEY].some((value) =>
      credentials.has(value?.trim()),
    )
  )
    return null;
  return {
    async verify(b) {
      if (!binding.safeParse(b).success) return "unverified";
      try {
        const nonce = randomBytes(16).toString("hex");
        const response = await transport(
          verifier,
          post(secret, {
            project,
            nonce,
            alias: b.alias,
            subscription: b.subscription,
          }),
        );
        if (!response.ok) return "unverified";
        const proof = z
          .object({
            nonce: z.literal(nonce),
            project: z.literal(project),
            alias: z.literal(b.alias),
            subscription: z.literal(b.subscription),
            matches: z.number().int().nonnegative(),
            active: z.boolean(),
          })
          .safeParse(await response.json());
        if (!proof.success) return "unverified";
        return proof.data.matches === 1 && proof.data.active ? "active" : "revoked";
      } catch {
        return "unverified";
      }
    },
    async send(recipient) {
      if (!alias.safeParse(recipient).success) return "failed";
      try {
        const response = await transport(
          endpoint,
          post(key, {
            recipients: { id: recipient },
            title: "Someone pulled you.",
            body: "See your latest activity in You.",
            url: `${pullOrigin}/you?view=pulls`,
          }),
        );
        if (response.ok) return "accepted";
        if (response.status === 429) return "limited";
        return response.status >= 500 || response.status === 408 ? "unknown" : "failed";
      } catch {
        return "unknown";
      }
    },
  };
}

type Member = { participantId: string; expiresAt: number };
type Device = {
  action: "status" | "start" | "confirm";
  installation: string;
  subscription: string;
};
type Answer =
  | { status: "off" | "on" | "unavailable" | "unbound" | "error" }
  | { status: "pending"; alias: string };

async function deviceRpc(
  action: string,
  capability: string,
  member?: Member,
  subscription?: string,
  id?: string,
) {
  const db = await adminDb();
  const { data, error } = await db.rpc("pull_device", {
    p_action: action,
    p_installation: createHash("sha256").update(capability).digest("hex"),
    p_participant: sqlNull(member?.participantId ?? null),
    p_expiry: sqlNull(member ? new Date(member.expiresAt).toISOString() : null),
    p_alias: sqlNull(id ?? null),
    p_subscription: sqlNull(subscription ?? null),
  });
  if (error) throw new Error("Could not confirm device");
  return z
    .object({ status: z.enum(["unavailable", "off", "pending", "on"]), alias: alias.optional() })
    .parse(data);
}

export async function manageDevice(
  member: Member,
  device: Device,
  provider = progressier(),
): Promise<Answer> {
  if (!provider) return { status: "unavailable" };
  const { installation, subscription, action } = device;
  const row = await deviceRpc(
    action === "start" ? "start" : "lookup",
    installation,
    member,
    subscription,
    action === "start" ? `pull_${randomBytes(32).toString("hex")}` : undefined,
  );
  if (row.status === "unavailable" || row.status === "off") return { status: row.status };
  if (!row.alias) return { status: "error" };
  if (action === "start") return { status: "pending", alias: row.alias };
  if (row.status === "pending" && action !== "confirm") return { status: "unbound" };
  const proof = await provider.verify({ alias: row.alias, subscription });
  if (proof !== "active") {
    if (proof === "revoked")
      await deviceRpc("revoke", installation, member, subscription, row.alias);
    return { status: proof === "revoked" ? "unbound" : "error" };
  }
  const confirmed = await deviceRpc("confirm", installation, member, subscription, row.alias);
  return { status: confirmed.status === "on" ? "on" : "unbound" };
}

async function dispatch(action: string, lease?: string, result?: string): Promise<unknown> {
  const db = await adminDb();
  const { data, error } = await db.rpc("pull_dispatch", {
    p_action: action,
    p_lease: sqlNull(lease ?? null),
    p_result: sqlNull(result ?? null),
  });
  if (error) throw new Error("Delivery queue unavailable");
  return data;
}

// Only leased work can be recovered. prepare commits 'unknown' before crossing
// the network, so a lost finish call or timeout can never replay a possible send.
export async function drain(provider: Provider, queue = dispatch, now = Date.now) {
  const until = now() + 15000;
  for (let i = 0; i < 6 && now() < until; i++) {
    const raw = await queue("claim");
    if (z.object({}).strict().safeParse(raw).success) return;
    const job = claim.parse(raw);
    const proof = await provider.verify(job);
    if (proof !== "active") {
      await queue("finish", job.lease, proof);
      continue;
    }
    const final = z
      .object({ alias: z.literal(job.alias) })
      .safeParse(await queue("prepare", job.lease));
    if (!final.success) continue;
    await queue("finish", job.lease, await provider.send(final.data.alias));
  }
}

function empty(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function handlePush(request: Request) {
  const url = new URL(request.url);
  if (request.method !== "POST" || url.search) return empty(404);
  try {
    if (url.pathname === "/api/pulls/revoke") {
      // A capability can only revoke its one installation. It still works
      // after the signing member logged out offline. No existence oracle.
      const capability = request.headers.get("x-pull-revoke");
      if (!capability || !hash.safeParse(capability).success) return empty(400);
      await deviceRpc("revoke", capability);
      return empty(204);
    }
    if (url.origin !== pullOrigin) return empty(404);
    const secret = process.env.PULL_CRON_SECRET?.trim();
    if (
      url.pathname !== "/api/jobs/pull-dispatch" ||
      !secret ||
      secret.length < 32 ||
      !timingSafeEq(request.headers.get("authorization") ?? "", `Bearer ${secret}`)
    )
      return empty(404);
    const provider = progressier();
    if (!provider) return empty(503);
    await drain(provider);
    return empty(204);
  } catch {
    return empty(503);
  }
}
