// Reactions, trash talk, and the secret ballot.
//
// Reactions and comments are public by design; award votes are not. The
// authorization on each of these matters, because every one of them runs as
// service_role with RLS out of the picture.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, guestHeaders, memberHeaders } from "@/test/server-fn";
import {
  signAccountAdminToken,
  signAdminToken,
  signGuestToken,
  signMemberToken,
} from "./session.server";
import { AWARD_CATEGORIES } from "./awards";

let mock = createSupabaseMock();

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";
const OTHER_EVENT_ID = "00000000-0000-4000-8000-0000000000ee";
const CARD_ID = "00000000-0000-4000-8000-000000000011";
const ME = "00000000-0000-4000-8000-0000000000aa";
const THEM = "00000000-0000-4000-8000-0000000000bb";
const COMMENT_ID = "00000000-0000-4000-8000-000000000022";

function withDb(responses: SupabaseResponses = {}) {
  mock = createSupabaseMock(responses);
}

const asMe = () => memberHeaders(signMemberToken(ME).token);
const asAdmin = (eventId = EVENT_ID) => adminHeaders(signAdminToken(eventId).token);
const GUEST = "guest-1";
const asGuest = (id = GUEST) => guestHeaders(signGuestToken(id).token);

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  withDb();
});

type Mod = typeof import("./social.functions");

async function call<T = unknown>(name: keyof Mod, data: unknown, headers?: Record<string, string>) {
  const mod = await import("./social.functions");
  return callServerFn<T>(mod[name] as Parameters<typeof callServerFn>[0], { data, headers });
}

const ANYONE = "Claim your player or add a name to join in";
const ADMIN_ONLY = "Admin PIN required";
const event = { eventId: EVENT_ID };

describe("getEventSocial", () => {
  const social = (headers?: Record<string, string>) =>
    call<{ comments: { mine: boolean }[] }>("getEventSocial", event, headers);

  it("returns empty lists for an event with no participants, without a session", async () => {
    // Readable by anybody: attribution is the point.
    withDb({ "event_participants.select": { data: [] } });
    expect(await social()).toEqual({ reactions: [], comments: [] });
  });

  it("scopes reactions and comments to this event's cards", async () => {
    withDb({
      "event_participants.select": { data: [{ id: CARD_ID }] },
      "card_reactions.select": { data: [{ id: "r1", emoji: "🔥" }] },
      "card_comments.select": { data: [{ id: "c1", body: "hi" }] },
    });
    expect(await social()).toEqual({
      reactions: [{ id: "r1", emoji: "🔥", mine: false }],
      comments: [{ id: "c1", body: "hi", mine: false }],
    });
    for (const table of ["card_reactions", "card_comments"]) {
      const [read] = mock.callsFor(table, "select");
      expect(read.filters.find((f) => f.method === "in")?.args).toEqual([
        "event_participant_id",
        [CARD_ID],
      ]);
    }
  });

  it("never returns guest_key, but marks the caller's own rows from the signed guest token", async () => {
    // A public key is an identity anyone can wear.
    withDb({
      "event_participants.select": { data: [{ id: CARD_ID }] },
      "card_reactions.select": { data: [{ id: "r1", emoji: "🔥", guest_key: GUEST }] },
      "card_comments.select": { data: [{ id: "c1", body: "hi", guest_key: GUEST }] },
    });
    const anonymous = await social();
    expect(JSON.stringify(anonymous)).not.toContain(GUEST);
    expect(anonymous.comments[0].mine).toBe(false);
    expect((await social(asGuest())).comments[0].mine).toBe(true);
  });
});

