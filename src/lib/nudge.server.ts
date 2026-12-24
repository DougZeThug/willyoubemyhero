// Payload-free realtime nudges, one topic per participant.
//
// WHY THIS EXISTS AT ALL. `trade_offers` is deliberately not in the
// supabase_realtime publication — publishing it would make it anon-readable, and
// an offer names cards both parties hold. See the header on use-trades.ts and the
// column comments in 20260817120000_card_trading.sql. So there was no live signal
// for an offer arriving, only useTradeOffers' focus refetch.
//
// A BROADCAST TOPIC IS NOT A TABLE. Nothing is published, nothing is readable,
// nothing is stored. The server pokes a topic and the recipient's client refetches
// through the same member-guarded handler it always used, so this widens the
// surface by exactly nothing.
//
// THE TOPIC IS THE WHOLE GUARD. There is no per-user Supabase auth in this app, so
// private channels — which key off RLS on realtime.messages — are unavailable. A
// topic is 96 bits of HMAC over SESSION_SECRET, which is what stands between it and
// a guess. That is enough BECAUSE THE EVENT CARRIES NOTHING: somebody who learned a
// topic could learn "this person has trade activity" and could forge a spurious
// refetch, which hands the victim back their own member-guarded truth. Keep the
// payload empty and that stays true. Put an offer id in it and it stops being.
import { broadcast } from "./realtime-broadcast.server";
import { hmac } from "./session.server";
import { TRADE_NUDGE_EVENT } from "./trades";

/**
 * The topic one participant listens on.
 *
 * Versioned so the derivation can change without a deployed client sitting on a
 * topic the server has stopped poking. Truncated to 16 base64url chars — 96 bits,
 * far past guessable for a league of thirteen, and short enough to read in a log.
 *
 * Derived from the participant id and the server secret rather than from a token,
 * because the caller computing this is never the person it is about: the whole
 * point is to poke the OTHER side of a trade, whose token the server never holds.
 */
export function tradeNudgeTopic(participantId: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  return `nudge:v1:${hmac(`trade-nudge:${participantId}`, secret).slice(0, 16)}`;
}

/**
 * Poke one participant's topic. Never throws, whatever happens.
 *
 * Awaited by its callers, and it can cost a trade the two seconds `broadcast` waits
 * and never the trade. A dropped nudge is slow, not broken: the badge and
 * useTradeOffers' focus refetch are the backstop.
 */
export async function sendTradeNudge(participantId: string): Promise<void> {
  try {
    await broadcast("nudge", {
      topic: tradeNudgeTopic(participantId),
      event: TRADE_NUDGE_EVENT,
      // EMPTY, and it stays empty. See the header.
      payload: {},
    });
  } catch (error) {
    // No SESSION_SECRET, so no topic to send to.
    console.warn("[nudge] broadcast failed", error);
  }
}
