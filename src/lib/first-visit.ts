// Who meets an invitation where the vault would be.
//
// Before there is a card, "My Vault" is an empty shelf with four ways to arrange it. The
// invitation takes that whole space for one job, so it has to be right about who it is
// talking to: a ticket for a pack that is not there, or "your first pack" on the screen of
// somebody whose forty cards have not loaded, is worse than the empty shelf was.
import type { TodayPack } from "@/lib/pack";

export type FirstVisit = {
  /** The names are on the screen. Without them there is nobody to ask "who do you know". */
  roster: boolean;
  online: boolean;
  /** Offers waiting. Somebody with one has been here before. */
  offers: number;
  /** An account still being linked to its cards, or one that could not be. */
  linking: boolean;
  account: { signedIn: boolean; loading: boolean };
  /** This phone has been somebody's before. Their cards are elsewhere, not absent. */
  wasMember: boolean;
  member: boolean;
  /** Whose pulls these are, or null on a phone that has never opened a pack. */
  actor: string | null;
  /** Today's pack as this phone has it. */
  pack: TodayPack["state"] | "loading";
  /** And as the server has it: there is one, and it is still shut. */
  dealt: boolean;
  /** Prints held, roster and secret, or null while nobody can say. */
  prints: number | null;
  /** Packs a member has opened, or null while nobody can say. */
  packsOpened: number | null;
};

export function isFirstVisit(v: FirstVisit): boolean {
  if (!v.roster || !v.online || v.offers > 0 || v.linking) return false;
  if (v.prints !== 0 || v.pack !== "sealed") return false;
  // Traded their last card away, or lost it: no longer a first visit, whatever they hold.
  if (v.member) return v.dealt && v.packsOpened === 0;
  if (v.account.loading || v.account.signedIn || v.wasMember) return false;
  // A phone nobody has opened a pack on has nobody to ask the server about. The pack
  // screen asks the moment it opens, and has its own words for a day without one.
  return v.actor === null || v.dealt;
}

/**
 * It is one as far as anybody can say, and what is missing is only on its way.
 *
 * The roster waits for it. Drawn as a binder in the meantime it would turn into a list a moment
 * later, and somebody coming back from a card would lose their place and the focus with it.
 */
export function mayBeFirstVisit(v: FirstVisit): boolean {
  if (v.pack !== "loading" && !v.account.loading) return false;
  return isFirstVisit({
    ...v,
    pack: v.pack === "loading" ? "sealed" : v.pack,
    account: { ...v.account, loading: false },
  });
}
