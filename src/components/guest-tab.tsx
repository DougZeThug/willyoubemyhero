// What a tab that needs a name shows somebody who has none: what it is for, in one true example.
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeftRight } from "lucide-react";
import { FrontDoor } from "@/components/front-door";
import { LockedCard } from "@/components/locked-card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthUser } from "@/hooks/use-account";
import { useWasMember } from "@/hooks/use-was-member";
import { DUST_PRICES, SELL_BY_SECRET_TIER } from "@/lib/dust";
import type { ImageUrlSet } from "@/lib/media";
import { throughDoor } from "@/lib/way-out";

/**
 * Trade and Market for a guest. Both used to put the two ways to a name here, word for word
 * what You says, and neither showed what the tab does. Now the example comes first and one
 * button leads to that choice (/claim), with the player code under it for whoever has one.
 *
 * Only for somebody new. Whoever has a name coming already (an account without one, a phone
 * that had one, a card they asked for on the way here) is past the example: they get the door.
 */
export function GuestTab({
  title,
  door,
  why,
  action,
  next,
  asking,
  children,
}: {
  title: string;
  /** The heading over the doors, for those who get them straight away. */
  door: string;
  /** Why it takes a name. */
  why: string;
  /** What the one button says. */
  action: string;
  next: "/players/trade" | "/players/shop";
  asking?: string;
  /** The example. */
  children: ReactNode;
}) {
  const { user } = useAuthUser();
  const wasMember = useWasMember();
  if (user || wasMember || asking) {
    return (
      <FrontDoor title={door} asking={asking} next={next} className="mt-4">
        {why}
      </FrontDoor>
    );
  }
  return (
    // On a wide screen the example stands beside what it is an example of. Under it, the three
    // of them were one narrow column with more than half of the page empty next to it.
    <section aria-label={title} className="nf-front nf-pitch mt-4">
      <h2 className="nf-heading text-section">{title}</h2>
      <div className="nf-pitch-example">{children}</div>
      <div>
        <p className="mt-4 text-muted-foreground">{why}</p>
        <Link to="/claim" search={{ next }} state={throughDoor} className="nf-btn mt-3 w-full">
          {action}
        </Link>
        <p className="text-center">
          <Link
            to="/claim"
            search={{ with: "code", next }}
            state={throughDoor}
            className="nf-textlink"
          >
            I have a player code
          </Link>
        </p>
      </div>
    </section>
  );
}

/**
 * An offer laid out the way a real one is (trade-table.tsx), between two people on the roster.
 *
 * Both cards lie face down. A guest may hold neither, and an example is no way to see a face.
 */
export function OfferExample({
  roster,
  back,
}: {
  /** The names on the roster, or null while they are being read. */
  roster: readonly string[] | null;
  back: ImageUrlSet | null;
}) {
  const [give, get] = roster ?? [];
  const known = give !== undefined && get !== undefined;
  const side = (label: string, name: string, held: string) => (
    <section aria-label={label} className="nf-tray">
      <h4 className="nf-mark">{label}</h4>
      <div className="nf-example-card">
        <LockedCard back={back} name={name} inGrid />
      </div>
      <p className="nf-example-name">
        {roster ? name : <Skeleton className="mx-auto h-4 w-24 max-w-full" />}
      </p>
      <span className="nf-delta">{held}</span>
    </section>
  );
  return (
    <>
      <h3 className="nf-mark mt-3">An example offer</h3>
      <div className="nf-felt" data-compact>
        {side("You give", known ? give : "A card you have twice", "2 → 1 held")}
        <span aria-hidden className="nf-cross">
          <ArrowLeftRight className="h-[22px] w-[22px]" strokeWidth={2.5} />
        </span>
        {side("You get", known ? get : "A card you are missing", "0 → 1 held")}
      </div>
      <p>
        If they say yes, both cards change hands at once:{" "}
        {known ? (
          <>
            you keep one {give} and have your first {get}.
          </>
        ) : (
          "you keep one of yours and have your first of theirs."
        )}{" "}
        If they say no, nothing moves.
      </p>
    </>
  );
}

/** Rare, because 30 is the rung nearest to what a copy pays on average (dust.ts). */
const SOLD = "rare";

/**
 * What selling buys, in the Dust desk's own prices. The sums are done here and not written
 * down, so the example cannot go on promising a price that has changed.
 */
export function SaleExample() {
  const each = SELL_BY_SECRET_TIER[SOLD];
  const pull = DUST_PRICES.bonusPull;
  const copies = Math.ceil(pull / each);
  const rows = [
    {
      what: `You sell ${copies} Rare secrets you have twice`,
      detail: `${each} Dust each`,
      dust: `+${copies * each}`,
    },
    {
      what: "You buy a bonus secret pull",
      detail: "One more surprise card, on top of your free pack",
      dust: `−${pull}`,
    },
    { what: "Dust left over", detail: null, dust: String(copies * each - pull) },
  ];
  return (
    <>
      <div className="nf-receipt mt-4 mb-3">
        <h3 className="nf-receipt-head">
          <span>An example</span>
          <span>Dust desk prices</span>
        </h3>
        <ul>
          {rows.map(({ what, detail, dust }) => (
            <li key={what}>
              <span className="nf-receipt-what">
                {/* Not the pack's own line, which stops after two: the number is in the third. */}
                <b className="block">{what}</b>
                {detail && <span className="nf-receipt-detail">{detail}</span>}
              </span>
              <b className="nf-example-dust">{dust}</b>
            </li>
          ))}
        </ul>
      </div>
      <p>
        A Common pays {SELL_BY_SECRET_TIER.common}, a Mythic {SELL_BY_SECRET_TIER.mythic}. The card
        you pull can be one you already have.
      </p>
    </>
  );
}