describe("toggleReaction", () => {
  const toggle = (emoji = "🔥", headers: Record<string, string> | undefined = asMe(), extra = {}) =>
    call("toggleReaction", { eventParticipantId: CARD_ID, emoji, ...extra }, headers);

  it("requires a member or guest identity", async () => {
    await expect(toggle("🔥", {})).rejects.toThrow(ANYONE);
  });

  it("adds a reaction that is not there yet, for the token holder whatever the payload claims", async () => {
    withDb({ "card_reactions.select": { data: null } });
    expect(await toggle("🔥", asMe(), { participantId: THEM })).toEqual({
      ok: true,
      reacted: true,
    });
    expect(mock.callsFor("card_reactions", "insert")[0].payload).toEqual({
      event_participant_id: CARD_ID,
      participant_id: ME,
      emoji: "🔥",
    });
  });

  it("removes a reaction it already owns", async () => {
    withDb({ "card_reactions.select": { data: { id: "r1" } } });
    expect(await toggle()).toEqual({ ok: true, reacted: false });
    expect(mock.callsFor("card_reactions", "delete")).toHaveLength(1);
  });

  it("only accepts the six league reactions", async () => {
    await expect(toggle("🍕")).rejects.toThrow();
    await expect(toggle("")).rejects.toThrow();
  });

  it("surfaces an insert failure", async () => {
    withDb({
      "card_reactions.select": { data: null },
      "card_reactions.insert": { error: { message: "unique violation" } },
    });
    await expect(toggle()).rejects.toBeTruthy();
  });
});

describe("postComment", () => {
  const post = (body: string, headers: Record<string, string> | undefined = asMe()) =>
    call("postComment", { eventParticipantId: CARD_ID, body }, headers);

  beforeEach(() => withDb({ "card_comments.insert": { data: { id: COMMENT_ID }, error: null } }));

  it("requires a member or guest identity", async () => {
    await expect(post("hi", {})).rejects.toThrow(ANYONE);
  });

  it("stores the trimmed comment against the token holder", async () => {
    expect(await post("   get wrecked   ")).toEqual({ ok: true, comment: { id: COMMENT_ID } });
    expect(mock.callsFor("card_comments", "insert")[0].payload).toEqual({
      event_participant_id: CARD_ID,
      participant_id: ME,
      body: "get wrecked",
    });
  });

  it("takes 1 to 280 characters after trimming", async () => {
    for (const body of ["x", "x".repeat(280)]) {
      await expect(post(body)).resolves.toMatchObject({ ok: true });
    }
    for (const body of ["", "   ", "x".repeat(281)]) await expect(post(body)).rejects.toThrow();
  });
});

