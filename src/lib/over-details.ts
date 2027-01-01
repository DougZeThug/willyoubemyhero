import type { HistoryState } from "@tanstack/react-router";

/**
 * Whether one of the two that open over the details of any card is up: the looks of its copies, or
 * a card that belongs with it. Never both at once, because each covers the way to the other.
 */
export const overDetails = ({ cardLooks, cardAlso }: HistoryState) =>
  Boolean(cardLooks || cardAlso);
