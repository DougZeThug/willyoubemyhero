// Talking to the test cluster as each of the Supabase roles.
import { Client } from "pg";
import { inject } from "vitest";

export type Role = "anon" | "authenticated" | "service_role";

let client: Client | undefined;

export async function db(): Promise<Client> {
  if (!client) {
    client = new Client({ connectionString: inject("databaseUrl") });
    await client.connect();
  }
  return client;
}

export async function closeDb() {
  await client?.end();
  client = undefined;
}

/**
 * A second connection, for the caller to own and end.
 *
 * `db()` caches one client and `asRole` wraps every call in a transaction, so a
 * test that needs two statements genuinely in flight at once — proving a row lock
 * serialises them, say — cannot get there through the shared client.
 */
export async function newClient(): Promise<Client> {
  const c = new Client({ connectionString: inject("databaseUrl") });
  await c.connect();
  return c;
}

/**
 * Run a statement as one of the PostgREST roles.
 *
 * `SET LOCAL ROLE` inside a transaction is what makes RLS apply: the connection
 * owns every table, and an owner is exempt from its own policies. Wrapping each
 * call also means a failed statement cannot leave the session in a broken role.
 */
export async function asRole<T = Record<string, unknown>>(
  role: Role,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const c = await db();
  await c.query("BEGIN");
  try {
    await c.query(`SET LOCAL ROLE ${role}`);
    const res = await c.query(sql, params);
    await c.query("COMMIT");
    return res.rows as T[];
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  }
}

/** True when the statement is refused for that role, whatever the reason. */
export async function isDenied(role: Role, sql: string, params: unknown[] = []): Promise<boolean> {
  try {
    await asRole(role, sql, params);
    return false;
  } catch {
    return true;
  }
}

/**
 * Rows visible to a role. A table protected by a policy and a table protected
 * by a missing grant fail differently — one returns nothing, the other errors —
 * and from the client's point of view both mean "you cannot read this".
 */
export async function visibleRows(role: Role, table: string): Promise<number | null> {
  try {
    const rows = await asRole<{ count: string }>(role, `SELECT count(*)::text FROM ${table}`);
    return Number(rows[0].count);
  } catch {
    return null;
  }
}

/** Anything the owner needs to do, with RLS and grants out of the way. */
export async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const c = await db();
  return (await c.query(text, params)).rows as T[];
}

/** The one value a one-row query answers, read off a column aliased `r`. */
export async function one<T>(text: string, params: unknown[] = []): Promise<T> {
  const [{ r }] = await sql<{ r: T }>(text, params);
  return r;
}

/** `count(*)` over whatever follows, as in `count("FROM public.trades")`. */
export const count = (from: string, params: unknown[] = []) =>
  one<number>(`SELECT count(*)::int AS r ${from}`, params);

export type Answer = { ok: boolean; reason?: string; listingId?: string };

/** Call `public.<name>` with positional arguments and return its answer. */
export function rpc<T = Answer>(name: string, args: unknown[]): Promise<T> {
  const marks = args.map((_, i) => `$${i + 1}`).join(", ");
  return one<T>(`SELECT public.${name}(${marks}) AS r`, args);
}

/**
 * Run each statement on a connection of its own, all at once, and return each
 * one's `r`. A deadlock surfaces as a rejection here rather than as an answer.
 */
export async function together<T = Answer>(
  ...calls: [text: string, params: unknown[]][]
): Promise<T[]> {
  const clients = await Promise.all(calls.map(() => newClient()));
  try {
    const results = await Promise.all(
      calls.map(([text, params], i) => clients[i].query<{ r: T }>(text, params)),
    );
    return results.map((res) => res.rows[0].r);
  } finally {
    await Promise.all(clients.map((c) => c.end()));
  }
}

export const IDS = {
  event: "00000000-0000-4000-8000-0000000000ff",
  alice: "00000000-0000-4000-8000-0000000000a1",
  bob: "00000000-0000-4000-8000-0000000000b1",
  carol: "00000000-0000-4000-8000-0000000000c1",
  outsider: "00000000-0000-4000-8000-0000000000d1",
};

/**
 * A minimal event with three rostered players and one who is not on the roster.
 * Truncates first, so each suite starts from the same state.
 */
