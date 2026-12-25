import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { subscribeToIntroductions } from "@/lib/intro-channel";
import { openIntroduction } from "@/lib/intro.functions";
import { sentFromHere } from "@/lib/intro-press";

export type Introduction = { eventParticipantId: string; at: number };

/**
 * The newest introduction the server has vouched for on this event, and a way to be done
 * with it.
 *
 * Nothing that was only heard gets out of here. Anybody can broadcast on the topic, so a
 * ticket is a question for the server and never an instruction.
 */
export function useIntroductions(eventId: string | null) {
  const openFn = useServerFn(openIntroduction);
  // Through a ref: the wrapper is a new function whenever the router is, and the channel
  // must not be left and joined again for that.
  const openRef = useRef(openFn);
  useEffect(() => {
    openRef.current = openFn;
  });
  const [introduction, setIntroduction] = useState<Introduction | null>(null);

  useEffect(() => {
    if (!eventId) return undefined;
    let left = false;
    let asking = false;
    // Only the last one heard while a check is out. However many somebody sends, this
    // screen has one request in flight and one behind it.
    let next: string | null = null;
    let newest = 0;

    const check = async (ticket: string) => {
      asking = true;
      // Offline, or the server is unwell: no film is the answer to both.
      const answer = await openRef.current({ data: { eventId, ticket } }).catch(() => null);
      asking = false;
      if (left) return;
      if (answer?.ok && answer.at > newest) {
        newest = answer.at;
        setIntroduction({ eventParticipantId: answer.eventParticipantId, at: answer.at });
      }
      askNext();
    };
    const askNext = () => {
      if (asking || next === null) return;
      const ticket = next;
      next = null;
      void check(ticket);
    };

    const leave = subscribeToIntroductions(eventId, (ticket) => {
      // A phone in a pocket would play it to nobody, and might still be at it when it is
      // taken out again.
      if (sentFromHere() || document.hidden) return;
      next = ticket;
      askNext();
    });
    return () => {
      left = true;
      leave();
      setIntroduction(null);
    };
  }, [eventId]);

  // By name, so being done with one cannot throw away the next, heard a moment later.
  const forget = useCallback(
    (at: number) => setIntroduction((held) => (held?.at === at ? null : held)),
    [],
  );
  return { introduction, forget };
}
