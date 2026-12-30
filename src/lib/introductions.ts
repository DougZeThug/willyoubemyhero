// What the server that sends an introduction and the screens that play it have to agree
// on. Client-safe: no secrets here, and intro-ticket.server.ts does the signing.
import { feedReadError } from "./feed-read";

/**
 * Whether phones watching /live play introductions as well as the TV page.
 *
 * One switch, because there is a fair case for the TV alone: an introduction ends on
 * the athlete's card, full size, on the phone of somebody who has not packed it yet.
 * Set to false, phones never open one, and the admin's button stops saying they do.
 */
export const INTRODUCTIONS_ON_LIVE: boolean = true;

/**
 * Whether a card's film plays by itself the first time somebody pulls that card: an
 * athlete's or a secret's out of a pack, and a secret's as a streak reward and from the shop.
 * In a pack, somebody who had the card before its film came out gets it at their first pull
 * since (film-owed.server.ts).
 *
 * The switch for all of those. Set to false, every card turns over as one without a film
 * does, and the button on a card already owned is the way to see one again.
 */
export const FILMS_AT_FIRST_PULL: boolean = true;

export const INTRO_EVENT = "introduction";

/**
 * The topic one event's introductions go out on. No secret in it, unlike a trade
 * nudge's: the TV page has nobody signed in, so everybody could learn it anyway. What
 * makes an introduction real is the ticket.
 */
export const introTopic = (eventId: string) => `intro:v1:${eventId}`;

const TICKET = /^([0-9a-f-]{36})\.(\d{13})\.([\w-]{43})$/i;

/** `<athlete>.<sent at>.<signature>`, cut up. Says nothing about whether it is genuine. */
export function parseIntroTicket(ticket: unknown) {
  const [, eventParticipantId, at, sig] = (typeof ticket === "string" && TICKET.exec(ticket)) || [];
  if (!eventParticipantId || !at || !sig) return null;
  return { eventParticipantId, at: Number(at), sig };
}

/** The roster as a crowd screen last read it, and whether it could be read. */
export type CrowdFeed = {
  bundle:
    | { participants: readonly { id: string; participation_status: string | null }[] }
    | null
    | undefined;
  failedTables: readonly string[];
  error: unknown;
  /** The last read failed and another try is on its way. See useEventBundle. */
  retrying?: boolean;
};

/**
 * Whether this athlete's introduction may be on screen: the roster was read, they are
 * in it, and nobody is on the clock.
 *
 * A failed read comes back as an empty roster, which looks exactly like nobody running.
 * The film would then sit on top of a live clock, so anything short of a good read is no.
 */
export function mayIntroduce(feed: CrowdFeed, eventParticipantId: string): boolean {
  if (feed.error || feed.retrying || feedReadError(feed.failedTables).roster) return false;
  const people = feed.bundle?.participants ?? [];
  return (
    people.some((p) => p.id === eventParticipantId) &&
    !people.some((p) => p.participation_status === "running")
  );
}
