// What the anon key can reach. The browser ships it, so anon is what an attacker gets free; this
// suite keeps the grants and policies from quietly changing.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asRole, closeDb, count, isDenied, IDS, seedEvent, sql, visibleRows } from "./helpers";

beforeAll(seedEvent);
afterAll(closeDb);

/** A secret card seeded through the owner, so the leak assertions have something to leak. */
const SECRET_CARD_ID = "00000000-0000-4000-8000-00000000ce01";
const PROMPT_RUN_ID = "00000000-0000-4000-8000-00000000ce02";
const OFFER_ID = "00000000-0000-4000-8000-00000000ce03";
const TRADE_ID = "00000000-0000-4000-8000-00000000ce04";
const COPY_ID = "00000000-0000-4000-8000-00000000ce05";

/** Tables the vault, leaderboard, live view and recap all read without a session. */
const PUBLIC_READ = [
  "public.participants",
  "public.events_public",
  "public.event_participants",
  "public.stations",
  "public.runs",
  "public.splits",
  "public.penalties",
  "public.draft_selections",
  "public.awards",
  "public.card_reactions",
  "public.card_comments",
  "public.event_archive_snapshots",
  // Completed trades are an announcement — the feed is the point. Public-safe by
  // construction rather than by filtering: see the redaction test below.
  "public.trades",
  // The one place a secret set's size is readable, and only once finished: public by design, since
  // trophies on player pages are the point.
  "public.collection_trophies",
];

/** Server-only tables. Each one leaks something specific if it becomes readable. */
const SERVER_ONLY = [
  // Salted PIN hashes for the commissioner console.
  "public.event_secrets",
  // Salted claim codes. Readable means anyone can claim any player.
  "public.member_codes",
  // The commissioner's grant ledger: who was quietly handed which card, which is
  // nobody else's business in a league that trades on scarcity.
  "public.admin_grants",
  // The secret ballot, before the reveal.
  "public.award_votes",
  // Shipped public and locked down by 20260724151735; asserted so no migration hands the grant
  // back.
  "public.audit_logs",
  "public.running_order_randomizations",
  // The date of the next launch and the card back that comes with it, both of them a surprise.
  "public.card_launch",
  // Which day has a special pack, and from which sets: the same surprise.
  "public.special_packs",
  // Which cards have a new introduction coming with it.
  "public.launch_films",
  // The printed code itself: whoever reads it is at the party.
  "public.party_sets",
  // Who was there, by the guest ids nobody else should see.
  "public.party_guests",
  // The secret card catalogue. Readable means one person with devtools reads the
  // whole set without opening a pack, and the feature is over.
  "public.secret_cards",
  // Worse than the catalogue: it leaks the card ids, who owns what, and the size
  // of the set from a row count against the roster.
  "public.secret_card_pulls",
  // The aggregate ("7 people have this card") is public and served by a server
  // function. These rows are not: they say who has never packed whom.
  "public.card_pulls",
  // Strictly worse than card_pulls: the same private collection, one row per copy,
  // with the finish on each.
  "public.card_copies",
  // The same private collection again, as a dated history of what was packed.
  "public.card_mints",
  // Which cards a person has been through adoption for — a ledger over the same
  // private collection, and one that says who ever played as a guest.
  "public.card_adoptions",
  // Unlike card_pulls there is no public aggregate over this at all — a pack
  // count is shown to the person it belongs to and to nobody else.
  "public.pack_opens",
  // What somebody holds and their price: readable, the shelf would be scrapeable with the public
  // key.
  "public.market_listings",
  // What somebody collected for showing up, which names the run they were on and
  // the pull it bought them. Readable means the secret ledger leaks sideways.
  "public.streak_milestone_claims",
  // Editable prompt sources and immutable authoring history are commissioner-only.
  "public.card_prompt_templates",
  "public.card_prompt_runs",
  // A pending offer names privately held cards; only the completed trade is public, and redacted.
  "public.trade_offers",
  "public.trade_offer_items",
  // A balance shows collection depth, and refs leak the secret ledger and everyone's spending.
  "public.dust_ledger",
  // Which phone became which player. A guest id is a device identity, so this
  // is a map from devices to names — the same thing account_identities holds.
  "public.claimed_guests",
];

