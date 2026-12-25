import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { OUT_OF_FIELD_MESSAGE } from "@/lib/current-athlete";
import { errorMessage } from "@/lib/errors";
import { sendFromHere } from "@/lib/intro-press";
import { introduceAthlete, type IntroRefusal } from "@/lib/intro.functions";

/** The film, and a moment to look up and see that it has finished. */
const PLAYS_FOR_MS = 12_000;

const REFUSED: Record<IntroRefusal, string> = {
  unread: "The roster couldn't be read, so nothing was sent. Try again.",
  not_in_event: "That athlete is no longer on the roster.",
  out_of_field: OUT_OF_FIELD_MESSAGE,
  on_clock: "Somebody is on the clock, so nothing was sent.",
  not_sent: "The screens couldn't be reached, so nothing is playing. Try again.",
};

/**
 * Sending one athlete's introduction to the crowd screens, and how far along it is.
 *
 * `left` counts down while it plays. Nobody holding this phone can see the film, and
 * "sent" alone says nothing about when Start Timer would no longer cut it off.
 */
export function useIntroduce() {
  const send = useServerFn(introduceAthlete);
  const [sending, setSending] = useState(false);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [left, setLeft] = useState(0);

  useEffect(() => {
    if (endsAt === null) return undefined;
    // Off the time and not a count of ticks: a phone that was locked skips some.
    const tick = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      setLeft(seconds);
      if (seconds === 0) setEndsAt(null);
    }, 250);
    return () => clearInterval(tick);
  }, [endsAt]);

  async function introduce(eventId: string, eventParticipantId: string) {
    setSending(true);
    try {
      const answer = await sendFromHere(() => send({ data: { eventId, eventParticipantId } }));
      if (!answer.ok) {
        toast.error(REFUSED[answer.reason]);
        return;
      }
      setLeft(PLAYS_FOR_MS / 1000);
      setEndsAt(Date.now() + PLAYS_FOR_MS);
    } catch (e) {
      toast.error(errorMessage(e, "The introduction could not be sent"));
    } finally {
      setSending(false);
    }
  }

  return { introduce, sending, left };
}
