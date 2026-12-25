// Sending the next athlete up with their introduction. No table and nothing written: a
// signed ticket goes out to the screens, and each screen brings it back to be checked.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { readIntroTicket, sendIntroduction } from "./intro-ticket.server";
import { publicClient } from "./public-client.server";
import { requireAdmin } from "./require-auth.server";
import { OUT_OF_CONTENTION_STATUSES } from "./standings";
import { uuid as zuuid } from "./zod-uuid";

export type IntroRefusal = "unread" | "not_in_event" | "out_of_field" | "on_clock" | "not_sent";

/**
 * Why this athlete cannot be introduced now, or null when they can.
 *
 * Read with the public key: the roster is public, so neither caller needs more. A
 * roster that could not be read is a refusal, because it may be hiding somebody on the
 * clock.
 */
async function introRefusal(
  eventId: string,
  eventParticipantId: string,
): Promise<IntroRefusal | null> {
  const { data: roster, error } = await publicClient()
    .from("event_participants")
    .select("id, participation_status")
    .eq("event_id", eventId);
  if (error) return "unread";
  const athlete = roster.find((row) => row.id === eventParticipantId);
  if (!athlete) return "not_in_event";
  if (OUT_OF_CONTENTION_STATUSES.has(athlete.participation_status)) return "out_of_field";
  return roster.some((row) => row.participation_status === "running") ? "on_clock" : null;
}

/** Play an athlete's introduction on every crowd screen of this event. */
export const introduceAthlete = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ eventId: zuuid(), eventParticipantId: zuuid() }).parse(d))
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; reason: IntroRefusal }> => {
    await requireAdmin(data.eventId);
    const reason = await introRefusal(data.eventId, data.eventParticipantId);
    if (reason) return { ok: false, reason };
    const sent = await sendIntroduction(data.eventId, data.eventParticipantId);
    return sent ? { ok: true } : { ok: false, reason: "not_sent" };
  });

/**
 * A screen asking whether the ticket it just heard is genuine, and still wanted.
 *
 * NO GUARD, on purpose: the TV page and most phones hold no token. It writes nothing,
 * and all it ever says back is what the caller's own ticket already said, so there is
 * nothing here to protect. Keep it that way.
 */
export const openIntroduction = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ eventId: zuuid(), ticket: z.string().max(200) }).parse(d))
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; eventParticipantId: string; at: number } | { ok: false }> => {
      const intro = readIntroTicket(data.eventId, data.ticket);
      // The signature first: a forged ticket must not buy a database read.
      if (!intro || (await introRefusal(data.eventId, intro.eventParticipantId))) {
        return { ok: false };
      }
      return { ok: true, ...intro };
    },
  );