describe("deleteComment", () => {
  const del = (headers?: Record<string, string>, extra = {}) =>
    call("deleteComment", { commentId: COMMENT_ID, ...extra }, headers);
  const deleted = () => mock.callsFor("card_comments", "delete").length;

  function commentBy(
    participantId: string | null,
    eventId: string | null = EVENT_ID,
    guest_key?: string,
  ) {
    return {
      "card_comments.select": {
        data: {
          id: COMMENT_ID,
          participant_id: participantId,
          ...(guest_key ? { guest_key } : {}),
          event_participant: eventId ? { event_id: eventId } : null,
        },
        error: null,
      },
    };
  }

  it("is a no-op for a comment that no longer exists", async () => {
    withDb({ "card_comments.select": { data: null } });
    expect(await del(asMe())).toEqual({ ok: true });
    expect(deleted()).toBe(0);
  });

  it.each([
    ["your own trash talk", commentBy(ME), () => asMe()],
    [
      "a guest's own, matched on the signed token",
      commentBy(null, EVENT_ID, GUEST),
      () => asGuest(),
    ],
    ["anyone's, as the commissioner", commentBy(THEM), () => asAdmin()],
  ])("lets you delete %s", async (_l, row, headers) => {
    withDb(row);
    expect(await del(headers())).toEqual({ ok: true });
    expect(deleted()).toBe(1);
    // A PIN token never needs the admin list.
    expect(mock.callsFor("admin_accounts", "select")).toHaveLength(0);
  });

  it("refuses someone else's, and any request with no session at all", async () => {
    withDb(commentBy(THEM));
    await expect(del(asMe())).rejects.toThrow("Not your comment");
    withDb(commentBy(ME));
    await expect(del()).rejects.toThrow("Not your comment");
    expect(deleted()).toBe(0);
  });

  it("refuses a guest key lifted from someone else's comment", async () => {
    // The old shape trusted `guest.key` off the request body, so anyone who read
    // a key out of the public feed could delete that guest's trash talk.
    withDb(commentBy(null, EVENT_ID, GUEST));
    await expect(
      del(asGuest("someone-else"), { guest: { key: GUEST, name: "impostor" } }),
    ).rejects.toThrow("Not your comment");
    expect(deleted()).toBe(0);
  });

  describe("with an account-minted admin token", () => {
    const ACCOUNT = "00000000-0000-4000-8000-0000000000cc";
    const asAccountAdmin = () => adminHeaders(signAccountAdminToken(ACCOUNT, EVENT_ID).token);

    it.each([
      // The token stays signed for hours after revocation; the list is the truth.
      ["refuses once the account has left the admin list", { data: null }, "Not your comment"],
      [
        "fails closed when the list cannot be read",
        { data: null, error: { message: "boom" } },
        "Could not confirm admin access",
      ],
    ])("%s", async (_l, list, error) => {
      withDb({ ...commentBy(THEM), "admin_accounts.select": list });
      await expect(del(asAccountAdmin())).rejects.toThrow(error);
      expect(deleted()).toBe(0);
    });

    it("deletes while the account is still on the list", async () => {
      withDb({ ...commentBy(THEM), "admin_accounts.select": { data: { user_id: ACCOUNT } } });
      expect(await del(asAccountAdmin())).toEqual({ ok: true });
      expect(deleted()).toBe(1);
    });
  });

  it("authorises against the comment's own event, not one the caller names", async () => {
    // An admin for event A must not be able to delete comments on event B.
    // The handler reads event_id off the joined row precisely for this.
    withDb(commentBy(THEM, OTHER_EVENT_ID));
    await expect(del(asAdmin(EVENT_ID))).rejects.toThrow();
    expect(deleted()).toBe(0);
  });

  it("falls back to ownership when the comment's event cannot be resolved", async () => {
    // No event id means no admin claim can apply, so the caller has to own it.
    // An admin token alone does not own the comment, so it is rejected.
    withDb(commentBy(THEM, null));
    await expect(del(asAdmin())).rejects.toThrow("Not your comment");
    await expect(del({ ...asAdmin(), ...asMe() })).rejects.toThrow("Not your comment");

    withDb(commentBy(ME, null));
    await expect(del(asMe())).resolves.toEqual({ ok: true });
  });
});

