// The cluster replayed every migration from empty, so reaching these tests proves they apply.
// Checked here is the shape they leave: the tables, RPCs and constraints the app needs.
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, sql } from "./helpers";
import { migrationFiles } from "./cluster";

afterAll(closeDb);

/** Whether `table` has a unique index covering `columns` (any order or name), optionally partial on
 * `predicate`. Read from the catalogs, so a rename cannot fail a test about duplicates. */
async function hasUniqueIndex(
  table: string,
  columns: string[],
  predicate?: string,
): Promise<boolean> {
  const rows = await sql<{ cols: string[]; pred: string | null }>(
    `SELECT array_agg(a.attname::text) AS cols, pg_get_expr(i.indpred, i.indrelid) AS pred
       FROM pg_index i
       JOIN pg_class c ON c.oid = i.indrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY (i.indkey)
      WHERE i.indisunique AND n.nspname = 'public' AND c.relname = $1
      GROUP BY i.indexrelid, i.indpred, i.indrelid`,
    [table],
  );
  return rows.some(
    (r) =>
      columns.every((c) => r.cols.includes(c)) && (!predicate || !!r.pred?.includes(predicate)),
  );
}

/** The statements of a function, each bracket taken out as one of its own, so that the WHERE of a
 * subquery does not pass for the one of the UPDATE around it. */
function statementsOf(body: string): string[] {
  const brackets: string[] = [];
  let rest = body.replace(/--[^\n]*/g, "").replace(/'[^']*'/g, "''");
  for (let before = ""; before !== rest;) {
    before = rest;
    rest = rest.replace(/\([^()]*\)/g, (bracket) => {
      brackets.push(bracket.slice(1, -1));
      return " ";
    });
  }
  return [...brackets, ...rest.split(";")];
}

const EXPECTED_TABLES = [
  "account_identities",
  "admin_accounts",
  "admin_grants",
  "audit_logs",
  "auth_attempts",
  "award_votes",
  "awards",
  "card_adoptions",
  "card_comments",
  "card_copies",
  "card_launch",
  "card_mints",
  "card_prompt_runs",
  "card_prompt_templates",
  "card_pulls",
  "card_reactions",
  "card_restore_requests",
  "claimed_guests",
  "collection_trophies",
  "draft_selections",
  "dust_ledger",
  "event_archive_snapshots",
  "event_participants",
  "event_secrets",
  "events",
  "launch_films",
  "market_listings",
  "member_codes",
  "pack_opens",
  "participants",
  "party_guests",
  "party_sets",
  "penalties",
  "running_order_randomizations",
  "runs",
  "secret_card_pulls",
  "secret_cards",
  "secret_collections",
  "special_packs",
  "splits",
  "stations",
  "streak_milestone_claims",
  "trade_offer_items",
  "trade_offers",
  "trades",
];

/** Which of `names` exist as public functions, sorted. */
async function functions(names: string[]): Promise<string[]> {
  const rows = await sql<{ proname: string }>(
    `SELECT proname FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND proname = ANY($1)
      ORDER BY proname`,
    [names],
  );
  return rows.map((r) => r.proname);
}

