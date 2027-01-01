// Everything this app writes to the device, in one greppable place.
//
// The string VALUES are persisted on people's phones: renaming one orphans what
// is already stored there, so move the constant, never the text. Sign-out and
// "what does localStorage.clear() take with it" are answered by reading this.

export const STORAGE_KEYS = {
  // localStorage
  deviceId: "wwbh:device-id",
  pullDevice: "wwbh:pull-device",
  adminToken: "wwbh:admin-token",
  adminTokenOwner: "wwbh:admin-token-owner",
  memberToken: "wwbh:member-token",
  memberName: "wwbh:member-name",
  wasMember: "wwbh:was-member",
  memberRenewalRefused: "wwbh:member-renewal-refused",
  guestToken: "wwbh:guest-token",
  guestName: "wwbh:guest-name",
  accountHandoffToken: "wwbh:account-handoff-token",
  authNext: "wwbh:auth-next",
  navShape: "wwbh:nav-shape",
  vaultLayout: "wwbh:vault-layout",
  vaultFavourites: "wwbh:vault-favourites",
  vaultLastSeen: "wwbh:vault-last-seen",
  tradeSeen: "wwbh:trade-seen",
  /** The card somebody asked for on their way to getting a name (trade-ask.ts). */
  tradeAsk: "wwbh:trade-ask",
  trophySeen: "wwbh:trophy-seen",
  sfxMuted: "wwbh:sfx-muted",
  /** Stored as "off" rather than "on" so an unwritten key means the default: buzzing. */
  hapticsOff: "wwbh:haptics-off",
  tilt: "wwbh:tilt",
  /** The app's own "Reduce motion" switch, beside the system's (motion-pref.ts). */
  motionOff: "wwbh:motion-off",
  /** The three cards on the vault's stage, per person and event (showcase.ts). */
  showcase: "wwbh:showcase",
  /** What friends wrote or drew for a card, per person (edition-notes.ts). */
  editionNotes: "wwbh:edition-notes",
  /** Who claimed a name as which guest here (left-behind.ts). */
  guestClaims: "wwbh:guest-claims",
  packDealt: "wwbh:pack-dealt",
  packUnrecorded: "wwbh:pack-unrecorded",
  activeRun: "wwbh-active-run",
  /** `<prefix><eventParticipantId>`, one per card (reveal-seen.ts). */
  revealSeenPrefix: "wwbh:reveal-seen:",
} as const;

/**
 * Window events announcing this tab's own write to a token (`storage` only fires
 * in other tabs). Like the keys, the values are fixed text other code listens for.
 */
export const STORAGE_EVENTS = {
  adminToken: "wwbh:admin-token-changed",
  memberToken: "wwbh:member-token-changed",
  guestToken: "wwbh:guest-token-changed",
} as const;

/** The signed-URL snapshot for one event (use-photo-urls.ts); bump `version` with its strategy. */
export const signedUrlSnapshotKey = (
  version: number,
  kind: string,
  eventId: string | null | undefined,
) => `wwbh:v${version}:${kind}:${eventId ?? ""}`;
