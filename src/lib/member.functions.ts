import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { hashCode, memberTokenIssuedAt, signMemberToken } from "./session.server";
import {
  MemberPassReplacedError,
  optionalGuest,
  requireAdmin,
  requireMemberSession,
} from "./require-auth.server";
import { timingSafeEq } from "./session.server";
import { uuid as zuuid } from "./zod-uuid";
import { noStore } from "./no-store.server";
import { clearAuthAttempts, noteAuthAttempt } from "./auth-attempts.server";

// Codes get read off paper and typed on a phone, so the alphabet drops every
// character pair people confuse: 0/O, 1/I/L, 2/Z, 5/S, 8/B.
const CODE_ALPHABET = "ACDEFGHJKMNPQRTUVWXY34679";
const CODE_LENGTH = 6;

function randomCode(): string {
  const bytes = new Uint8Array(CODE_LENGTH);
  crypto.getRandomValues(bytes);
  // Rejection-free modulo bias is irrelevant at this scale, but keep it uniform
  // enough that codes don't cluster on the early letters.
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

function randomSalt(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Public names for the claim picker; private reachability is only returned to members. */
export const getClaimRoster = createServerFn({ method: "GET" }).handler(async () => {
  noStore();
  const { optionalMember } = await import("./require-auth.server");
  const member = await optionalMember();
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: participants, error } = await supabaseAdmin
    .from("participants")
    .select("id, name, nickname, is_collector")
    .eq("active", true)
    .order("name");
  if (error) throw error;
  const claimed = new Map<string, string | null>();
  const linked = new Set<string>();
  if (member) {
    const [{ data: codes, error: codeError }, { data: accounts, error: accountError }] =
      await Promise.all([
        supabaseAdmin.from("member_codes").select("participant_id, claimed_at"),
        supabaseAdmin.from("account_identities").select("participant_id"),
      ]);
    if (codeError) throw codeError;
    if (accountError) throw accountError;
    for (const c of codes) claimed.set(c.participant_id, c.claimed_at);
    for (const a of accounts) if (a.participant_id) linked.add(a.participant_id);
  }
  return participants.map((p) => ({
    id: p.id,
    name: p.name,
    nickname: p.nickname,
    // These fields remain for older clients, but reveal nothing to the public picker.
    hasCode: member ? claimed.has(p.id) : !p.is_collector,
    claimed: member ? !!claimed.get(p.id) : false,
    isCollector: !!p.is_collector,
    reachable: member ? !!claimed.get(p.id) || linked.has(p.id) : false,
  }));
});

/**
 * Exchange a commissioner-issued code for a 90-day member token.
 *
 * Codes stay valid after the first claim on purpose — people get new phones and
 * clear browsers, and re-issuing a code for that is worse than the alternative
 * for a 13-person friend group. The commissioner can rotate any code from admin.
 */
export const claimPlayer = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        participantId: zuuid(),
        code: z.string().min(4).max(16),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    // Anchor the pass before validation: a concurrent reissue must not bless an old code.
    const issuedAt = Date.now();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (!(await noteAuthAttempt("claim", data.participantId))) {
      return { ok: false as const, reason: "too_many_attempts" as const };
    }
    const { data: row, error: codeError } = await supabaseAdmin
      .from("member_codes")
      .select("participant_id, code_salt, code_hash, claimed_at, claim_count")
      .eq("participant_id", data.participantId)
      .maybeSingle();
    // A failed read is not "no code issued": answering bad_code would tell the
    // player their code is wrong when the server never got to check it.
    if (codeError) throw codeError;

    // Same generic failure for "no code issued" and "wrong code" so the endpoint
    // can't be used to enumerate which players have codes.
    if (!row) return { ok: false as const, reason: "bad_code" as const };
    if (!timingSafeEq(hashCode(row.code_salt, data.code), row.code_hash)) {
      return { ok: false as const, reason: "bad_code" as const };
    }
    // A right code clears the counter — codes stay valid forever (see above), so
    // a family of re-claims across the day must not stack into a lockout.
    await clearAuthAttempts("claim", data.participantId);

    // The first-claim stamp and pass share an issue time, so renewal does not
    // mistake a claim still in flight for an older pass.
    const now = new Date(issuedAt).toISOString();
    const { error: stampError } = await supabaseAdmin
      .from("member_codes")
      .update({
        claimed_at: row.claimed_at ?? now,
        last_claimed_at: now,
        claim_count: row.claim_count + 1,
      })
      .eq("participant_id", data.participantId);
    // claimed_at is what makes a player reachable: getClaimRoster's `reachable`
    // and create_trade_offer's recipient check both read it. Swallowing a failed
    // stamp handed out a working token for a player nobody could send an offer
    // to. Re-read before throwing, because a write that committed and then lost
    // its response already did its job. Thrown here, ahead of the guest attach
    // and the token, nothing has moved and the code still works for a retry.
    if (stampError) {
      const { data: stamped } = await supabaseAdmin
        .from("member_codes")
        .select("claimed_at")
        .eq("participant_id", data.participantId)
        .maybeSingle();
      if (!stamped?.claimed_at) throw new Error(stampError.message);
    }

    const { data: participant, error: nameError } = await supabaseAdmin
      .from("participants")
      .select("name")
      .eq("id", data.participantId)
      .maybeSingle();
    // Thrown, ahead of the guest attach and the token, so a retry is clean; the
    // "Player" fallback is for a name that is missing, not one that failed to load.
    if (nameError) throw nameError;

    // Anything they pulled as a guest is theirs, and now it is on their name
    // rather than on this handset. The guest id comes from the verified guest
    // token, never the payload — otherwise claiming your own player would be a
    // way to harvest somebody else's cards.
    //
    // One transaction, and errors surface. Three sequential RPCs used to run
    // inside a catch that swallowed everything: packs moving without their
    // milestone claims leaves those claims on the dead guest id, invisible to
    // the duplicate check, and the same milestone pays twice. Codes stay valid
    // after a claim (see above), so a thrown failure is retryable.
    //
    // Roster cards cannot come across here — they were never stored server-side
    // for a guest — so the device uploads those itself through `adoptCollection`
    // once it holds a member token.
    const guestId = optionalGuest();
    if (guestId) {
      const { error: attachError } = await supabaseAdmin.rpc("attach_device_to_player", {
        _participant_id: data.participantId,
        _guest_id: guestId,
      });
      if (attachError) throw new Error(attachError.message);
    }

    const { token, expiresAt } = signMemberToken(data.participantId, issuedAt);
    return {
      ok: true as const,
      token,
      expiresAt,
      name: participant?.name ?? "Player",
      // Whose cards came along, off the pass that was just checked. The phone keeps a few things of
      // its own under that guest and offers them to nobody else (left-behind.ts).
      guestId,
    };
  });

