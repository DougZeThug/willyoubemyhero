// One realtime channel per event for introductions, shared by everything on the page.
//
// On its own topic and not the trade nudges': those are secret and one per person, and
// this one is public and one per event. Built on shared-channel.ts for the reason
// nudge-channel.ts gives at length: a listener has to join the exact topic, and a second
// join racing the first one's removal ends with no subscription and no error.
import { browserSupabase, type BrowserSupabase } from "@/lib/browser-supabase";
import { INTRO_EVENT, introTopic, parseIntroTicket } from "./introductions";
import { createSharedChannels } from "./shared-channel";

type IntroChannel = ReturnType<BrowserSupabase["channel"]>;

/** Covers a StrictMode remount and a route change, as the other two channels do. */
export const INTRO_TEARDOWN_GRACE_MS = 5_000;

/** Whether a broadcast carries something shaped like a ticket. Anybody can send one. */
function ticketIn(message: unknown): string | null {
  const payload = (message as { payload?: { ticket?: unknown } } | null)?.payload;
  const ticket = payload?.ticket;
  return typeof ticket === "string" && parseIntroTicket(ticket) ? ticket : null;
}

const subscribe = createSharedChannels<(ticket: string) => void, { channel: IntroChannel | null }>({
  graceMs: INTRO_TEARDOWN_GRACE_MS,
  open: (topic, { subscribers, whenReady }) => {
    const state: { channel: IntroChannel | null } = { channel: null };
    whenReady(() => {
      const supabase = browserSupabase();
      if (!supabase) return;
      state.channel = supabase
        .channel(topic)
        .on("broadcast", { event: INTRO_EVENT }, (message: unknown) => {
          // Dropped here, before anybody asks the server about it.
          const ticket = ticketIn(message);
          if (ticket) for (const hear of [...subscribers]) hear(ticket);
        })
        .subscribe();
    });
    return state;
  },
  close: ({ channel }) => (channel ? browserSupabase()?.removeChannel(channel) : undefined),
});

/** Hear this event's introduction tickets, not yet checked. Returns the unsubscribe. */
export function subscribeToIntroductions(eventId: string, hear: (ticket: string) => void) {
  return subscribe(introTopic(eventId), hear);
}
