// Anonymous session on this device, so somebody who has not claimed a player can
// still own a daily secret card. Mirrors member-token.ts, with its own key.
//
// The id inside is minted by the server, not here. `device-id.ts` already keeps a
// locally-generated uuid, but that one only ever decides which pack this device is
// dealt — a purely client-side determinism that nothing is at stake in. A secret
// card *is* at stake, so its identity has to be one the server issued and signed.
import { useSyncExternalStore } from "react";
import { GUEST_PREFIX, parsePrefixedToken } from "./token-format";
import {
  emitLocal,
  onLocal,
  onOtherTab,
  readStored,
  removeStored,
  writeStrict,
} from "./device-store";
import { STORAGE_EVENTS, STORAGE_KEYS } from "./storage-keys";

const KEY = STORAGE_KEYS.guestToken;
const CHANGED = STORAGE_EVENTS.guestToken;

export type GuestSession = { guestId: string; expiresAt: number; token: string };

function parse(token: string | null): GuestSession | null {
  if (!token) return null;
  const parsed = parsePrefixedToken(GUEST_PREFIX, token);
  if (!parsed || Date.now() > parsed.expiresAt) return null;
  return { guestId: parsed.id, expiresAt: parsed.expiresAt, token };
}

export function getGuestToken(): string | null {
  if (typeof window === "undefined") return null;
  const raw = readStored(KEY);
  const parsed = parse(raw);
  if (!parsed) {
    if (raw) clearGuestToken();
    return null;
  }
  return parsed.token;
}

export function setGuestToken(token: string) {
  if (typeof window === "undefined") return;
  writeStrict(KEY, token);
  emitLocal(CHANGED);
}

export function clearGuestToken() {
  if (typeof window === "undefined") return;
  removeStored(KEY);
  emitLocal(CHANGED);
}

// Read at render time and handed back by reference until the string in storage changes, as
// member-token.ts does it. Set from an effect it was null for the first frame of every
// screen, and a guest holding nothing but secrets was told "0 prints" for that frame.
let cached: GuestSession | null = null;

function snapshot(): GuestSession | null {
  const next = parse(readStored(KEY));
  if (next?.token !== cached?.token) cached = next;
  return cached;
}

function subscribe(onStoreChange: () => void) {
  const offTheirs = onOtherTab([KEY], onStoreChange);
  const offHere = onLocal(CHANGED, onStoreChange);
  return () => {
    offTheirs();
    offHere();
  };
}

export function useGuestSession(): GuestSession | null {
  // Null on the server and for the hydration render, so the two agree.
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
