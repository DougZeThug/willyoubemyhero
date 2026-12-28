// What a guest set up on this phone and a name does not bring along by itself.
//
// Cards move to a name on the server. The Showcase, the title over it and the notes never leave the
// phone (showcase.ts, edition-notes.ts), so they stay filed under the guest who made them. They
// are offered to exactly one person: whoever claimed a name AS that guest, on this phone, which is
// a thing the server has checked and says. Signing in to an account somebody already had proves
// nothing about who was playing here before, and neither does the next account on a shared phone.
//
// This keeps no more than who that was. What there is to copy is read where it lies, and only
// their own press copies it (components/left-behind.tsx).
import { createDeviceStore } from "./device-store";
import { hasNotes } from "./edition-notes";
import { guestIdentity, memberIdentity } from "./identity";
import { hasDisplay } from "./showcase";
import { STORAGE_KEYS } from "./storage-keys";

/** `to` claimed as that guest. `done` once it is all copied, or they said to leave the rest. */
type Claim = { to: string; done?: true };
type ClaimRecord = { v: 1; claims: Record<string, Claim> };

const EMPTY: ClaimRecord = { v: 1, claims: {} };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function parseClaims(raw: string): ClaimRecord {
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed) || parsed.v !== 1 || !isRecord(parsed.claims)) return EMPTY;
  const claims: Record<string, Claim> = {};
  for (const [guest, claim] of Object.entries(parsed.claims)) {
    if (!isRecord(claim) || typeof claim.to !== "string") continue;
    claims[guest] = claim.done === true ? { to: claim.to, done: true } : { to: claim.to };
  }
  return { v: 1, claims };
}

const store = createDeviceStore<ClaimRecord>({
  key: STORAGE_KEYS.guestClaims,
  empty: EMPTY,
  parse: parseClaims,
  serialize: JSON.stringify,
});

/**
 * Somebody has just claimed a name as this guest. True when there is something to offer them. Call only with a guest id the server answered
 * the claim with, never with one read off the phone.
 *
 * The first name keeps it. A guest pass can outlive a claim, and whoever claims another name with
 * it afterwards is somebody else picking up the phone. Unless there was nothing to keep: then what
 * is under the guest by the next claim was made by the person claiming.
 */
export function noteGuestClaim(guestId: string, participantId: string): boolean {
  const guest = guestIdentity(guestId);
  if (!hasNotes(guest) && !hasDisplay(guest)) return false;
  const { claims } = store.load();
  const to = memberIdentity(participantId);
  if (claims[guest] && claims[guest].to !== to) return false;
  store.set({ v: 1, claims: { ...claims, [guest]: { to } } });
  return true;
}

/**
 * The guests this person was before they claimed their name here, the last one first.
 *
 * All of them: one claim can answer for two guests, and one person can claim as another guest later.
 */
export function useGuestsBefore(actor: string | null): string[] {
  const { claims } = store.useValue();
  return Object.entries(claims)
    .filter(([, claim]) => claim.to === actor && !claim.done)
    .map(([guest]) => guest)
    .reverse();
}

/** Whether a claim as this guest would still be offered what they made. */
export function useStillTheirs(guest: string | null): boolean {
  const { claims } = store.useValue();
  return !guest || claims[guest] === undefined;
}

/** They have looked, and either copied everything or said that what is left can stay there. */
export function leaveWithGuest(guest: string) {
  const { claims } = store.load();
  const claim = claims[guest];
  if (claim) store.set({ v: 1, claims: { ...claims, [guest]: { to: claim.to, done: true } } });
}
