// What the card viewer wanted when it sent somebody to the Trading Post.
//
// §6: "a card with spares should offer 'Offer this card' and a locked card should
// offer 'Ask for a trade'. Today trading starts from a blank form." This is how
// the one screen tells the other which card it meant.
//
// IN MEMORY, NEVER A URL. `/players/trade?give=<secretCardId>` would make a
// secret card addressable, and a URL is shareable — the one thing a secret card
// must not be (see the header of card-viewer.tsx). One code path for both halves
// of the collection is worth more here than a link somebody could bookmark.
//
// AND NEVER PERSISTED. A reload, or coming back to the Trading Post tomorrow, is
// a blank form: an intent is a thing you are in the middle of, not a preference.
// The module-level `let` follows account-sync-state.ts, minus its listener set —
// nothing renders this, it is read once by the route that consumes it.
//
// The intent names a CARD. A staged trade item needs a `copyId` or a `pullId` off
// `getTradeSpares`, and the viewer has neither: it knows which card you tapped and
// nothing about which of your copies of it should travel. The trade screen resolves
// that when the spares land. A pack's receipt does know: it is about the very copy
// that was dealt, and says so with `copyId`.

export type TradeIntent = {
  /**
   * `give` is "offer this card of mine", `want` is "ask them for theirs" — the
   * same two words the compose panel's own state uses.
   */
  side: "give" | "want";
  /**
   * The one copy it is about: a roster `copyId` or a secret's `pullId`. Only that one is staged
   * then. With it gone, the plainest of the others could be the Mythic somebody meant to keep.
   */
  copyId?: string;
} & (
  | { kind: "roster"; eventParticipantId: string }
  /**
   * A secret travels by ID, with its name behind it.
   *
   * The name alone is not an identity: `secret_cards.name` has no uniqueness
   * constraint, and two cards called the same thing would stage each other. So
   * `getTradeSpares` carries `cardId` on every row whose card the viewer can
   * already see — which is all of their own, and their own is the only side a
   * secret intent ever resolves against.
   *
   * The name stays as the fallback, for the one case the id cannot cover: a phone
   * left open across the deploy that added the field, holding a spares response
   * that has no `cardId` on it at all.
   *
   * `want` is roster-only. A secret you have not pulled does not exist to you, so
   * there is nothing to ask for and no screen that could offer it.
   */
  | { kind: "secret"; secretCardId: string; name: string }
);

let pending: TradeIntent | null = null;

export function setTradeIntent(next: TradeIntent) {
  pending = next;
}

/**
 * Read once, and gone.
 *
 * Cleared on read rather than by the consumer, so an intent cannot outlive the
 * navigation that carried it — the failure that would leave a card staging
 * itself again every time somebody opened the Trading Post afterwards.
 */
export function takeTradeIntent(): TradeIntent | null {
  const intent = pending;
  pending = null;
  return intent;
}

/** For tests, and for a route that abandons an intent it cannot use. */
export function clearTradeIntent() {
  pending = null;
}
