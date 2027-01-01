import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowRight } from "lucide-react";
import { PACK_FOIL_MINI } from "@/lib/brand";
import { throughDoor } from "@/lib/way-out";

/**
 * The daily ticket, before there is anything to be daily about.
 *
 * Somebody who has never opened a pack has one question, whether this is for them, and the
 * answer is a name they know. So there are names on the ticket, in the binder's own order:
 * nobody in here is a bigger pull than anybody else. Two lines of them, or one where the phone
 * is a short one, because the roster is right underneath with a card back for each, and a way
 * down to it for the rest.
 */
export function FirstPack({
  names,
  guest,
  onSeeAll,
}: {
  /** The whole public roster. How many lines of it show is the stylesheet's to say. */
  names: readonly string[];
  /** Nobody is signed in here, so there may be a collection waiting under another phone's. */
  guest: boolean;
  /** Down to the roster itself. */
  onSeeAll: () => void;
}) {
  return (
    <section aria-labelledby="first-pack" data-testid="first-pack">
      <div className="nf-ticket nf-invite">
        <div className="nf-invite-top">
          {/* First, so that the words run round it. */}
          <img
            src={PACK_FOIL_MINI}
            width={180}
            height={270}
            alt=""
            fetchPriority="high"
            draggable={false}
          />
          <h1 id="first-pack" className="nf-title">
            Who do you know in here?
          </h1>
          <p>Collect cards of friends, family and league mates.</p>
        </div>
        {/* What it costs stands on the button itself. Nobody new could tell that it is nothing,
            or that an account can wait until there is something to keep. */}
        <Link to="/players/pack" className="nf-invite-go">
          <span className="flex items-center gap-2.5">
            Open your first pack
            <ArrowRight aria-hidden className="h-5 w-5" strokeWidth={2.4} />
          </span>{" "}
          <small>{guest ? "Free every day. No account needed." : "Free every day."}</small>
        </Link>
        {/* Above the names, so nobody who has been here before reads through them to get in. */}
        {guest && (
          <p className="nf-invite-back">
            <span className="basis-full">Already collecting?</span>
            <Link
              to="/auth"
              state={throughDoor}
              search={{ next: "/players" }}
              className="nf-textlink"
            >
              Sign in
            </Link>
            <Link
              to="/claim"
              state={throughDoor}
              search={{ with: "code", next: "/players" }}
              className="nf-textlink"
            >
              I have a player code
            </Link>
          </p>
        )}
        {names.length > 0 && (
          <div className="nf-invite-foot">
            {/* A line or two is drawn and all of them would be read out. The roster is one press
                away, by the button under this, and says each name once. */}
            <ul aria-hidden className="nf-invite-names">
              {names.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
            {/* Players and not cards: there is more in a pack than the roster. */}
            <button type="button" className="nf-textlink" onClick={onSeeAll}>
              See all {names.length} players
              <ArrowDown aria-hidden className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