/**
 * Re-sign the member token this device already holds, for another 90 days.
 *
 * A paper-code member is only ever re-signed by claimPlayer, so without this a
 * phone that had been in use all season dropped to guest on day 91 with no
 * warning — and a guest pack opened in that state is a second collection. The
 * client calls this once the token is inside its last month (member-renewal.ts).
 *
 * Only a still-valid token renews: an expired one fails the guard, so a lost or
 * lapsed session still has to go back through the code. The id is the one in
 * the verified token and nothing else — the request carries no payload at all.
 *
 * NOT ACROSS A CODE ROTATION. Rotating a player's code is how the commissioner
 * takes a player back from a handset that should not have it, and the tokens
 * already out there stop on their next access. A renewal cannot extend an older
 * pass either, so a token that predates the current code is refused and has to
 * claim again with the new one. Two stamps say when that code began, and
 * either is enough to refuse:
 *
 *   - claimed_at. generateMemberCodes resets it to null on every rotation and
 *     claimPlayer sets it on the first claim after, so a token signed before
 *     it — or any token while it is still null — came from an older code.
 *     This is the one that works for rotations made before created_at was
 *     stamped.
 *   - created_at, which generateMemberCodes stamps on every rotation since.
 *
 * A participant with no code row — a collector, an account-only member — has
 * nothing to rotate and renews. An account member refused here is not
 * stranded: syncAccount mints a fresh token on their next sign-in.
 *
 * claimPlayer refuses on no ground but the code itself (and its rate limit): it
 * checks no active or retired flag, so there is nothing else to mirror here.
 */
