// A guest's reactions and comments, carried onto the player they claim.
//
// The two identity columns dedup independently — one unique for members, a
// partial one for guest keys — so a 🔥 left as a guest and a 🔥 tapped after
// claiming were two rows the database was happy to hold. toggleReaction only
// looks under the identity of the request, and a member session always wins, so
// the guest one could never be taken back off. These pin the claim moving them.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, IDS, newClient, seedEvent, sql } from "./helpers";

const GUEST = "00000000-0000-4000-8000-00000000de05";
const OTHER_GUEST = "00000000-0000-4000-8000-00000000de06";
const USER = "00000000-0000-4000-8000-00000000ac05";

afterAll(closeDb);
beforeEach(seedEvent);

const REFUSED = /belongs to a player now/;

/**
 * Resolves once another connection is parked on a lock, which is the state the
 * race needs before the holder lets go. Without the fix nothing ever blocks, so
 * the poll gives up after a couple of seconds and the assertions fail on the
 * unfixed behaviour instead of hanging.
 */
async function settle(): Promise<void> {
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    const [row] = await sql<{ waiting: number }>(
      `SELECT count(*)::int AS waiting FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (row.waiting > 0) return;
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Bob's card: the one everybody below is reacting to. */
async function card(): Promise<string> {
  const [row] = await sql<{ id: string }>(
    "SELECT id::text FROM public.event_participants WHERE event_id = $1 AND participant_id = $2",
    [IDS.event, IDS.bob],
  );
  return row.id;
}

type Statement = [text: string, params: unknown[]];

const CLAIM = "SELECT public.claim_guest_social($1, $2)";
const claimSocial = (participant: string | null, guest: string | null): Statement => [
  CLAIM,
  [participant, guest],
];
const guestReaction = (ep: string, emoji: string, guest = GUEST): Statement => [
  `INSERT INTO public.card_reactions (event_participant_id, guest_key, guest_name, emoji)
   VALUES ($1, $2, 'Guest', $3)`,
  [ep, guest, emoji],
];
const memberReaction = (ep: string, emoji: string, participant = IDS.alice): Statement => [
  `INSERT INTO public.card_reactions (event_participant_id, participant_id, emoji)
   VALUES ($1, $2, $3)`,
  [ep, participant, emoji],
];

const guestReacts = (...args: Parameters<typeof guestReaction>) => sql(...guestReaction(...args));
const memberReacts = (...args: Parameters<typeof memberReaction>) =>
  sql(...memberReaction(...args));

async function guestComments(ep: string, body: string, guest = GUEST) {
  await sql(
    `INSERT INTO public.card_comments (event_participant_id, guest_key, guest_name, body)
     VALUES ($1, $2, 'Guest', $3)`,
    [ep, guest, body],
  );
}

/**
 * Holds `holder` open in one transaction while `waiter` runs on another
 * connection, then commits the holder and reports how the waiter ended.
 */
async function race(holder: Statement, waiter: Statement): Promise<Error | null> {
  const first = await newClient();
  const second = await newClient();
  try {
    await first.query("BEGIN");
    await first.query(...holder);
    // Attached now so the rejection is never briefly unhandled.
    const outcome = second.query(...waiter).then(
      () => null,
      (e: Error) => e,
    );
    await settle();
    await first.query("COMMIT");
    return await outcome;
  } finally {
    await first.end();
    await second.end();
  }
}

type Row = { participant_id: string | null; guest_key: string | null; guest_name: string | null };

const ALICES = { participant_id: IDS.alice, guest_key: null, guest_name: null };

function reactions() {
  return sql<Row & { emoji: string }>(
    `SELECT participant_id::text, guest_key, guest_name, emoji
       FROM public.card_reactions ORDER BY emoji COLLATE "C", guest_key NULLS FIRST`,
  );
}

function comments() {
  return sql<Row & { body: string }>(
    `SELECT participant_id::text, guest_key, guest_name, body
       FROM public.card_comments ORDER BY body`,
  );
}

describe("claim_guest_social", () => {
  it("files the guest's reactions and comments under the player", async () => {
    const ep = await card();
    await guestReacts(ep, "🔥");
    await guestComments(ep, "slow");

    const [res] = await sql<{ claim_guest_social: number }>(...claimSocial(IDS.alice, GUEST));
    expect(res.claim_guest_social).toBe(2);

    expect(await reactions()).toEqual([{ ...ALICES, emoji: "🔥" }]);
    expect(await comments()).toEqual([{ ...ALICES, body: "slow" }]);
  });

  it("keeps one reaction when the player already made the same one", async () => {
    // Moved as-is this would trip the member unique and take the whole claim
    // down with it. It is the same reaction twice, so the guest copy goes.
    const ep = await card();
    await guestReacts(ep, "🔥");
    await guestReacts(ep, "💀");
    await memberReacts(ep, "🔥");

    await sql(...claimSocial(IDS.alice, GUEST));

    expect(await reactions()).toEqual([
      { ...ALICES, emoji: "💀" },
      { ...ALICES, emoji: "🔥" },
    ]);
  });

  it("leaves the reaction where toggleReaction will find it", async () => {
    // The reported sequence: react as a guest, claim, tap the same emoji. The
    // member's toggle looks under participant_id only, so the row has to be
    // there — and a second one can no longer be inserted beside it.
    const ep = await card();
    await guestReacts(ep, "🔥");

    await sql(...claimSocial(IDS.alice, GUEST));

    const found = await sql(
      `SELECT id FROM public.card_reactions
        WHERE event_participant_id = $1 AND emoji = '🔥' AND participant_id = $2`,
      [ep, IDS.alice],
    );
    expect(found).toHaveLength(1);
    await expect(memberReacts(ep, "🔥")).rejects.toThrow(/duplicate key/);
  });

  it("leaves somebody else's rows alone", async () => {
    const ep = await card();
    await guestReacts(ep, "🔥", OTHER_GUEST);
    await guestComments(ep, "not mine", OTHER_GUEST);
    await memberReacts(ep, "🐐", IDS.carol);

    await sql(...claimSocial(IDS.alice, GUEST));

    const theirs = { participant_id: null, guest_key: OTHER_GUEST, guest_name: "Guest" };
    expect(await reactions()).toEqual([
      { participant_id: IDS.carol, guest_key: null, guest_name: null, emoji: "🐐" },
      { ...theirs, emoji: "🔥" },
    ]);
    expect(await comments()).toEqual([{ ...theirs, body: "not mine" }]);
  });

  it("moves nothing for a player the league has never heard of, or a missing id", async () => {
    const ep = await card();
    await guestReacts(ep, "🔥");

    for (const [participant, guest] of [
      ["00000000-0000-4000-8000-00000000dead", GUEST],
      [null, GUEST],
      [IDS.alice, null],
    ]) {
      const [res] = await sql<{ claim_guest_social: number }>(...claimSocial(participant, guest));
      expect(res.claim_guest_social).toBe(0);
    }
    const [row] = await reactions();
    expect(row.guest_key).toBe(GUEST);
  });
});

describe("every way a guest becomes a player", () => {
  // Not just the helper: each of the three flows that fold a guest has to call
  // it, or the flow it was left out of still doubles reactions.
  const flows: [string, () => Promise<unknown>][] = [
    [
      "attach_device_to_player",
      () => sql("SELECT public.attach_device_to_player($1, $2)", [IDS.alice, GUEST]),
    ],
    [
      "bind_account_to_player",
      async () => {
        await sql("INSERT INTO public.account_identities (user_id, guest_id) VALUES ($1, $2)", [
          USER,
          GUEST,
        ]);
        await sql("SELECT public.bind_account_to_player($1, $2)", [USER, IDS.alice]);
      },
    ],
    [
      "merge_guests_into_collector",
      () => sql("SELECT public.merge_guests_into_collector($1, $2)", [IDS.alice, [GUEST]]),
    ],
  ];

  it.each(flows)("%s carries the guest's reactions and comments", async (_name, run) => {
    const ep = await card();
    await guestReacts(ep, "🔥");
    await memberReacts(ep, "😂");
    await guestReacts(ep, "😂");
    await guestComments(ep, "slow");

    await run();

    expect(await reactions()).toEqual([
      { ...ALICES, emoji: "🔥" },
      { ...ALICES, emoji: "😂" },
    ]);
    expect(await comments()).toEqual([{ ...ALICES, body: "slow" }]);
  });
});

describe("after the claim", () => {
  it("refuses a guest id that has been claimed, but still lets one nobody has claimed join in", async () => {
    // Refused rather than refiled: a rescued phone can still be acting as a
    // guest, and filing its writes under the player would let a guest token
    // post in the player's name.
    const ep = await card();
    await sql(...claimSocial(IDS.alice, GUEST));

    await expect(guestReacts(ep, "🔥")).rejects.toThrow(REFUSED);
    await expect(guestComments(ep, "slow")).rejects.toThrow(REFUSED);
    expect(await reactions()).toEqual([]);
    expect(await comments()).toEqual([]);

    await guestReacts(ep, "🔥", OTHER_GUEST);
    await guestComments(ep, "fresh", OTHER_GUEST);
    expect(await reactions()).toHaveLength(1);
    expect(await comments()).toHaveLength(1);
  });

  it("files a guest claimed twice under whoever claimed it last", async () => {
    await sql(...claimSocial(IDS.alice, GUEST));
    await sql(...claimSocial(IDS.carol, GUEST));

    expect(
      await sql("SELECT guest_id::text, participant_id::text FROM public.claimed_guests"),
    ).toEqual([{ guest_id: GUEST, participant_id: IDS.carol }]);
  });
});

describe("racing the claim", () => {
  it("moves a guest write that was still in flight when the claim began", async () => {
    // Its insert had not committed when the claim's UPDATE took its snapshot,
    // so the claim missed it and it committed under the guest key — orphaned.
    const ep = await card();
    expect(await race(guestReaction(ep, "🔥"), claimSocial(IDS.alice, GUEST))).toBeNull();
    expect(await reactions()).toEqual([{ ...ALICES, emoji: "🔥" }]);
  });

  it("refuses a guest write that queued behind the claim", async () => {
    // The other ordering. Waiting on the lock alone would let it commit under
    // the guest key the moment the claim let go.
    const ep = await card();
    const outcome = await race(claimSocial(IDS.alice, GUEST), guestReaction(ep, "🔥"));
    expect(outcome).toBeInstanceOf(Error);
    expect(outcome?.message).toMatch(REFUSED);
    expect(await reactions()).toEqual([]);
  });

  it("does not fail the claim when the player makes the same reaction at that moment", async () => {
    // The player's other phone inserted between the claim's duplicate check and
    // its move, and the member unique rolled the whole claim back.
    const ep = await card();
    await guestReacts(ep, "🔥");
    expect(await race(memberReaction(ep, "🔥"), claimSocial(IDS.alice, GUEST))).toBeNull();
    expect(await reactions()).toEqual([{ ...ALICES, emoji: "🔥" }]);
  });
});
