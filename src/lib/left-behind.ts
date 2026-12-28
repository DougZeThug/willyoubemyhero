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

/** `to` claimed as that guest. `done` once they have said to leave the rest where it is. */
type Claim = { to: string; done?: true; copied?: readonly string[] };
type ClaimRecord = { v: 1; claims: Record<string, Claim> };

const EMPTY: ClaimRecord = { v: 1, claims: {} };

const NONE: readonly string[] = [];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function parseClaims(raw: string): ClaimRecord {
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed) || parsed.v !== 1 || !isRecord(parsed.claims)) return EMPTY;
  const claims: Record<string, Claim> = {};
  for (const [guest, claim] of Object.entries(parsed.claims)) {
    if (!isRecord(claim) || typeof claim.to !== "string") continue;
    const copied = Array.isArray(claim.copied)
      ? claim.copied.filter((key): key is string => typeof key === "string")
      : [];
    claims[guest] = {
      to: claim.to,
      ...(claim.done === true && { done: true as const }),
      ...(copied.length > 0 && { copied }),
    };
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
 * Somebody has just claimed a name as this guest. True when there is something to offer them. Call
 * only with a guest id the server answered the claim with, never with one read off the phone.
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

/** False when the phone would not write down whose it was: a reload then takes the offer away. */
export const claimsSaved = () => store.saved();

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

const changed = (guest: string, how: (claim: Claim) => Claim): ClaimRecord => {
  const { claims } = store.load();
  const claim = claims[guest];
  return claim ? { v: 1, claims: { ...claims, [guest]: how(claim) } } : { v: 1, claims };
};

/**
 * They have looked, and what is left can stay with the guest. False when the phone would not save
 * that, and then the offer stays too: gone from the screen alone, it is back with the next reload.
 */
export function leaveWithGuest(guest: string): boolean {
  return store.setOrStay(changed(guest, ({ to }) => ({ to, done: true })));
}

/**
 * These are theirs now, and what they do with them is not the guest's any more: without this the
 * first change to a copy would bring the old one back as an offer. One by one, because a display
 * belongs to an event, and the one of another event has not been shown to them.
 */
export function noteCopied(guest: string, keys: readonly string[]) {
  store.set(
    changed(guest, (claim) => ({
      ...claim,
      copied: [...new Set([...(claim.copied ?? []), ...keys])],
    })),
  );
}

/** What has been copied from this guest since the claim. */
export function useCopied(guest: string): readonly string[] {
  return store.useValue().claims[guest]?.copied ?? NONE;
}