describe("public reads", () => {
  it.each(PUBLIC_READ)("anon can read %s", async (table) => {
    expect(await visibleRows("anon", table)).not.toBeNull();
  });

  it("lets anon read on_clock_since, which is what makes the crowd clock tick", async () => {
    // A table-level grant covers new columns; the spectator timer breaks silently if that stops.
    const rows = await asRole<{ on_clock_since: string | null }>(
      "anon",
      "SELECT on_clock_since FROM public.event_participants",
    );
    expect(rows).not.toBeNull();
  });

  it("anon sees the seeded roster, not an empty result from a silent policy", async () => {
    const rows = await asRole<{ name: string }>(
      "anon",
      "SELECT name FROM public.participants ORDER BY name",
    );
    expect(rows.map((r) => r.name)).toEqual(["Alice", "Bob", "Carol", "Outsider"]);
  });

  it("anon can read the active event through the public view", async () => {
    const rows = await asRole<{ id: string }>(
      "anon",
      "SELECT id FROM public.events_public WHERE active",
    );
    expect(rows.map((r) => r.id)).toEqual([IDS.event]);
  });

  it("anon can read the events table itself — the PIN no longer lives there", async () => {
    // One migration hid the PIN columns, the next moved them to event_secrets and re-granted: both
    // must hold.
    expect(await visibleRows("anon", "public.events")).toBe(1);
  });

  it("has no PIN columns left on events for anyone to select", async () => {
    const rows = await sql<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'events'`,
    );
    const columns = rows.map((r) => r.column_name);
    expect(columns).not.toContain("pin_hash");
    expect(columns).not.toContain("pin_salt");
  });

  it("lets anon read a completed trade, which is what makes the feed a feed", async () => {
    // The positive control for `trades`: `visibleRows(...) !== null` passes on an empty table.
    await sql(
      `INSERT INTO public.trades
         (id, event_id, proposer_id, recipient_id, proposer_gave, recipient_gave)
       VALUES ($1, $2, $3, $4, '[{"kind":"secret"}]'::jsonb, '[{"kind":"secret"}]'::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [TRADE_ID, IDS.event, IDS.alice, IDS.bob],
    );
    const rows = await asRole<{ id: string }>("anon", "SELECT id FROM public.trades");
    expect(rows.map((r) => r.id)).toEqual([TRADE_ID]);
  });

  it("lets anon read a trophy, size and all", async () => {
    // Proves set sizes are deliberately readable; locking this down blanks every trophy shelf.
    await sql(
      `INSERT INTO public.collection_trophies
         (participant_id, collection_id, completed_on, size_at_completion, via)
       VALUES ($1, 'pets', current_date, 9, 'pull')
       ON CONFLICT (participant_id, collection_id) DO NOTHING`,
      [IDS.alice],
    );
    const rows = await asRole<{ collection_id: string; size_at_completion: number }>(
      "anon",
      "SELECT collection_id, size_at_completion FROM public.collection_trophies",
    );
    expect(rows).toEqual([{ collection_id: "pets", size_at_completion: 9 }]);
  });

  it("hides the private columns on runs while keeping the times readable", async () => {
    // 20260724151735 narrowed the runs grant to named columns: notes and the
    // idempotency key are not among them.
    const rows = await asRole("anon", "SELECT official_time_ms, status FROM public.runs");
    expect(Array.isArray(rows)).toBe(true);
    expect(await isDenied("anon", "SELECT client_key FROM public.runs")).toBe(true);
  });

  it("hides the private columns on penalties while keeping the public ones readable", async () => {
    // A table-wide re-grant once undid the column scoping; both directions keep it from leaking
    // again.
    const rows = await asRole("anon", "SELECT penalty_ms, reason FROM public.penalties");
    expect(Array.isArray(rows)).toBe(true);
    expect(await isDenied("anon", "SELECT notes FROM public.penalties")).toBe(true);
    expect(await isDenied("anon", "SELECT created_by FROM public.penalties")).toBe(true);
    expect(await isDenied("anon", "SELECT client_key FROM public.penalties")).toBe(true);
  });

  it("hides created_by on draft_selections while keeping the picks readable", async () => {
    const rows = await asRole(
      "anon",
      "SELECT participant_id, draft_position FROM public.draft_selections",
    );
    expect(Array.isArray(rows)).toBe(true);
    expect(await isDenied("anon", "SELECT created_by FROM public.draft_selections")).toBe(true);
  });
});

