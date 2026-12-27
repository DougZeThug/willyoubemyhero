// Where somebody was in the binder: what they had searched for, and the order it was dealt in.
//
// A card's page is a route of its own, so the vault goes away under it and used to come back
// as an empty search. This holds what the vault's address does not say, and never leaves this
// page load: a name somebody typed is nobody else's business, so it is not in the URL, not in
// the history entry and not in storage. A reload starts clean.
//
// It belongs to one entry of the history, so every way back to that entry finds it, and the
// vault opened afresh from the dock does not.

import type { MouseEvent } from "react";
import type { ParsedLocation } from "@tanstack/react-router";
import { plainClick } from "./plain-click";

export type BinderPlace = {
  searching: boolean;
  query: string;
  /** Which search this is. The next one gets another, and correcting this one doesn't. */
  searchId: string;
  /** Of a shuffled binder, or coming back would be a new deal. */
  shuffleSeed: string;
};

type Entry = {
  key: string;
  index: number;
  /** A card's page, opened from a binder. See `binder` in players.$id.tsx. */
  card: boolean;
};

let kept: { entry: Entry; owner: string | null; place: BinderPlace } | null = null;

/** The router's own name for where this is, and how deep. */
function entryHere(): Entry | null {
  if (typeof window === "undefined") return null;
  const state = window.history.state as ParsedLocation["state"] | null;
  return state?.__TSR_key
    ? { key: state.__TSR_key, index: state.__TSR_index, card: !!state.binder }
    : null;
}

/** Called by the vault whenever one of these changes. `owner` is whose cards are on it. */
export function keepPlace(owner: string | null, place: BinderPlace) {
  const entry = entryHere();
  kept = entry && { entry, owner, place };
}

/** What the vault should open on. Null anywhere but where it was left, and for anybody else. */
export function placeHere(owner: string | null): BinderPlace | null {
  if (!kept || kept.owner !== owner || kept.entry.key !== entryHere()?.key) return null;
  return kept.place;
}

/**
 * For a link that says "Vault": from a card that was tapped in one, back to that one, with its
 * search and its place, and not to another on top of it. Anywhere else, and for a card come to
 * any other way, there is no such vault behind the page and the link is a link.
 */
export function backToBinder(e: MouseEvent) {
  const here = entryHere();
  if (!kept || !here?.card || here.index <= kept.entry.index || !plainClick(e)) return;
  e.preventDefault();
  window.history.go(kept.entry.index - here.index);
}