export async function seedEvent() {
  // secret_card_pulls before secret_cards, and secret_cards listed explicitly:
  // CASCADE from participants reaches the pulls, but nothing FKs into the
  // catalogue, so with fileParallelism disabled its rows would otherwise
  // accumulate across suites.
  await sql(`
    TRUNCATE
      public.award_votes, public.awards, public.card_comments, public.card_reactions,
      public.member_codes, public.draft_selections, public.penalties, public.splits,
      public.runs, public.stations, public.secret_card_pulls, public.secret_cards,
      public.card_copies, public.card_mints, public.card_adoptions, public.card_pulls,
      public.pack_opens,
      public.streak_milestone_claims, public.collection_trophies,
      public.dust_ledger, public.market_listings,
      public.account_identities,
      public.trades, public.trade_offer_items, public.trade_offers,
      public.event_participants, public.event_secrets,
      public.participants, public.events
    RESTART IDENTITY CASCADE
  `);

  await sql(
    `INSERT INTO public.events (id, name, year, active)
     VALUES ($1, 'Draft Combine', 2026, true)`,
    [IDS.event],
  );
  await sql(
    `INSERT INTO public.participants (id, name, active) VALUES
       ($1, 'Alice', true), ($2, 'Bob', true), ($3, 'Carol', true), ($4, 'Outsider', true)`,
    [IDS.alice, IDS.bob, IDS.carol, IDS.outsider],
  );
  // Outsider is deliberately left off the roster.
  await sql(
    `INSERT INTO public.event_participants (event_id, participant_id, running_order) VALUES
       ($1, $2, 1), ($1, $3, 2), ($1, $4, 3)`,
    [IDS.event, IDS.alice, IDS.bob, IDS.carol],
  );
}

const SECRET_TIERS = ["mythic", "legendary", "epic", "rare", "common"] as const;

/**
 * Run `fn` with `roll_secret_tier()` answering `tier` every time.
 *
 * Which copy owns a secret after a duplicate lands depends on the level it
 * rolled, and the real roll is common seven times in ten — a test that waits
 * for a better one is a flaky test. `roll_secret_tier_at_least` calls through
 * this, so a streak rung's floor still applies on top of the rigged value.
 *
 * The original definition is read back from the catalogue and restored in a
 * `finally`, so a failing assertion cannot leave every later suite on this
 * cluster rolling a constant. CREATE OR REPLACE keeps the function's grants.
 */
export async function withSecretRoll<T>(
  tier: (typeof SECRET_TIERS)[number],
  fn: () => Promise<T>,
): Promise<T> {
  if (!SECRET_TIERS.includes(tier)) throw new Error(`Not a secret tier: ${tier}`);
  const [{ def }] = await sql<{ def: string }>(
    "SELECT pg_get_functiondef('public.roll_secret_tier()'::regprocedure) AS def",
  );
  await sql(
    `CREATE OR REPLACE FUNCTION public.roll_secret_tier() RETURNS text
       LANGUAGE sql VOLATILE AS $$ SELECT '${tier}'::text $$`,
  );
  try {
    return await fn();
  } finally {
    await sql(def);
  }
}

/** The roster cards, in running order: Alice's, Bob's, Carol's. */
export async function cardIds(): Promise<string[]> {
  const rows = await sql<{ id: string }>(
    "SELECT id FROM public.event_participants ORDER BY running_order",
  );
  return rows.map((r) => r.id);
}

/** A claimed member. create_trade_offer refuses to send an offer to anyone else. */
export async function claim(participantId: string) {
  await sql(
    `INSERT INTO public.member_codes (participant_id, code_salt, code_hash, claimed_at)
     VALUES ($1, 'salt', 'hash', now())
     ON CONFLICT (participant_id) DO UPDATE SET claimed_at = now()`,
    [participantId],
  );
}

export type Item =
  { kind: "roster"; cardCopyId: string } | { kind: "secret"; secretPullId: string };
export type OfferArgs = [proposer: string, recipient: string, give: Item[], want: Item[]];

/** A roster item names a COPY, exactly as a secret item names a ledger row. */
export const copy = (cardCopyId: string): Item => ({ kind: "roster", cardCopyId });
export const secret = (secretPullId: string): Item => ({ kind: "secret", secretPullId });

export const createOffer = (...[proposer, recipient, give, want]: OfferArgs) =>
  one<{ ok: boolean; offerId: string }>(
    "SELECT public.create_trade_offer($1, $2, $3, $4::jsonb, $5::jsonb) AS r",
    [proposer, recipient, IDS.event, JSON.stringify(give), JSON.stringify(want)],
  );

export const offerStatus = (offerId: string) =>
  one<string>("SELECT status AS r FROM public.trade_offers WHERE id = $1", [offerId]);