describe("server-only tables", () => {
  it.each(SERVER_ONLY)("anon cannot read %s", async (table) => {
    // Null means the read was refused outright; 0 rows would mean a policy is
    // filtering, which is also fine — what must never happen is rows coming back.
    const visible = await visibleRows("anon", table);
    expect(visible === null || visible === 0).toBe(true);
  });

  it.each(SERVER_ONLY)("authenticated cannot read %s either", async (table) => {
    const visible = await visibleRows("authenticated", table);
    expect(visible === null || visible === 0).toBe(true);
  });

  // Seeded through the owner, because the null-or-zero idiom passes vacuously on an empty table.
  it.each([
    [
      "a real PIN hash",
      "public.event_secrets",
      `INSERT INTO public.event_secrets (event_id, pin_salt, pin_hash)
       VALUES ($1, 'salt', 'hash') ON CONFLICT (event_id) DO NOTHING`,
      [IDS.event],
    ],
    [
      "a real claim code",
      "public.member_codes",
      `INSERT INTO public.member_codes (participant_id, code_salt, code_hash)
       VALUES ($1, 'salt', 'hash') ON CONFLICT (participant_id) DO NOTHING`,
      [IDS.alice],
    ],
    [
      "a real secret card",
      "public.secret_cards",
      `INSERT INTO public.secret_cards (id, name, flavour, art_path)
       VALUES ($1, 'Gary the Grill', 'Lit at 11am. Still going at 11pm.', 'secrets/x/art-1.webp')
       ON CONFLICT (id) DO NOTHING`,
      [SECRET_CARD_ID],
    ],
    [
      "a real prompt-history row",
      "public.card_prompt_runs",
      `INSERT INTO public.card_prompt_runs
         (id, template_slug, template_name_snapshot, event_id, subject_name, generated_prompt, kind)
       VALUES ($1, 'secret_pet', 'Secret Pet', $2, 'Pickles',
         'Create a sufficiently detailed secret pet card prompt for Pickles.', 'initial')
       ON CONFLICT (id) DO NOTHING`,
      [PROMPT_RUN_ID, IDS.event],
    ],
    [
      "who pulled what",
      "public.secret_card_pulls",
      `INSERT INTO public.secret_card_pulls (participant_id, secret_card_id, pulled_on)
       VALUES ($1, $2, current_date) ON CONFLICT DO NOTHING`,
      [IDS.alice, SECRET_CARD_ID],
    ],
    [
      "who has packed whom",
      "public.card_pulls",
      `INSERT INTO public.card_pulls (participant_id, event_participant_id)
       SELECT $1, id FROM public.event_participants LIMIT 1
       ON CONFLICT DO NOTHING`,
      [IDS.alice],
    ],
    [
      // card_copies is what made a finish tradeable, and it is the most detailed
      // private record in the app: one row per copy, with the roll on each.
      "the finish on each of somebody's copies",
      "public.card_copies",
      `INSERT INTO public.card_copies (participant_id, event_participant_id, edition, source)
       SELECT $1, id, 'platinum', 'backfill' FROM public.event_participants LIMIT 1`,
      [IDS.bob],
    ],
    [
      "how many packs somebody has opened",
      "public.pack_opens",
      `INSERT INTO public.pack_opens (participant_id, opened_on)
       VALUES ($1, current_date) ON CONFLICT DO NOTHING`,
      [IDS.alice],
    ],
    [
      "a streak milestone somebody has claimed",
      "public.streak_milestone_claims",
      `INSERT INTO public.streak_milestone_claims
         (participant_id, streak_started_on, milestone, claimed_on, reward_kind)
       VALUES ($1, current_date, 3, current_date, 'secret')`,
      [IDS.alice],
    ],
    [
      "the record of what somebody minted",
      "public.card_mints",
      `INSERT INTO public.card_mints (participant_id, minted_on, event_participant_id)
       SELECT $1, current_date, id FROM public.event_participants LIMIT 1`,
      [IDS.carol],
    ],
    [
      "somebody's dust",
      "public.dust_ledger",
      `INSERT INTO public.dust_ledger (participant_id, delta, reason)
       VALUES ($1, 25, 'dupe_secret')`,
      [IDS.alice],
    ],
    [
      "the date of the next launch",
      "public.card_launch",
      `INSERT INTO public.card_launch (goes_live_at) VALUES ($1::timestamptz)`,
      ["2099-01-01 05:01:00+00"],
    ],
    [
      "an introduction that waits",
      "public.launch_films",
      `INSERT INTO public.launch_films (art_path, goes_live_at) VALUES ($1, now())`,
      ["cards/alice.webp"],
    ],
    [
      "the day with a special pack",
      "public.special_packs",
      `INSERT INTO public.special_packs (day, card_count) VALUES ($1::date, 5)`,
      ["2099-01-01"],
    ],
    [
      "a printed code",
      "public.party_sets",
      `INSERT INTO public.party_sets (collection, code, closes_at) VALUES ($1, 'TESTC0DE99', now())`,
      ["pets"],
    ],
    [
      "who was at a party",
      "public.party_guests",
      `WITH party AS (
         INSERT INTO public.party_sets (collection, code, closes_at)
         VALUES ($1, 'TESTC0DE99', now()) ON CONFLICT DO NOTHING)
       INSERT INTO public.party_guests (collection, guest_id) VALUES ($1, gen_random_uuid())`,
      ["pets"],
    ],
    [
      "a cast ballot, before the reveal",
      "public.award_votes",
      `INSERT INTO public.award_votes (event_id, category, voter_participant_id, target_participant_id)
       VALUES ($1, 'mvp', $2, $3)
       ON CONFLICT (event_id, category, voter_participant_id) DO NOTHING`,
      [IDS.event, IDS.alice, IDS.bob],
    ],
  ] satisfies [string, string, string, unknown[]][])(
    "keeps %s out of a browser's reach",
    async (_, table, seed, params) => {
      await sql(seed, params);
      expect(await count(`FROM ${table}`)).toBeGreaterThan(0);
      for (const role of ["anon", "authenticated"] as const) {
        const visible = await visibleRows(role, table);
        expect(visible === null || visible === 0, role).toBe(true);
      }
    },
  );

  it("keeps a card on the market between the members who can see the shelf", async () => {
    // Seeded so there is something to leak. Two copies, one listed, so the write test below has an
    // unlisted copy and `isDenied` reaches the grant rather than a collision.
    await sql(
      `INSERT INTO public.card_copies (participant_id, event_participant_id, edition, source)
       SELECT $1, ep.id, e.edition, 'trade'
         FROM (SELECT id FROM public.event_participants ORDER BY running_order LIMIT 1) ep,
              (VALUES ('gold'), ('standard')) AS e(edition)`,
      [IDS.alice],
    );
    await sql(
      `INSERT INTO public.market_listings (event_id, seller_id, kind, card_copy_id, price)
       SELECT $1, $2, 'roster', id, 200
         FROM public.card_copies WHERE participant_id = $2 AND edition = 'gold'`,
      [IDS.event, IDS.alice],
    );
    expect(await sql("SELECT count(*)::int AS n FROM public.market_listings")).toEqual([{ n: 1 }]);
    const visible = await visibleRows("anon", "public.market_listings");
    expect(visible === null || visible === 0).toBe(true);
  });

  it("keeps a pending offer, and the cards staked on it, between the two people in it", async () => {
    // Seeded through the owner, because the null-or-zero idiom passes vacuously on an empty table.
    await sql(
      `INSERT INTO public.trade_offers (id, event_id, proposer_id, recipient_id)
       VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
      [OFFER_ID, IDS.event, IDS.alice, IDS.bob],
    );
    await sql(
      `INSERT INTO public.card_copies (id, participant_id, event_participant_id, edition, source)
       SELECT $1, $2, id, 'platinum', 'backfill'
         FROM public.event_participants ORDER BY running_order LIMIT 1
       ON CONFLICT (id) DO NOTHING`,
      [COPY_ID, IDS.alice],
    );
    await sql(
      `INSERT INTO public.trade_offer_items (offer_id, giver_side, kind, card_copy_id)
       VALUES ($1, 'proposer', 'roster', $2) ON CONFLICT DO NOTHING`,
      [OFFER_ID, COPY_ID],
    );
    expect(await sql("SELECT count(*)::int AS n FROM public.trade_offers")).toEqual([{ n: 1 }]);
    expect(await sql("SELECT count(*)::int AS n FROM public.trade_offer_items")).toEqual([
      { n: 1 },
    ]);

    for (const role of ["anon", "authenticated"] as const) {
      for (const table of ["public.trade_offers", "public.trade_offer_items"]) {
        const visible = await visibleRows(role, table);
        expect(visible === null || visible === 0).toBe(true);
      }
    }
  });
});

describe("anon has no write grant anywhere", () => {
  // Every app write runs as service_role; if anon could write, the require-auth guards would be
  // decorative.
  const WRITES: [string, string, unknown[]][] = [
    [
      "insert trash talk",
      `INSERT INTO public.card_comments (event_participant_id, participant_id, body)
       SELECT id, $1, 'anon was here' FROM public.event_participants LIMIT 1`,
      [IDS.alice],
    ],
    [
      "insert a reaction",
      `INSERT INTO public.card_reactions (event_participant_id, participant_id, emoji)
       SELECT id, $1, '🔥' FROM public.event_participants LIMIT 1`,
      [IDS.alice],
    ],
    ["update a run time", "UPDATE public.runs SET official_time_ms = 1", []],
    ["delete a run", "DELETE FROM public.runs", []],
    ["scratch a player", "UPDATE public.event_participants SET participation_status = 'scratched'", []], // prettier-ignore
    ["unlock the results", "UPDATE public.events SET results_locked = false", []],
    ["take a row off everybody's bottom bar", "UPDATE public.events SET nav_hidden = ARRAY['board']", []], // prettier-ignore
    ["rename a player", "UPDATE public.participants SET name = 'pwned'", []],
    ["publish an award", "INSERT INTO public.awards (event_id, award_name) VALUES ($1, 'MVP')", [IDS.event]], // prettier-ignore
    ["stuff the ballot", "INSERT INTO public.award_votes (event_id, category, voter_participant_id, target_participant_id) VALUES ($1, 'mvp', $2, $2)", [IDS.event, IDS.alice]], // prettier-ignore
    ["issue itself a claim code", "INSERT INTO public.member_codes (participant_id, code_salt, code_hash) VALUES ($1, 's', 'h')", [IDS.bob]], // prettier-ignore
    ["set its own event PIN", "INSERT INTO public.event_secrets (event_id, pin_salt, pin_hash) VALUES ($1, 's', 'h')", [IDS.event]], // prettier-ignore
    ["print itself a secret card", "INSERT INTO public.secret_cards (name, art_path) VALUES ('Pwned', 'secrets/x/art.webp')", []], // prettier-ignore
    ["grant itself a secret pull", "INSERT INTO public.secret_card_pulls (participant_id, secret_card_id, pulled_on) SELECT $1, id, current_date FROM public.secret_cards LIMIT 1", [IDS.alice]], // prettier-ignore
    ["credit itself a card pull", "INSERT INTO public.card_pulls (participant_id, event_participant_id) SELECT $1, id FROM public.event_participants LIMIT 1", [IDS.alice]], // prettier-ignore
    // Bob on a past date: Alice's today row exists, and a key collision would pass `isDenied`
    // falsely.
    ["inflate its own pack count", "INSERT INTO public.pack_opens (participant_id, opened_on) VALUES ($1, current_date - 30)", [IDS.bob]], // prettier-ignore
    // Anon can read `trades`, so say the grant is read-only: a forged row is a fake trade in the
    // feed.
    ["announce a trade that never happened", "INSERT INTO public.trades (event_id, proposer_id, recipient_id) VALUES ($1, $2, $3)", [IDS.event, IDS.alice, IDS.bob]], // prettier-ignore
    ["plant an offer in somebody's inbox", "INSERT INTO public.trade_offers (event_id, proposer_id, recipient_id) VALUES ($1, $2, $3)", [IDS.event, IDS.alice, IDS.bob]], // prettier-ignore
    ["stake a card on an offer", "INSERT INTO public.trade_offer_items (offer_id, giver_side, kind, card_copy_id) VALUES ($1, 'proposer', 'roster', $2)", [OFFER_ID, COPY_ID]], // prettier-ignore
    ["mint itself a platinum copy", "INSERT INTO public.card_copies (participant_id, event_participant_id, edition) SELECT $1, id, 'platinum' FROM public.event_participants LIMIT 1", [IDS.alice]], // prettier-ignore
    ["upgrade the finish on a copy", "UPDATE public.card_copies SET edition = 'platinum'", []], // prettier-ignore
    // Carol: Alice already has a dupe_secret row, and dust_ledger_earn_once would pass `isDenied`
    // falsely.
    ["credit itself dust", "INSERT INTO public.dust_ledger (participant_id, delta, reason) VALUES ($1, 9999, 'admin_adjust')", [IDS.carol]], // prettier-ignore
    // Bob: Carol's row exists, and a primary-key collision would pass `isDenied` falsely.
    ["forge itself a mint record", "INSERT INTO public.card_mints (participant_id, minted_on, event_participant_id) SELECT $1, current_date, id FROM public.event_participants LIMIT 1", [IDS.bob]], // prettier-ignore
    ["erase a mint record", "DELETE FROM public.card_mints", []], // prettier-ignore
    ["spend nobody's dust but its own", "UPDATE public.dust_ledger SET delta = 9999", []], // prettier-ignore
    // The unlisted copy: shelving the listed one would collide and pass `isDenied` falsely.
    ["shelve somebody else's card", "INSERT INTO public.market_listings (seller_id, kind, card_copy_id, price) SELECT $1, 'roster', cc.id, 1 FROM public.card_copies cc WHERE NOT EXISTS (SELECT 1 FROM public.market_listings l WHERE l.card_copy_id = cc.id) LIMIT 1", [IDS.bob]], // prettier-ignore
    ["mark a listing sold without paying for it", "UPDATE public.market_listings SET status = 'sold'", []], // prettier-ignore
    // The whole swap runs inside accept_trade_offer as service_role. Reaching the
    // status column directly would take both people's cards out of the loop.
    ["accept somebody else's offer", "UPDATE public.trade_offers SET status = 'accepted'", []], // prettier-ignore
    // Read-only like `trades`: a forged row announces a set never finished. Carol and an unused set
    // id, so it cannot pass by collision.
    ["award itself a trophy it never earned", "INSERT INTO public.collection_trophies (participant_id, collection_id, completed_on, size_at_completion, via) VALUES ($1, 'wags', current_date, 3, 'pull')", [IDS.carol]], // prettier-ignore
    ["inflate a set it did finish", "UPDATE public.collection_trophies SET size_at_completion = 99", []], // prettier-ignore
  ];

  it.each(WRITES)("anon cannot %s", async (_label, statement, params) => {
    expect(await isDenied("anon", statement, params)).toBe(true);
  });

  it.each(WRITES)("authenticated cannot %s either", async (_label, statement, params) => {
    // There is no per-user login in this app, so `authenticated` should be no
    // more privileged than `anon`.
    expect(await isDenied("authenticated", statement, params)).toBe(true);
  });

  it("leaves the data untouched after every refused write", async () => {
    const [{ n }] = await sql<{ n: number }>(
      "SELECT count(*)::int AS n FROM public.participants WHERE name = 'pwned'",
    );
    expect(n).toBe(0);
  });
});

describe("the trading RPCs are service_role only", () => {
  // SECURITY DEFINER functions bypass the table denials, so the REVOKE beside each is the only
  // guard. These four are the undo path: the new RPC and the three it relies on.
  const TRADE_RPCS: [label: string, call: string, params: unknown[]][] = [
    // From anon, this would push somebody's declined offer back into their inbox at will.
    ["put a settled offer back", "SELECT public.reopen_trade_offer($1, $2, 60)", [OFFER_ID, IDS.bob]], // prettier-ignore
    // Read-only, and each one still answers a question about somebody's private
    // collection — which of your cards you hold two of, and what an offer stakes.
    ["ask whether a card is a spare", "SELECT public.trade_item_is_spare($1, 'roster', $2, NULL)", [IDS.alice, COPY_ID]], // prettier-ignore
    ["ask what an offer stakes", "SELECT public.trade_leaves_a_copy($1)", [OFFER_ID]], // prettier-ignore
    ["ask whether an offer has two sides", "SELECT public.trade_has_both_sides($1)", [OFFER_ID]], // prettier-ignore
  ];

  it.each(TRADE_RPCS)("anon cannot %s", async (_label, call, params) => {
    expect(await isDenied("anon", call, params)).toBe(true);
  });

  it.each(TRADE_RPCS)("authenticated cannot %s either", async (_label, call, params) => {
    expect(await isDenied("authenticated", call, params)).toBe(true);
  });

  // The positive control over the same list, since `isDenied` counts a mistyped name as denied.
  // Every call returns: reopen answers `resolved`, the rest are predicates.
  it.each(TRADE_RPCS)(
    "service_role can %s, which is the point of the grant",
    async (_label, call, params) => {
      // Seeded here: reopen raises on a missing offer, failing this for reasons unrelated to
      // grants.
      await sql(
        `INSERT INTO public.trade_offers (id, event_id, proposer_id, recipient_id)
       VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
        [OFFER_ID, IDS.event, IDS.alice, IDS.bob],
      );
      expect(await isDenied("service_role", call, params)).toBe(false);
    },
  );
});

describe("service_role", () => {
  it("bypasses RLS, which is why the server-side guards carry the whole load", async () => {
    const rows = await asRole<{ n: string }>(
      "service_role",
      "SELECT count(*)::text AS n FROM public.event_secrets",
    );
    expect(Number(rows[0].n)).toBeGreaterThan(0);
  });

  it("can write where anon cannot", async () => {
    expect(
      await isDenied("service_role", "UPDATE public.participants SET nickname = nickname"),
    ).toBe(false);
  });
});
