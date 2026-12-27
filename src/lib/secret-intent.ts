// Which secret card another screen wanted opened in the vault.
//
// In memory, once, and never a URL, for the reasons trade-intent.ts gives about its own: a
// link to a secret is the one thing a secret must not have.

let pending: string | null = null;

export function setSecretIntent(cardId: string) {
  pending = cardId;
}

/** Read once, and gone, so it cannot outlive the tap that asked for it. */
export function takeSecretIntent(): string | null {
  const id = pending;
  pending = null;
  return id;
}
