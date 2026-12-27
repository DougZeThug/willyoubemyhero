import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { PACK_FOIL_MINI } from "@/lib/brand";

/** Names on the ticket. A league longer than this still has a shelf of them underneath. */
const NAMES = 24;

/**
 * The daily ticket, before there is anything to be daily about.
 *
 * Somebody who has never opened a pack has one question, whether this is for them, and the
 * answer is a name they know. So the names are on the ticket, all of them and in the
 * binder's own order: nobody in here is a bigger pull than anybody else.
 */
export function FirstPack({
  names,
  guest,
}: {
  names: readonly string[];
  /** Nobody is signed in here, so there may be a collection waiting under another phone's. */
  guest: boolean;
}) {
  const more = names.length - NAMES;
  return (
    <section aria-labelledby="first-pack" data-testid="first-pack">
      <div className="nf-ticket nf-invite">
        <div className="nf-invite-top">
          <div className="min-w-0 flex-1">
            <h1 id="first-pack" className="nf-title">
              Who do you know in here?
            </h1>
            <p>Collect cards of friends, family and league mates.</p>
          </div>
          <img src={PACK_FOIL_MINI} width={180} height={270} alt="" draggable={false} />
        </div>
        <Link to="/players/pack" className="nf-invite-go">
          Open your first pack
          <ArrowRight aria-hidden className="h-5 w-5" strokeWidth={2.4} />
        </Link>
        {/* Above the names, so nobody who has been here before reads through them to get in. */}
        {guest && (
          <p className="nf-invite-back">
            <span className="basis-full">Already collecting?</span>
            <Link to="/auth" search={{ next: "/players" }} className="nf-textlink">
              Sign in
            </Link>
            <Link to="/claim" search={{ with: "code", next: "/players" }} className="nf-textlink">
              I have a player code
            </Link>
          </p>
        )}
        <ul aria-label="In the packs" className="nf-invite-names">
          {names.slice(0, NAMES).map((name) => (
            <li key={name}>{name}</li>
          ))}
          {more > 0 && <li>{more} more</li>}
        </ul>
      </div>
    </section>
  );
}