export const renewMemberSession = createServerFn({ method: "POST" }).handler(async () => {
  const issuedAt = Date.now();
  let session: Awaited<ReturnType<typeof requireMemberSession>>;
  try {
    session = await requireMemberSession();
  } catch (error) {
    if (error instanceof MemberPassReplacedError)
      return { ok: false as const, reason: "rotated" as const };
    throw error;
  }
  const { participantId, expiresAt: currentExpiry } = session;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // A signature outlives the row it names. A player the commissioner has
  // deleted keeps a token that verifies until it expires; it must not be
  // extended for another season on the strength of that.
  const { data: row, error } = await supabaseAdmin
    .from("participants")
    .select("id")
    .eq("id", participantId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) return { ok: false as const, reason: "no_player" as const };

  const { data: code, error: codeError } = await supabaseAdmin
    .from("member_codes")
    .select("created_at, claimed_at")
    .eq("participant_id", participantId)
    .maybeSingle();
  // Thrown, not read as "no code": that answer is the one that renews.
  if (codeError) throw new Error(codeError.message);
  if (code) {
    const issuedAt = memberTokenIssuedAt(currentExpiry);
    if (
      code.claimed_at === null ||
      issuedAt < Date.parse(code.claimed_at) ||
      issuedAt < Date.parse(code.created_at)
    ) {
      return { ok: false as const, reason: "rotated" as const };
    }
  }

  const { token, expiresAt } = signMemberToken(participantId, issuedAt);
  return { ok: true as const, token, expiresAt };
});

/**
 * Issue a fresh code for every active participant (or just the ones named).
 * Plaintext is returned exactly once — only the salted hash is stored — so the
 * commissioner must copy or print the list before leaving the page.
 */
