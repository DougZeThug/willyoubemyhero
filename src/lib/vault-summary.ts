// The one figure beside the vault's title that says how the collection is going.
//
// A single function rather than an expression in the vault's JSX, for one reason:
// the rule it has to keep is a NEGATIVE one — nothing on this screen may say how
// big a secret set is, or how much of one is missing (§9) — and a rule you can
// only check by reading markup is a rule that gets broken by the next person who
// adds a clause. Here it is one test, over every shape the line can take.
//
// The roster is the exception and is stated as a fraction on purpose: thirteen
// people, publicly, is the one denominator this app has always been allowed.

/**
 * Whether the roster has answered, so the line may state it as a fraction.
 *
 * The collection's `ready` flag does not cover this: the roster is a second
 * request behind the bundle, and a bundle that is loading or has failed reads as
 * a roster of nobody — "Roster 0 / 0", stated as fact to somebody holding cards.
 * `failedTables` is the only thing that tells a failed roster read from an empty
 * one, because the bundle coalesces the former to `[]`.
 *
 * Out of season (no combine, nothing loading, nothing failed) IS known: the
 * roster is genuinely empty, and the rest of the line still has something to say.
 */
export type RosterRead = {
  loading: boolean;
  error: unknown;
  hasBundle: boolean;
  failedTables: readonly string[];
};

export function rosterKnown(s: RosterRead): boolean {
  if (s.loading) return false;
  // An error beside a bundle is a refetch that failed on top of a good answer.
  if (s.error && !s.hasBundle) return false;
  return !s.failedTables.includes("event_participants");
}

/**
 * Whether the line may be drawn at all: the collection has settled AND the roster
 * has answered. A function rather than `ready && rosterKnown(...)` at each call
 * site, because the vault and the profile are both very large components and the
 * extra branch is what a complexity gate counts against them.
 */
export function summaryReady(ready: boolean, roster: RosterRead): boolean {
  return ready && rosterKnown(roster);
}

/**
 * "30 owned": how many different cards you hold.
 *
 * One number and no denominator. The roster's own fraction is on its shelf, where it is
 * public; a total beside this one would have to count the secrets, and would say how many
 * of those exist.
 */
export function ownedLine(held: { roster: number; secrets: number }): string {
  return `${held.roster + held.secrets} owned`;
}