describe("award voting", () => {
  it("keeps a ballot private to its voter, and needs a member token", async () => {
    withDb({ "award_votes.select": { data: [{ category: "mvp", target_participant_id: THEM }] } });
    await call("getMyAwardVotes", event, asMe());
    expect(mock.eqValue(mock.callsFor("award_votes", "select")[0], "voter_participant_id")).toBe(
      ME,
    );
    await expect(call("getMyAwardVotes", event)).rejects.toThrow("Claim your player first");
  });

  describe("castAwardVote", () => {
    const validVote = { eventId: EVENT_ID, category: "mvp", targetParticipantId: THEM };
    const cast = (over = {}, headers: Record<string, string> | undefined = asMe()) =>
      call("castAwardVote", { ...validVote, ...over }, headers);

    it("requires a claimed player", async () => {
      await expect(cast({}, {})).rejects.toThrow("Claim your player first");
    });

    it("rejects a category that is not a real award", async () => {
      await expect(cast({ category: "best_hair" })).rejects.toThrow("Unknown award category");
      expect(mock.client.rpc).not.toHaveBeenCalled();
    });

    it("goes through the locking RPC as the token holder, whatever the payload claims", async () => {
      // The RPC locks the event row and re-checks awards_locked, so a vote
      // cannot slip in between close_award_voting's check and its tally.
      await cast({ voterParticipantId: THEM });
      expect(mock.client.rpc).toHaveBeenCalledWith("cast_award_vote", {
        _event_id: EVENT_ID,
        _category: "mvp",
        _voter_participant_id: ME,
        _target_participant_id: THEM,
      });
      expect(mock.callsFor("award_votes", "insert")).toHaveLength(0);
    });

    it("surfaces the RPC's own refusal, e.g. voting once it is locked", async () => {
      withDb({ "rpc.cast_award_vote": { error: { message: "voting is closed" } } });
      await expect(cast()).rejects.toThrow("voting is closed");
    });

    it("accepts every published category", async () => {
      for (const category of AWARD_CATEGORIES) {
        await expect(cast({ category: category.id })).resolves.toEqual({ ok: true });
      }
    });
  });

  it.each(["getAwardTally", "closeAwardVoting", "reopenAwardVoting"] as const)(
    "%s is commissioner-only, so the room cannot see or steer the reveal",
    async (name) => {
      await expect(call(name, event)).rejects.toThrow(ADMIN_ONLY);
      await expect(call(name, event, asMe())).rejects.toThrow(ADMIN_ONLY);
    },
  );

  it("tallies votes per category per nominee, and an empty tally before anyone votes", async () => {
    expect(await call("getAwardTally", event, asAdmin())).toEqual({ tally: {}, totalVotes: 0 });
    withDb({
      "award_votes.select": {
        data: [
          { category: "mvp", target_participant_id: ME },
          { category: "mvp", target_participant_id: ME },
          { category: "mvp", target_participant_id: THEM },
          { category: "clutch", target_participant_id: THEM },
        ],
      },
    });
    expect(await call("getAwardTally", event, asAdmin())).toEqual({
      tally: { mvp: { [ME]: 2, [THEM]: 1 }, clutch: { [THEM]: 1 } },
      totalVotes: 4,
    });
  });

  describe("closeAwardVoting / reopenAwardVoting", () => {
    it("hands the RPC every category, so nothing is silently unpublishable", async () => {
      withDb({ "rpc.close_award_voting": { data: 6 } });
      expect(await call("closeAwardVoting", event, asAdmin())).toEqual({ ok: true, published: 6 });
      expect(mock.client.rpc).toHaveBeenCalledWith("close_award_voting", {
        _event_id: EVENT_ID,
        _categories: AWARD_CATEGORIES.map((c) => ({ id: c.id, label: c.label })),
      });
    });

    it("reports zero published when the RPC returns nothing", async () => {
      expect(await call("closeAwardVoting", event, asAdmin())).toEqual({ ok: true, published: 0 });
    });

    it("surfaces an RPC failure instead of claiming success", async () => {
      withDb({ "rpc.close_award_voting": { error: { message: "already locked" } } });
      await expect(call("closeAwardVoting", event, asAdmin())).rejects.toThrow("already locked");
    });

    it("reopens through its own RPC", async () => {
      expect(await call("reopenAwardVoting", event, asAdmin())).toEqual({ ok: true });
      expect(mock.client.rpc).toHaveBeenCalledWith("reopen_award_voting", { _event_id: EVENT_ID });
    });
  });

  describe("getAwards", () => {
    it("is public — this is what renders on cards and the recap", async () => {
      withDb({
        "events.select": { data: { awards_locked: true }, error: null },
        "awards.select": { data: [{ id: "a1", award_name: "MVP" }] },
      });
      await expect(call("getAwards", event)).resolves.toEqual({
        awards: [{ id: "a1", award_name: "MVP" }],
        lockedAtRead: true,
      });
    });

    it("returns an empty list before anything is published", async () => {
      await expect(call("getAwards", event)).resolves.toEqual({ awards: [], lockedAtRead: false });
    });

    it("reads the lock before the rows, and reports an unlocked event as not yet counted", async () => {
      // close_award_voting inserts the awards and only then sets awards_locked,
      // inside one transaction. Reading the flag first is what makes
      // `lockedAtRead: true` mean "the rows below are already committed" -- the
      // other order returns an empty list stamped locked if a close lands between
      // the two, which is the reveal saying nobody voted over real winners. And
      // while voting is open, an empty list is not an answer.
      withDb({
        "events.select": { data: { awards_locked: false }, error: null },
        "awards.select": { data: [] },
      });
      await expect(call("getAwards", event)).resolves.toEqual({ awards: [], lockedAtRead: false });
      const tables = mock.calls.map((c) => c.table);
      expect(tables.indexOf("events")).toBeLessThan(tables.indexOf("awards"));
    });
  });
});
