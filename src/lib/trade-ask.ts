// The person somebody asked for before they had a name to ask with.
//
// "Ask for this card" takes a collector straight to the builder, and the card rides in memory
// (trade-intent.ts). Somebody with no name yet is sent out again, to a player code, a signup
// form, Google or an email link, and none of those come back to the same page. So their ask
// waits on the device: which card, of which event, and whose name to say meanwhile.
//
// Only ever a card on the public roster that they want. A print of their own and a secret card
// keep to memory, because nothing about either may outlive the visit.
import { createDeviceStore } from "./device-store";
import { STORAGE_KEYS } from "./storage-keys";

declare module "@tanstack/history" {
  interface HistoryState {
    /** This visit to Trade was opened by asking for the card with this `event_participants.id`. */
    ask?: string;
  }
}

export type TradeAsk = {
  eventId: string;
  eventParticipantId: string;
  /** For the sentence on the way. Whoever the card belongs to is looked up again on arrival. */
  name: string;
  at: number;
};

/** As long as a destination waits for the email link that goes with it (auth-next.ts). */
const TTL_MS = 60 * 60 * 1000;

/** How much longer an ask is worth keeping, in milliseconds. Nothing or less, and it is over. */
export const askLeft = (ask: Pick<TradeAsk, "at">) => ask.at + TTL_MS - Date.now();

const text = (value: unknown): value is string => typeof value === "string" && value !== "";

export const tradeAsk = createDeviceStore<TradeAsk | null>({
  key: STORAGE_KEYS.tradeAsk,
  empty: null,
  parse: (raw) => {
    const { eventId, eventParticipantId, name, at } = JSON.parse(raw) as Partial<
      Record<keyof TradeAsk, unknown>
    >;
    if (!text(eventId) || !text(eventParticipantId) || !text(name)) return null;
    if (typeof at !== "number" || askLeft({ at }) < 0) return null;
    return { eventId, eventParticipantId, name, at };
  },
  serialize: (ask) => (ask ? JSON.stringify(ask) : null),
  // The doors say who is being asked for in their first line, so it has to be there at once.
  layout: true,
});

/** The screens an ask travels through. Seen anywhere else, they have gone to do something new. */
const ON_THE_WAY = new Set(["/players/trade", "/claim", "/auth"]);

/** Called on every change of page, so an ask that was walked away from is not there next time. */
export function dropAskOffPath(pathname: string) {
  if (!ON_THE_WAY.has(pathname) && tradeAsk.load()) tradeAsk.set(null);
}
