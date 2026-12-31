import { claimRosterKey } from "@/lib/query-keys";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Gem } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEventBundle } from "@/hooks/use-event-bundle";
import { useMemberSession } from "@/lib/member-token";
import { GuestTab, SaleExample } from "@/components/guest-tab";
import { useAuthUser } from "@/hooks/use-account";
import { useDustBalance } from "@/hooks/use-dust";
import { useEventCardBack, useEventCardUrls } from "@/hooks/use-photo-urls";
import { useMarketListings } from "@/hooks/use-market";
import { useTradeNudge } from "@/hooks/use-trade-nudge";
import { getClaimRoster } from "@/lib/member.functions";
import { rarityMap, rarityStyle } from "@/lib/card-rarity";
import type { RosterCardLookup } from "@/components/trade-offer-card";
import { DustShopPanel } from "@/components/dust-shop";
import { ListError } from "@/components/list-error";
import { PageTabs } from "@/components/page-tabs";
import { useHeld } from "@/hooks/use-held";
import { playerKnownAs, useKnownAs } from "@/hooks/use-known-as";
import { MarketPanel } from "@/components/market-panel";
import { FeedDegradedBanner, FeedError, FeedLoading } from "@/components/feed-state";
import { dustLive } from "@/lib/dust";

export const Route = createFileRoute("/players/shop")({
  head: () => ({
    meta: [
      { title: "Market — Nobody Famous" },
      {
        name: "description",
        content:
          "Buy and sell cards for dust, spend it on a bonus pull, burn your spares, or re-roll a finish.",
      },
      { property: "og:title", content: "Nobody Famous — Market" },
      { property: "og:description", content: "What dust buys." },
    ],
  }),
  component: ShopPage,
});

/** What is in the purse. A count that failed says so: "Counting…" promises a number. */
function Credit({ dust }: { dust: ReturnType<typeof useDustBalance> }) {
  const balance = dust.data?.balance;
  if (balance == null && dust.isError)
    return <ListError what="your balance" onRetry={() => void dust.refetch()} />;
  return (
    <p className="nf-credit" aria-live="polite">
      <Gem aria-hidden />
      {balance == null ? (
        <span className="text-meta text-muted-foreground">Counting…</span>
      ) : (
        <>
          <span className="sr-only">You have </span>
          {balance.toLocaleString()} dust
        </>
      )}
    </p>
  );
}

/**
 * The dust economy, with a screen of its own.
 *
 * The chrome and the fetching live here; every transaction lives in
 * MarketPanel or DustShopPanel, both of which take what they need as props so
 * their cache bookkeeping can be pinned by a test. useEventBundle is fine on a
 * full screen — unlike in the nav, where the realtime channel it opens would ride
 * every page.
 *
 * OTHER PEOPLE COME FIRST, and the order of the tabs is the argument: what they sell, what
 * you sell, then the house. What another member will pay for your spare is the more
 * interesting question, and the mill is the floor underneath it rather than the headline.
 */
type Area = "cards" | "stall" | "desk";

// eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it
function ShopPage() {
  const navigate = useNavigate();
  const { event, bundle, loading, error, realtimeDegraded, refetch } = useEventBundle();
  const member = useMemberSession();
  const participantId = member?.participantId ?? null;
  const { loading: authLoading } = useAuthUser();
  const dustOn = dustLive(event);
  // Same gate the vault's chip uses: no balance to ask for while the economy is
  // off, and none to ask for on behalf of somebody with no name yet.
  const dust = useDustBalance(dustOn ? participantId : null);

  const cards = useEventCardUrls(event?.id ?? null);
  // The event's universal back, never a player's — it is what a card you have not
  // pulled yet is shown as, so it must give nothing about that card away.
  const cardBack = useEventCardBack(event?.id ?? null);

  // Joining the topic the shelf hands back is how a SELLER hears that their card
  // sold: the sale is quiet, so there is no trade feed to ride and nothing else on
  // this screen would ever go and look. Payload-free, so it only ever means "go
  // and ask properly" — see nudge.server.ts.
  const market = useMarketListings(dustOn ? participantId : null);
  useTradeNudge(market.data?.nudgeTopic ?? null, participantId);

  // The lists hold card copy ids; the bundle is the only place a name lives.
  const nameFor = useCallback(
    (eventParticipantId: string) =>
      bundle?.participants.find((p) => p.id === eventParticipantId)?.participant.name ?? "—",
    [bundle],
  );

  // Sellers and buyers are participants rather than roster entries, and somebody
  // who has claimed a player may not be on this event's roster at all — the same
  // two-source lookup the Trading Post builds.
  const rosterFn = useServerFn(getClaimRoster);
  const roster = useQuery({
    queryKey: claimRosterKey(),
    queryFn: () => rosterFn(),
    staleTime: 5 * 60_000,
    // Not gated on the switch: the stall still renders while dust is off, and a
    // sold listing there names the person who bought it.
    enabled: !!participantId,
  });

  const nameOf = useCallback(
    (id: string) => {
      const onRoster = bundle?.participants.find((p) => p.participant_id === id);
      if (onRoster?.participant.name) return onRoster.participant.name;
      return roster.data?.find((p) => p.id === id)?.name ?? "Someone";
    },
    [bundle, roster.data],
  );

  const [area, setArea] = useState<Area>("cards");
  /** Where the shelf was when somebody left it to earn what a card costs. */
  const shelfAt = useRef<number | null>(null);
  /** They came to the desk for dust, and not to spend it. */
  const [earning, setEarning] = useState(false);
  const turnTo = (to: Area) => {
    setEarning(false);
    setArea(to);
  };
  const earn = (from: number) => {
    shelfAt.current = from;
    setEarning(true);
    setArea("desk");
  };
  // A shelf that could not be read is one line and a button. The place on it waits until it stands.
  const stands = !!market.data && !market.isError;
  useLayoutEffect(() => {
    if (area === "desk" || (area === "cards" && !stands)) return;
    if (area === "cards" && shelfAt.current !== null) window.scrollTo(0, shelfAt.current);
    shelfAt.current = null;
  }, [area, stands]);
  const [listing, setListing] = useState(false);
  const list = () => {
    turnTo("stall");
    setListing(true);
  };
  // With nothing on the shelf the way to put something there stands under the invitation to, and
  // not across the page from it as well.
  const bare = !market.isError && market.data?.listings.length === 0;
  const rosterIds = useMemo(() => (bundle?.participants ?? []).map((p) => p.id), [bundle]);
  const heldOf = useHeld(event?.id ?? null, rosterIds);

  const rarities = useMemo(() => rarityMap(bundle ?? null), [bundle]);

  /** event_participant_id → the face the tiles render. */
  const lookup: RosterCardLookup = useMemo(() => {
    const byEp = new Map((bundle?.participants ?? []).map((p) => [p.id, p]));
    return (eventParticipantId: string) => {
      const ep = byEp.get(eventParticipantId);
      return {
        name: ep?.participant.name ?? "—",
        frontUrl: cards.data?.[eventParticipantId]?.front ?? null,
        rarity: rarities.get(eventParticipantId) ?? rarityStyle("base"),
        known: ep ? playerKnownAs(ep.participant) : [],
      };
    };
  }, [bundle, cards.data, rarities]);
  const knownAs = useKnownAs(lookup);

  if (loading && !bundle) {
    return (
      <div className="card-bg min-h-[var(--page-min-h)]">
        <div className="nf-page">
          <FeedLoading label="Reading the combine…" />
        </div>
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <div className="card-bg min-h-[var(--page-min-h)]">
        <div className="nf-page">
          <FeedError message={error.message} onRetry={() => void refetch()} />
        </div>
      </div>
    );
  }

  return (
    <div className="card-bg min-h-[var(--page-min-h)]">
      <div className="nf-page">
        <header className="nf-page-head mb-1 flex-wrap">
          <h1 className="nf-title">Market</h1>
          <span aria-hidden className="nf-stamp">
            717 &nbsp;•&nbsp; Card Co.
          </span>
        </header>
        {/* The same banner five other screens show. This one watches the event
          channel too and said nothing when it went down — a frozen screen
          with no signal is the exact failure the health states exist for. */}
        {(realtimeDegraded || !!error) && <FeedDegradedBanner className="mt-3" />}
        {!dustOn && (
          <p className="mt-2 text-meta text-muted-foreground">
            The commissioner has not switched dust on yet.
          </p>
        )}

        {/* The tab disappears when dust is off, but a bookmark does not — and a
            404 on a screen that worked yesterday reads as a broken app rather
            than a switch somebody flipped.

            THE STALL SURVIVES THE SWITCH, and that is not decoration: the
            commissioner can turn the economy off with cards still on the shelf,
            and cancel_market_listing is deliberately the one RPC in the feature
            with no dust_enabled() gate so those cards are never stranded. This
            branch is what makes that reachable. MarketPanel renders the stall
            alone here — no shelf, no listing flow — and nothing at all when there
            is neither a listing up nor a settled sale to report. */}
        {!dustOn ? (
          <>
            <p className="text-sm text-muted-foreground">
              Nothing to spend and nothing to earn until it is.{" "}
              <Link
                to="/players"
                activeOptions={{ exact: true }}
                className="inline-flex min-h-11 items-center font-bold text-primary hover:underline pointer-fine:min-h-0"
              >
                Back to the vault
              </Link>
            </p>
            {participantId && (
              <div className="mt-6">
                <MarketPanel
                  balance={dust.data?.balance}
                  participantId={participantId}
                  eventId={event?.id ?? null}
                  nameFor={nameFor}
                  nameOf={nameOf}
                  lookup={lookup}
                  backUrl={cardBack.data?.urls ?? null}
                  show="stall"
                  dustOn={false}
                />
              </div>
            )}
          </>
        ) : !participantId ? (
          !authLoading && (
            <GuestTab
              title="Sell spare cards for Dust"
              door="Sell spare cards for Dust"
              why="Dust is kept under a name: an account works, and so does a player code."
              action="Save your cards and sell"
              next="/players/shop"
            >
              <SaleExample />
            </GuestTab>
          )
        ) : (
          <div className="nf-cols">
            <div className="min-w-0">
              <PageTabs
                label="Market sections"
                tab={area}
                onTab={turnTo}
                tabs={[
                  { key: "cards", label: "Cards" },
                  { key: "stall", label: "My stall" },
                  { key: "desk", label: "Dust desk" },
                ]}
              />
              {area === "desk" ? (
                <DustShopPanel
                  earning={earning}
                  balance={dust.data?.balance}
                  participantId={participantId}
                  eventId={event?.id ?? null}
                  nameFor={nameFor}
                  lookup={lookup}
                  heldOf={heldOf}
                  knownAs={knownAs}
                  backUrl={cardBack.data?.urls ?? null}
                />
              ) : (
                <MarketPanel
                  balance={dust.data?.balance}
                  counting={{
                    failed: dust.isError,
                    asking: dust.isFetching,
                    onAgain: () => void dust.refetch(),
                  }}
                  participantId={participantId}
                  eventId={event?.id ?? null}
                  nameFor={nameFor}
                  nameOf={nameOf}
                  lookup={lookup}
                  heldOf={heldOf}
                  backUrl={cardBack.data?.urls ?? null}
                  knownAs={knownAs}
                  show={area}
                  listing={listing}
                  onListing={setListing}
                  onList={bare ? list : undefined}
                  onEarn={earn}
                  onVault={() => void navigate({ to: "/players" })}
                  dustOn
                />
              )}
            </div>

            <aside aria-label="Your balance" className="min-w-0">
              <h2 className="nf-mark nf-rule text-paper">Your balance</h2>
              <Credit dust={dust} />
              {area === "cards" ? (
                !bare && (
                  <button type="button" className="nf-btn nf-btn-alt w-full" onClick={list}>
                    List a spare
                    <ArrowRight aria-hidden className="h-4 w-4" />
                  </button>
                )
              ) : (
                <button
                  type="button"
                  className="nf-btn nf-btn-alt w-full"
                  onClick={() => turnTo("cards")}
                >
                  Back to cards
                </button>
              )}
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
