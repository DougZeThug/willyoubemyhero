// The signed ticket that starts an introduction on the crowd's screens.
//
// Anybody holding the public key can broadcast on a public topic, so a screen believes
// nothing it hears: it brings the ticket back here (openIntroduction) before it shows
// anything. The signature is what proves an admin sent it, and its age is what stops
// one that was overheard from being played again later.
import { INTRO_EVENT, introTopic, parseIntroTicket } from "./introductions";
import { broadcast } from "./realtime-broadcast.server";
import { hmac, timingSafeEq } from "./session.server";

/** How long a ticket is good for. A phone may have to wake its connection up first. */
const MAX_AGE_MS = 20_000;
/** Two servers' clocks do not agree exactly, so one may be handed a ticket from its future. */
const MAX_AHEAD_MS = 2_000;

/**
 * What the signature covers. The event is in here and not in the ticket, so a ticket for
 * one event cannot be shown to another. The prefix keeps it from ever being the payload
 * of one of the login tokens, which are signed with the same secret.
 */
const signed = (eventId: string, eventParticipantId: string, at: number) =>
  `intro:v1:${eventId}:${eventParticipantId}:${at}`;

export function signIntroTicket(eventId: string, eventParticipantId: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  const at = Date.now();
  return `${eventParticipantId}.${at}.${hmac(signed(eventId, eventParticipantId, at), secret)}`;
}

/** Who a ticket introduces and when it was sent, or null for anything not genuine and fresh. */
export function readIntroTicket(
  eventId: string,
  ticket: string,
): { eventParticipantId: string; at: number } | null {
  const secret = process.env.SESSION_SECRET;
  const parsed = parseIntroTicket(ticket);
  if (!secret || !parsed) return null;
  const { eventParticipantId, at, sig } = parsed;
  if (!timingSafeEq(sig, hmac(signed(eventId, eventParticipantId, at), secret))) return null;
  const age = Date.now() - at;
  return age >= -MAX_AHEAD_MS && age <= MAX_AGE_MS ? { eventParticipantId, at } : null;
}

/** Tell every crowd screen of this event. Answers whether Realtime took it. */
export function sendIntroduction(eventId: string, eventParticipantId: string): Promise<boolean> {
  return broadcast("introduction", {
    topic: introTopic(eventId),
    event: INTRO_EVENT,
    payload: { ticket: signIntroTicket(eventId, eventParticipantId) },
  });
}