export const generateMemberCodes = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        eventId: zuuid(),
        participantIds: z.array(zuuid()).max(64).optional(),
        // "unclaimed" leaves already-claimed players' codes alone, so a re-issue
        // for stragglers doesn't invalidate codes people are already using.
        scope: z.enum(["all", "unclaimed"]).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireAdmin(data.eventId);
    noStore();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: eventRoster, error: eventRosterError } = await supabaseAdmin
      .from("event_participants")
      .select("participant_id")
      .eq("event_id", data.eventId);
    if (eventRosterError) throw eventRosterError;
    const allowedIds = new Set(eventRoster.map((r) => r.participant_id));
    if (data.participantIds?.some((id) => !allowedIds.has(id))) {
      throw new Error("Player is not on this event's roster");
    }
    if (allowedIds.size === 0) return { ok: true, issued: [] };

    let targets: { id: string; name: string }[];
    if (data.participantIds?.length) {
      const { data: rows } = await supabaseAdmin
        .from("participants")
        .select("id, name")
        .in("id", data.participantIds)
        // Same reason as the batch branch below, which had this from the start:
        // a collector is an account with a collection and no place on the
        // roster, so a paper code for one is a credential nothing can redeem.
        // The panel hands this branch whatever participant id the row carries.
        .eq("is_collector", false);
      targets = rows ?? [];
    } else {
      const { data: rows } = await supabaseAdmin
        .from("participants")
        .select("id, name")
        .eq("active", true)
        .in("id", [...allowedIds])
        // Collectors sign in; they never get a paper code.
        .eq("is_collector", false)
        .order("name");
      targets = rows ?? [];
      if (data.scope === "unclaimed") {
        const { data: codes, error: codesError } = await supabaseAdmin
          .from("member_codes")
          .select("participant_id, claimed_at");
        // Thrown for the opposite reason to the roster read below: there an empty
        // answer issues nothing, here it issues to everyone. A failed read
        // coalesced to "nobody has claimed" rotates every on-roster player's code,
        // resetting claimed_at and killing the paper slips of exactly the people
        // this scope exists to leave alone.
        if (codesError) throw codesError;
        const claimed = new Set(codes.filter((c) => c.claimed_at).map((c) => c.participant_id));
        // And only this combine's roster. `participants` and `member_codes` are
        // both league-wide, but the panel that calls this is one event, and the
        // number in its confirm dialog is that event's roster — so minting
        // league-wide rotated codes for players the commissioner was never shown
        // and never agreed to, killing paper slips already in their pockets.
        // All-code and per-player reissues are constrained to this roster too.
        const { data: roster, error: rosterError } = await supabaseAdmin
          .from("event_participants")
          .select("participant_id")
          .eq("event_id", data.eventId);
        // Thrown rather than coalesced to an empty roster. PostgREST hands
        // failures back in the result, and an empty read filters every target
        // away — which this handler returns as a perfectly successful nothing,
        // and the panel reports as "Everyone eligible has claimed". Telling the
        // commissioner nobody needs a code because a read broke is the one
        // answer they cannot act on; a thrown error is at least retryable.
        if (rosterError) throw rosterError;
        const onRoster = new Set(roster.map((r) => r.participant_id));
        targets = targets.filter((t) => onRoster.has(t.id) && !claimed.has(t.id));
      }
    }

    targets = targets.filter((t) => allowedIds.has(t.id));

    // Every code is minted first and written in ONE upsert, all or nothing.
    //
    // Rotating in a loop and throwing on the first failure was the worst outcome
    // available: the players already rotated held live codes that NOBODY HAS
    // EVER SEEN — the plaintext lives only in this handler and went with the
    // exception, while their paper slips were already dead. The commissioner saw
    // "Could not generate codes" and had no way back short of rotating again.
    const minted = targets.map((t) => {
      const code = randomCode();
      const salt = randomSalt();
      return { participantId: t.id, name: t.name, code, salt };
    });

    if (minted.length) {
      const { error } = await supabaseAdmin.from("member_codes").upsert(
        minted.map((m) => ({
          participant_id: m.participantId,
          code_salt: m.salt,
          code_hash: hashCode(m.salt, m.code),
          // Every access checks this rotation stamp, so old passes stop immediately.
          created_at: new Date().toISOString(),
          claimed_at: null,
          last_claimed_at: null,
          claim_count: 0,
        })),
        { onConflict: "participant_id" },
      );
      if (error) throw error;
    }

    const issued = minted.map(({ participantId, name, code }) => ({ participantId, name, code }));
    return { ok: true, issued };
  });

/** Claim status per player, for the admin console. Never returns code material. */
export const listMemberClaims = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ eventId: zuuid() }).parse(d))
  .handler(async ({ data }) => {
    await requireAdmin(data.eventId);
    noStore();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: roster, error: rosterError } = await supabaseAdmin
      .from("event_participants")
      .select("participant_id")
      .eq("event_id", data.eventId);
    if (rosterError) throw rosterError;
    const ids = roster.map((r) => r.participant_id);
    if (ids.length === 0) return [];
    const { data: rows, error } = await supabaseAdmin
      .from("member_codes")
      .select("participant_id, claimed_at, last_claimed_at, claim_count")
      .in("participant_id", ids);
    if (error) throw error;
    const allowed = new Set(ids);
    return rows.filter((r) => allowed.has(r.participant_id));
  });