async function columnsOf(table: string): Promise<string[]> {
  const rows = await sql<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1`,
    [table],
  );
  return rows.map((r) => r.column_name);
}

async function published(): Promise<string[]> {
  const rows = await sql<{ tablename: string }>(
    "SELECT tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime'",
  );
  return rows.map((r) => r.tablename);
}

describe("migrations", () => {
  it("applies every file from an empty database", async () => {
    // Cheap, but it is the only thing that catches a broken migration before it
    // syncs to Lovable and lands on the live project.
    expect((await migrationFiles()).length).toBeGreaterThan(0);
    expect(await sql("SELECT 1 AS ok")).toEqual([{ ok: 1 }]);
  });

  it("creates every table the app reads or writes", async () => {
    const rows = await sql<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    expect(rows.map((r) => r.tablename)).toEqual(EXPECTED_TABLES);
  });

  it("enables row level security on every one of them", async () => {
    const rows = await sql<{ relname: string }>(`
      SELECT c.relname FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
    `);
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it.each([
    [
      "the private pull activity RPCs",
      [
        "pull_change",
        "pull_device",
        "pull_dispatch",
        "pull_history",
        "pull_link",
        "pull_subjects",
        "pull_summary",
      ],
    ],
    ["the three award RPCs", ["cast_award_vote", "close_award_voting", "reopen_award_voting"]],
    // A replace deletes before inserting; one RPC is what makes a failed insert leave the run
    // intact.
    ["the run-result RPC the edit sheet calls", ["update_run_result"]],
    ["the pack RPCs", ["open_pack", "pack_status"]],
    ["the two RPCs open_pack mints and counts through", ["record_card_pulls", "record_pack_open"]],
    [
      "the trading RPCs",
      [
        "accept_trade_offer",
        "create_trade_offer",
        "resync_card_pull",
        "resync_secret_ownership",
        "trade_has_both_sides",
        "trade_item_is_spare",
        "trade_leaves_a_copy",
      ],
    ],
    ["the marketplace RPCs", ["buy_market_listing", "cancel_market_listing", "list_card_for_dust"]],
  ] satisfies [string, string[]][])("creates %s", async (_, names) => {
    expect(await functions(names)).toEqual(names);
  });

  it("drops the fourth-card RPCs the pack replaced", async () => {
    // pull_secret_card's ON CONFLICT targeted an index 20260908120000 removed: it would fail at
    // call time, grants intact, and an unused overload is a resolution hazard.
    expect(await functions(["pull_secret_card", "secret_pull_status"])).toEqual([]);
  });

  it.each([
    [
      // Two active listings of one copy could sell it twice. Status-scoped, so a buyer can re-list.
      "one roster copy on the shelf at a time",
      "market_listings",
      ["card_copy_id"],
      "active",
    ],
    ["one secret copy on the shelf at a time", "market_listings", ["secret_pull_id"], "active"],
    [
      // attach_device_to_player reads the guest's row with a bare SELECT INTO, so two rows would
      // repair an arbitrary one. Partial: claimed accounts have no guest_id.
      "one account per guest id",
      "account_identities",
      ["guest_id"],
      "guest_id IS NOT NULL",
    ],
    [
      // The rule that stops a replayed pack minting copies. An index rather than a
      // timestamp comparison, the same shape secret_card_pulls has always used.
      "one pulled copy per person per card per league day",
      "card_copies",
      ["participant_id", "event_participant_id", "acquired_on"],
    ],
    [
      "one vote per member per category in the schema, not just in code",
      "award_votes",
      ["event_id", "category", "voter_participant_id"],
    ],
    ["one reaction per member per emoji per card", "card_reactions", ["emoji"]],
    ["runs on client_key, which is what makes a retried save idempotent", "runs", ["client_key"]],
    [
      "one pack_opens row per person per league day, which is what makes a row count a pack count",
      "pack_opens",
      ["participant_id", "opened_on"],
    ],
    [
      "one card_pulls row per person per card, which is what makes a row count a people count",
      "card_pulls",
      ["participant_id", "event_participant_id"],
    ],
    [
      // Packs hold three secrets, so the one-a-day index is gone; owned-once keeps rows a people
      // count.
      "one ownership row per secret",
      "secret_card_pulls",
      ["participant_id", "secret_card_id"],
      "is_duplicate",
    ],
  ] satisfies [string, string, string[], string?][])(
    "enforces %s",
    async (_, table, columns, predicate?: string) => {
      expect(await hasUniqueIndex(table, columns, predicate)).toBe(true);
    },
  );

  it("no longer limits secrets to one a day", async () => {
    // Gone in both its member and guest forms.
    expect(await hasUniqueIndex("secret_card_pulls", ["pulled_on"])).toBe(false);
  });

  it.each([
    [
      // CREATE OR REPLACE cannot change arguments, so the two-arg version had to be dropped, or it
      // lingers as an overload with its own grants and makes calls ambiguous.
      "record_card_pulls",
      "_participant_id uuid, _event_participant_ids uuid[], _editions text[]",
    ],
    [
      // The same trap: the new rarity floor's DEFAULT would make three-arg calls ambiguous,
      // including claim_streak_milestone's.
      "pull_bonus_secret_card",
      "_participant_id uuid, _guest_id uuid, _event_id uuid, _floor_tier text",
    ],
  ])("leaves exactly one %s, with the newest argument list", async (name, args) => {
    const rows = await sql<{ args: string }>(
      `SELECT pg_get_function_identity_arguments(p.oid) AS args
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND proname = $1`,
      [name],
    );
    expect(rows.map((r) => r.args)).toEqual([args]);
  });

  it("keeps the search_path hardening a replay would otherwise drop", async () => {
    // 20260825165117 hardened two functions before they existed, so it skips them on replay;
    // 20260829130000 re-asserts both, and this proves a replay matches production.
    const rows = await sql<{ sig: string; config: string[] | null }>(`
      SELECT p.oid::regprocedure::text AS sig, p.proconfig AS config
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.proname IN ('roll_card_edition', 'mill_value')
       ORDER BY sig
    `);
    expect(rows.map((r) => r.sig)).toEqual([
      "mill_value(text)",
      "roll_card_edition(uuid,uuid,date)",
    ]);
    for (const row of rows) {
      // `?? []` because proconfig is NULL when unset, so the failure reads "expected [] to
      // contain".
      expect(row.config ?? [], row.sig).toContain("search_path=public");
    }
  });

  it.each([
    [
      // NOT NULL with a default is what backfills rows written before editions
      // existed, rather than leaving a null the TS fallback would have to cover.
      "gives every card_pulls row a finish, defaulting to standard",
      "card_pulls",
      "edition",
      { is_nullable: "NO", column_default: expect.stringContaining("standard") },
    ],
    [
      // Runs are written only at the end, so /live counted from whenever the browser noticed.
      // Null means nobody is on the clock.
      "gives the crowd screens a timestamp for who is on the clock",
      "event_participants",
      "on_clock_since",
      { data_type: "timestamp with time zone", is_nullable: "YES" },
    ],
    [
      // Nullable: every row from before the server dealt packs has none.
      "gives the pack row a place for its cards",
      "pack_opens",
      "cards",
      { data_type: "jsonb", is_nullable: "YES" },
    ],
    [
      // Empty means the whole bar, so every existing row — including the live one
      // — comes through this migration with nothing hidden.
      "ships the bottom bar whole, which is what makes deploying it a no-op",
      "events",
      "nav_hidden",
      { data_type: "ARRAY", is_nullable: "NO", column_default: expect.stringContaining("{}") },
    ],
  ] satisfies [string, string, string, Record<string, unknown>][])(
    "%s",
    async (_, table, column, shape) => {
      const [row] = await sql(
        `SELECT data_type, is_nullable, column_default FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
        [table, column],
      );
      expect(row).toMatchObject(shape);
    },
  );

  it("exposes events through a public view, with the PIN left out and the hidden rows carried", async () => {
    const rows = await sql<{ viewname: string }>(
      "SELECT viewname FROM pg_views WHERE schemaname = 'public'",
    );
    expect(rows.map((r) => r.viewname)).toContain("events_public");

    const columns = await columnsOf("events_public");
    // The whole reason event_secrets exists is that these columns used to live
    // on events, where a public read could reach them.
    expect(columns).not.toContain("pin_hash");
    expect(columns).not.toContain("pin_salt");
    // Three places, not one: getActiveEvent reads events_public, and dust_enabled once missed it.
    expect(columns).toContain("nav_hidden");
  });

  it("indexes prompt history by event and newest first", async () => {
    const rows = await sql<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes WHERE tablename = 'card_prompt_runs'",
    );
    expect(
      rows.some(
        (row) => row.indexdef.includes("event_id") && row.indexdef.includes("created_at DESC"),
      ),
    ).toBe(true);
  });

  it("publishes the live tables for realtime", async () => {
    // useEventBundle subscribes to these; a table missing here means cards stop
    // upgrading themselves mid-event.
    expect(await published()).toEqual(
      expect.arrayContaining([
        "runs",
        "splits",
        "penalties",
        "event_participants",
        "draft_selections",
        // Read by the bundle and edited mid-event: the run console on another phone
        // keeps a switched-off station live until the poll if this is missing.
        "stations",
        // Accepts refetch both vaults and the feed off this insert; unpublished, nothing moves
        // until reload.
        "trades",
        // The only channel to someone just granted their last card; unpublished, the trophy is
        // silent.
        "collection_trophies",
        // The commissioner's switches live on the event row; unpublished, other phones lag for
        // minutes.
        "events",
      ]),
    );
  });

  it("keeps the secret tables out of realtime", async () => {
    // Publishing pulls would broadcast card ids, owners and set size. The check above is one-way,
    // so this stops a dashboard checkbox undoing it.
    const live = await published();
    for (const table of [
      "secret_cards",
      "secret_card_pulls",
      // Different rationale, same failure mode: publishing card_pulls broadcasts
      // every pull with the puller's id attached to every connected phone.
      "card_pulls",
      "pack_opens",
      "card_prompt_templates",
      "card_prompt_runs",
      // Offers name privately held cards, which is why `trades` is a separate table.
      "trade_offers",
      "trade_offer_items",
      // `events` is published (above) and is the exception that proves the rule:
      // it carries no PIN, no code and nobody's holdings. Its neighbours do.
      "event_secrets",
      "member_codes",
      // Everything the card_pulls line above says, per copy and with the finish on
      // each — strictly the worse leak of the two.
      "card_copies",
      // A balance shows collection depth, and refs leak the secret ledger and who is about to buy.
      "dust_ledger",
      // Everything the card_pulls line says, with a date attached: this is a feed
      // of who packed whom and when.
      "card_mints",
      // trade_offers' leak with a price on it; sellers hear of sales via a payload-free broadcast.
      "market_listings",
    ]) {
      expect(live).not.toContain(table);
    }
  });

  it.each(["vault", "shop"])("will not let the %s off the bar", async (row) => {
    // The pin, where a client cannot route around it. Matched on the constraint name, since a bare
    // toThrow() passes for unrelated failures.
    await expect(
      sql(
        `INSERT INTO public.events (name, year, active, nav_hidden)
         VALUES ('Pinned', 2029, false, ARRAY[$1])`,
        [row],
      ),
    ).rejects.toThrow(/events_nav_hidden_hideable/);
  });

  it("stores a toggleable row and hands it back through the public view", async () => {
    // The control: proves a hidden row survives the trip the app reads, not a constraint refusing
    // all.
    const [row] = await sql<{ id: string }>(
      `INSERT INTO public.events (name, year, active, nav_hidden)
         VALUES ('Bar', 2029, false, ARRAY['board', 'league'])
       RETURNING id`,
    );
    try {
      const [seen] = await sql<{ nav_hidden: string[] }>(
        "SELECT nav_hidden FROM public.events_public WHERE id = $1",
        [row.id],
      );
      expect(seen.nav_hidden).toEqual(["board", "league"]);
    } finally {
      await sql("DELETE FROM public.events WHERE id = $1", [row.id]);
    }
  });

  it("never updates or deletes without a WHERE inside a function", async () => {
    // Supabase loads `safeupdate` for everything that comes through the API, and it refuses those.
    // This cluster does not have it, so only reading the functions shows one. It is how the card
    // back of January 1, 2027, came to stay the old one.
    const functions = await sql<{ name: string; body: string }>(
      `SELECT p.proname AS name, p.prosrc AS body
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'`,
    );
    const refused = functions.flatMap(({ name, body }) =>
      statementsOf(body)
        .map((s) => /\b(UPDATE\s+[\w."]+(\s+(AS\s+)?\w+)?\s+SET|DELETE\s+FROM)\b.*/is.exec(s)?.[0])
        .filter((write) => write && !/\bWHERE\b/i.test(write))
        .map((write) => `${name}: ${write}`),
    );
    expect(functions.length).toBeGreaterThan(20);
    expect(refused).toEqual([]);
  });

  it("reads the public event view as the caller, not as its owner", async () => {
    // security_invoker silently went missing in one rebuild, so it is asserted now.
    const [row] = await sql<{ reloptions: string[] | null }>(
      "SELECT reloptions FROM pg_class WHERE relname = 'events_public'",
    );
    expect((row.reloptions ?? []).join(",")).toContain("security_invoker=true");
  });
});
