// The cluster this suite runs against was built by applying every migration in
// order from an empty database, so reaching these assertions at all proves the
// migrations still apply cleanly. What is checked here is the shape they leave
// behind — the tables, RPCs and constraints the app depends on.
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, sql } from "./helpers";
import { migrationFiles } from "./cluster";

afterAll(closeDb);

/**
 * Whether `table` has a unique index covering at least `columns` (in any order,
 * under any name) and, when given, a partial predicate mentioning `predicate`.
 * Read from the catalogs so a rename or a reordered column list does not fail
 * a test whose real question is "can the database hold a duplicate".
 */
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
  "card_mints",
  "card_prompt_runs",
  "card_prompt_templates",
  "card_pulls",
  "card_reactions",
  "claimed_guests",
  "collection_trophies",
  "draft_selections",
  "dust_ledger",
  "event_archive_snapshots",
  "event_participants",
  "event_secrets",
  "events",
  "market_listings",
  "member_codes",
  "pack_opens",
  "participants",
  "penalties",
  "running_order_randomizations",
  "runs",
  "secret_card_pulls",
  "secret_cards",
  "secret_collections",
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
    ["the three award RPCs", ["cast_award_vote", "close_award_voting", "reopen_award_voting"]],
    // A wholesale replace deletes before it inserts, so from the server
    // function a failed insert left the run with no splits and no penalties.
    // Its existence here is what makes that one transaction.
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
    // pull_secret_card's ON CONFLICT targeted the one-secret-a-day index, which
    // 20260908120000 removed. Left standing it would fail at call time, with its
    // grants intact; an overload nobody calls is a resolution hazard either way.
    expect(await functions(["pull_secret_card", "secret_pull_status"])).toEqual([]);
  });

  it.each([
    [
      // The listing is what a sale re-validates against, so two active listings of
      // one copy would let the same card be sold twice — the second sale finding a
      // copy that is no longer the seller's and voiding, but only after somebody
      // tapped Buy on it. Partial and status-scoped, so a sold listing does not
      // stop the buyer re-listing the copy they now own.
      "one roster copy on the shelf at a time",
      "market_listings",
      ["card_copy_id"],
      "active",
    ],
    ["one secret copy on the shelf at a time", "market_listings", ["secret_pull_id"], "active"],
    [
      // attach_device_to_player reads the row for a guest with a singular SELECT
      // INTO — no ORDER BY, no LIMIT — so two rows means plpgsql silently repairs
      // an arbitrary one of them. Partial, because guest_id is NULL on every
      // account that has claimed a player.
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
      // A pack can hold three secrets now, so the one-a-day unique index is gone
      // (checked below); the owned-once rule is what still makes a row count a
      // people count.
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
      // CREATE OR REPLACE cannot change an argument list, so 20260813120000 had to
      // DROP the two-arg version first. Forget that and Postgres keeps both as
      // overloads — the old one still carrying its own grants, and a two-arg call
      // now ambiguous. This says which signature is supposed to survive, and why
      // there is only one.
      "record_card_pulls",
      "_participant_id uuid, _event_participant_ids uuid[], _editions text[]",
    ],
    [
      // The same trap record_card_pulls fell into, one migration later:
      // 20260824190000 added a rarity floor to the argument list, so it had to DROP
      // the three-arg version first. Forget that and the new parameter's DEFAULT
      // makes every three-argument call ambiguous — including the one inside
      // claim_streak_milestone, which is a milestone nobody can cash.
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
    // 20260825165117 hardened roll_card_edition and mill_value, and sorted BEFORE
    // the two migrations that create them. A bare ALTER there raised on a replay
    // from empty, which took out the cluster build and with it every test in
    // tests/db — so that file skipped a signature it could not find.
    //
    // Skipping alone would trade the loud failure for a silent one: neither
    // function is created with a search_path of its own, so a replayed database
    // would quietly differ from the live one. 20260829130000 re-asserted both
    // after the CREATEs, and this is what proves it — the guard cannot be left
    // in place with nothing behind it.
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
      // `?? []` so a function with NO settings at all fails as "expected [] to
      // contain", which is the actual complaint, rather than as a type error
      // about null — proconfig is NULL rather than empty when nothing is set.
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
      // Between "on the clock" and "finished" the database held no timestamp at
      // all — the runs row is only written when the run ends — so /live counted
      // up from whenever the browser noticed rather than from anything real.
      // Nullable is the point: null means nobody is on the clock.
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
    // THREE PLACES, NOT ONE: a column on the table alone is invisible to
    // getActiveEvent, which reads events_public — and the bar could never hide
    // anything. Nothing caught that for dust_enabled; this is that check.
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
        // A completed trade is the app's only live signal that anything traded at
        // all: both parties' vaults refetch off this insert, and the feed updates on
        // everyone else's phone. Unpublished, the feature works but never moves until
        // somebody reloads.
        "trades",
        // The only channel that reaches somebody an admin just granted their last
        // card to: grant_secret_card runs on the commissioner's phone, and
        // grantSecretCard can invalidate nothing but the commissioner's own query
        // key. Unpublished, the trophy is real but silent until a reload.
        "collection_trophies",
        // The commissioner's switches — dust, and which rows the bar holds — live on
        // the event row, and only the phone that flipped them invalidates its own
        // cache. Unpublished, every other phone keeps the old bar until a focus
        // refetch, which in a garden is minutes.
        "events",
      ]),
    );
  });

  it("keeps the secret tables out of realtime", async () => {
    // Publishing either of the first two broadcasts every pull to every connected
    // phone, which leaks the card ids, who owns what, and — from a row count
    // against the roster — the size of the set. The assertion above is
    // one-directional, so without this a "enable realtime" checkbox in the
    // dashboard is all it takes to undo the feature.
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
      // Same rationale again, and the reason `trades` above is a separate table
      // rather than a status on the offer: an offer names cards its two parties
      // hold, so publishing either of these broadcasts private collection data —
      // and a pending offer — to every phone in the garden.
      "trade_offers",
      "trade_offer_items",
      // `events` is published (above) and is the exception that proves the rule:
      // it carries no PIN, no code and nobody's holdings. Its neighbours do.
      "event_secrets",
      "member_codes",
      // Everything the card_pulls line above says, per copy and with the finish on
      // each — strictly the worse leak of the two.
      "card_copies",
      // A dust balance is a proxy for how deep somebody's collection is, and every
      // row's ref points at a secret_card_pulls or card_copies id — so publishing
      // this leaks the secret ledger sideways AND gives every phone a live feed of
      // who is about to buy a pull.
      "dust_ledger",
      // Everything the card_pulls line says, with a date attached: this is a feed
      // of who packed whom and when.
      "card_mints",
      // A listing names a card somebody holds and what they will part with it for,
      // which is trade_offers' leak with a price on it. The seller hears about a
      // sale through the payload-free broadcast instead, which publishes nothing.
      "market_listings",
    ]) {
      expect(live).not.toContain(table);
    }
  });

  it.each(["vault", "shop"])("will not let the %s off the bar", async (row) => {
    // The pin, in the one place a client cannot route around. setNavHidden
    // refuses both by name too; this is the rule about the data rather than
    // about one request.
    //
    // Matched on the constraint name rather than on "it threw": a bare
    // rejects.toThrow() passes just as happily if the CHECK is dropped and the
    // INSERT fails for some unrelated reason, which is the failure this test is
    // least able to notice.
    await expect(
      sql(
        `INSERT INTO public.events (name, year, active, nav_hidden)
         VALUES ('Pinned', 2029, false, ARRAY[$1])`,
        [row],
      ),
    ).rejects.toThrow(/events_nav_hidden_hideable/);
  });

  it("stores a toggleable row and hands it back through the public view", async () => {
    // The control the rejections above need: without it they would still pass
    // against a constraint that refused everything, and nothing would prove a
    // hidden row actually survives the trip the app reads it over.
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

  it("reads the public event view as the caller, not as its owner", async () => {
    // security_invoker went missing in 20260828120000's rebuild and came back in
    // the nav one. Nothing caught it going, which is the whole argument for
    // asserting it now.
    const [row] = await sql<{ reloptions: string[] | null }>(
      "SELECT reloptions FROM pg_class WHERE relname = 'events_public'",
    );
    expect((row.reloptions ?? []).join(",")).toContain("security_invoker=true");
  });
});
