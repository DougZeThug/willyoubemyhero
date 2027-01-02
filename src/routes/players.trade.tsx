import { useSendOutcome } from "@/hooks/use-send-outcome";
import { useBackStep } from "@/hooks/use-back-step";
import { Activity } from "react";
import { takePrint } from "@/lib/wish-focus";
import type { MatchSeed } from "@/lib/match-draft";
import { wishInput } from "@/lib/wishlist";
import { WishLine, Wishlist } from "@/components/wishlist";
import { useWishlist } from "@/hooks/use-wishlist";
import { errorMessage } from "@/lib/errors";
import { useTransientId } from "@/hooks/use-transient-id";
import {
  claimRosterKey,
  collectionTrophiesKey,
  invalidateCardsMoved,
  tradeFeedKey,
  tradeOffersKey,
} from "@/lib/query-keys";
import { memberIdentityOrNull } from "@/lib/identity";
import { createFileRoute, useCanGoBack, useNavigate, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { useEventBundle } from "@/hooks/use-event-bundle";
import { Cameo } from "@/components/brand/cameo";
import { CollectionComplete } from "@/components/collection-complete";
import { PresentationMode } from "@/components/presentation-mode";
import { alreadyCelebrated, markTrophiesCelebrated, trophyKey } from "@/lib/trophy-seen";
import type { CompletedCollection } from "@/lib/collection-trophies";
import { useEventCardBack, useEventCardUrls } from "@/hooks/use-photo-urls";
import { useMemberSession } from "@/lib/member-token";
import { useAuthUser } from "@/hooks/use-account";
import { getClaimRoster } from "@/lib/member.functions";
import {
  acceptTradeOffer,
  cancelTradeOffer,
  createTradeOffer,
  declineTradeOffer,
  reopenTradeOffer,
} from "@/lib/trades.functions";
import { useTradeFeed, useTradeOffers, useTradeSpares } from "@/hooks/use-trades";
import { markTradeOffersSeen } from "@/hooks/use-trade-badge";
import { useDocumentVisible } from "@/hooks/use-document-visible";
import { takeTradeIntent, type TradeIntent } from "@/lib/trade-intent";
import { useTradeAsk, useWaitingAsk } from "@/hooks/use-trade-ask";
import { gainOf as gainOver, type GainOf } from "@/lib/trade-gain";
import { stagedTitles, type Staged } from "@/lib/trade-staging";
import { sparesIn } from "@/lib/spare-titles";
import { rarityMap, rarityStyle } from "@/lib/card-rarity";
import { arrivalRarity, OFFER_CHANGED, OFFER_UNREAD } from "@/lib/trades";
import { burst } from "@/lib/card-confetti";
import type { RosterCardLookup } from "@/components/trade-offer-card";
import { TradeBuilder } from "@/components/trade-builder";
import { TradeFeedPanel } from "@/components/trade-feed";
import { TradeOffersPanel } from "@/components/trade-offers";
import { GuestTab, OfferExample } from "@/components/guest-tab";
import { PageTabs } from "@/components/page-tabs";
import { TradeTray } from "@/components/trade-tray";
import { useFaceOf, useMine, type HeldOf } from "@/hooks/use-held";
import { playerKnownAs, useKnownAs } from "@/hooks/use-known-as";
import { FeedDegradedBanner } from "@/components/feed-state";
import { isOnlineNow, OFFLINE_MESSAGE, useIsOnline } from "@/hooks/use-online";
import { cue } from "@/lib/card-sfx";

export const Route = createFileRoute("/players/trade")({
  /**
   * `make=1` is the builder being open, and nothing else.
   *
   * A search param rather than component state so the phone's back gesture
   * closes the builder instead of walking off the Trading Post with a half-built
   * offer. It names no card — `theirId` and both trays stay in memory — so the
   * rule that a secret card must never be addressable is untouched.
   *
   * The return type is annotated rather than inferred, for the reason
   * players.$id.tsx records: an inferred `{ make: 1 | undefined }` makes
   * router-core treat the key as REQUIRED at every call site, and three other
   * screens link here without it.
   */
  validateSearch: (search: Record<string, unknown>): { make?: 1; wishlist?: 1 } => ({
    wishlist: search.wishlist === 1 || search.wishlist === "1" ? 1 : undefined,
    make: search.make === 1 || search.make === "1" ? 1 : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Trading Post — Nobody Famous" },
      {
        name: "description",
        content: "Swap your spare cards with the rest of the league. Offer, haggle, accept.",
      },
      { property: "og:title", content: "Nobody Famous — Trading Post" },
      { property: "og:description", content: "Your dupes are somebody else's missing card." },
    ],
  }),
  component: TradePage,
});

type Tab = "inbox" | "sent" | "feed";

/**
 * How long the offer you just sent stays ringed in the outbox.
 *
 * Long enough to outlive `refreshMine()`, because the card does not exist yet
 * when the highlight is set — it arrives with the refetch. Short enough to be
 * over before anybody acts on it, so it never reads as a state the offer is in.
 */
const HIGHLIGHT_MS = 4000;

/** With no signal a read waits without failing, and nobody should watch it do that. */
function readState(q: {
  isError: boolean;
  isPending: boolean;
  isFetching: boolean;
  isPaused: boolean;
}) {
  if (q.isFetching && (q.isError || q.isPending)) return "loading";
  return q.isError || (q.isPending && q.isPaused) ? "failed" : q.isPending ? "loading" : "ready";
}

function useTradeContext() {
  const { event, bundle, loading, error, realtimeDegraded } = useEventBundle();
  const me = useMemberSession();
  const navigate = useNavigate();
  const router = useRouter();
  const canGoBack = useCanGoBack();

  const { loading: authLoading } = useAuthUser();
  const qc = useQueryClient();
  const cards = useEventCardUrls(event?.id ?? null);
  // The event's universal back, never a player's — it is what a card you have not
  // pulled yet is shown as, so it must give nothing about that card away.
  const cardBack = useEventCardBack(event?.id ?? null);
  const backUrl = cardBack.data?.urls ?? null;
  // Every control on this screen moves cards on a server. Offline they can only
  // fail, and a trade that fails silently reads as one that happened — so they
  // go quiet with the reason on them rather than throwing a toast a second
  // later. Reading the inbox still works: that half is cache.
  const offline = !useIsOnline();

  const myId = me?.participantId ?? null;
  const offers = useTradeOffers(myId);
  const feed = useTradeFeed(event?.id ?? null, myId);

  const [tab, setTab] = useState<Tab>("inbox");
  const [pending, setPending] = useState<string | null>(null);
  /** The offer just sent, so the outbox can say which one it is. */
  const [highlightId, setHighlightId] = useTransientId(HIGHLIGHT_MS);
  /**
   * Sets this trade just finished for the person holding the phone.
   *
   * A queue rather than one value: a two-way swap can close two, and the second
   * ceremony runs when the first is dismissed. Almost always empty, occasionally
   * one, and the two-entry case is why this is not a single slot.
   */
  const [completions, setCompletions] = useState<CompletedCollection[]>([]);

  async function refreshMine() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: tradeOffersKey(myId) }),
      qc.invalidateQueries({ queryKey: tradeFeedKey(event?.id) }),
      // The collection caches too, rather than leaving them to the realtime
      // handler in useTradeFeed. That handler is what updates everybody ELSE, and
      // it is the wrong thing to depend on for the person who just pressed
      // accept: the channel may still be subscribing when they arrive from the
      // vault and act immediately, and realtime may be unavailable entirely.
      // `my-card-stats` holds for 60s and `my-secrets` for five minutes, so
      // getting this wrong shows somebody their pre-trade collection for minutes.
      invalidateCardsMoved(qc, {
        eventId: event?.id,
        participantId: myId,
        actor: memberIdentityOrNull(myId),
      }),
    ]);
  }

  return {
    event,
    bundle,
    loading,
    error,
    realtimeDegraded,
    me,
    navigate,
    router,
    canGoBack,
    authLoading,
    qc,
    cards,
    backUrl,
    offline,
    myId,
    offers,
    feed,
    tab,
    setTab,
    pending,
    setPending,
    highlightId,
    setHighlightId,
    completions,
    setCompletions,
    refreshMine,
  };
}
type TradeContext = ReturnType<typeof useTradeContext>;

function useTradeInventory({ bundle, cards, myId, event }: TradeContext) {
  // The same list /claim reads, but a different column of it: `reachable`, which
  // is "claimed a code OR signed into an account". create_trade_offer applies the
  // same test, so the picker and the server agree about who can be offered to.
  const rosterFn = useServerFn(getClaimRoster);
  const roster = useQuery({
    queryKey: claimRosterKey(),
    queryFn: () => rosterFn(),
    staleTime: 5 * 60_000,
  });

  const nameOf = useMemo(() => {
    const byId = new Map(
      (bundle?.participants ?? []).map((p) => [p.participant_id, p.participant.name]),
    );
    for (const p of roster.data ?? []) if (!byId.has(p.id)) byId.set(p.id, p.name);
    return (participantId: string) => byId.get(participantId) ?? "Someone";
  }, [bundle, roster.data]);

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

  /** Everyone reachable on a device and not you — the only valid counterparties. */
  const counterparties = useMemo(
    () => (roster.data ?? []).filter((p) => p.reachable && p.id !== myId),
    [roster.data, myId],
  );

  // Four pairs are four spares, as the Market counts them too.
  const mySpares = useTradeSpares(myId, myId).data;
  const spareCount = useMemo(
    () => (mySpares ? sparesIn(stagedTitles(mySpares)) : null),
    [mySpares],
  );

  const rosterIds = useMemo(() => (bundle?.participants ?? []).map((p) => p.id), [bundle]);
  const mineOf = useMine(event?.id ?? null, rosterIds);
  const faceOf = useFaceOf();
  const heldOf: HeldOf = (item) => mineOf(item)?.count ?? null;
  const gainOf: GainOf = (item, leaving) => gainOver(item, mineOf(item)?.best, leaving);

  return {
    roster,
    nameOf,
    rarities,
    lookup,
    knownAs,
    counterparties,
    spareCount,
    faceOf,
    heldOf,
    gainOf,
  };
}

function useTradeArrival({ event, bundle, myId, navigate }: TradeContext) {
  const { make, wishlist } = Route.useSearch();
  /**
   * The card somebody tapped "Offer this card" or "Ask for this card" on (§6).
   *
   * Taken in a state initialiser, so it is consumed exactly once per arrival at
   * this route: a second visit is a blank builder, which is what an intent left
   * lying around would quietly stop being. Kept here rather than in the builder
   * because the builder is not mounted when the route arrives.
   *
   * CLEARED the moment the builder has it, and that is load-bearing rather than
   * tidiness — see the effect below.
   */
  const [intent, setIntent] = useState<TradeIntent | null>(() => takeTradeIntent());
  /** The same thing from somebody who had to go and get a name first. */
  const [arrivals, setArrivals] = useState(0);
  const arrive = useCallback((wanted: TradeIntent) => {
    setIntent(wanted);
    setArrivals((n) => n + 1);
  }, []);
  const builderOpen = make === 1;
  const waitingAsk = useWaitingAsk();
  const asking = useTradeAsk(event?.id ?? null, bundle, arrive, builderOpen);

  const wishOpen = wishlist === 1 && !builderOpen && !intent && !waitingAsk;
  /**
   * An intent opens the builder on arrival, REPLACING the entry rather than
   * pushing one.
   *
   * Both places that set an intent push `/players/trade` themselves, so replacing
   * here means Back from the builder returns to the card somebody was looking at.
   * Pushing would strand them on an empty Offers tab instead.
   *
   * The clear is the important half. An intent that stays non-null re-fires this
   * every time the builder closes — so sending the offer, which navigates the
   * `make` param away, reopened the flow on the spot with the same card staged,
   * and Cancel could not close it either. Safe to clear the instant the builder
   * is up: TradeBuilder seeds its own copy from this prop at mount and never
   * reads it again.
   *
   * `myId` is in that condition because the builder RENDERS behind the signed-out
   * gate below, and this effect does not: hooks run whichever branch returns. The
   * two conditions have to be the same one, or a visit with no name yet would
   * spend the intent on a builder that never mounted, and wipe the note of what
   * was asked for off its own history entry (see useTradeAsk).
   */
  useEffect(() => {
    if (!intent || !myId) return;
    if (builderOpen) {
      setIntent(null);
      return;
    }
    navigate({ to: ".", search: { make: 1 as const }, replace: true });
  }, [intent, builderOpen, myId, navigate]);

  return { intent, setIntent, arrivals, builderOpen, waitingAsk, asking, wishOpen, wishlist };
}
type Arrival = ReturnType<typeof useTradeArrival>;

function useDraftState({ me, navigate, router }: TradeContext, builderOpen: boolean) {
  const wishes = useWishlist(true);
  const [focus, setFocus] = useState(takePrint);
  const [draft, seed] = useState<MatchSeed | null>();
  const finishing = useRef(false);
  const review = useBackStep("matchedReview", () => {
    if (finishing.current) {
      finishing.current = false;
      navigate({ to: ".", search: {}, replace: true });
    }
  });
  function leaveSent() {
    if (router.history.location.state.matchedReview) {
      finishing.current = true;
      review.back();
    } else navigate({ to: ".", search: {}, replace: true });
  }
  const [owner, bindOwner] = useState(wishes.owner);
  const suspended = Boolean(draft) && owner === wishes.owner && wishes.suspended;
  const current = suspended
    ? draft
    : draft && draft.scope === wishes.state?.scope && wishes.state.available && wishes.state.joined
      ? draft
      : undefined;
  // Navigation is asynchronous. Only a transition *out* of the builder discards its seed.
  const [wasOpen, setWasOpen] = useState(builderOpen);
  if (builderOpen !== wasOpen) {
    setWasOpen(builderOpen);
    if (!builderOpen) seed(() => undefined);
  }
  if (builderOpen && draft && !current) seed(null);
  const [unresolved, setUncertain, resolveStatus] = useSendOutcome(me);
  const uncertain = unresolved && unresolved.scope === wishes.state?.scope ? unresolved : undefined;
  return {
    focus,
    setFocus,
    wishes,
    draft,
    seed,
    bindOwner,
    suspended,
    current,
    review,
    leaveSent,
    unresolved,
    uncertain,
    setUncertain,
    resolveStatus,
  };
}
type DraftState = ReturnType<typeof useDraftState>;

function useInboxRead(
  { tab, offers }: TradeContext,
  { wishlist, waitingAsk, builderOpen, intent }: Arrival,
  { wishes, uncertain, unresolved }: DraftState,
) {
  // Reading the inbox is what clears the dot, so it goes as soon as the list is on the screen
  // rather than on a tap nobody would think to make. Only then: an offer that comes in while
  // somebody reads the Feed, or puts one of their own together over all of this, or has the phone
  // in their pocket, is one they have not seen. Above the signed-out gate below, because hooks
  // cannot live behind an early return.
  const visible = useDocumentVisible();
  const reading =
    (!unresolved || Boolean(wishes.state && !uncertain)) &&
    !wishlist &&
    !waitingAsk &&
    visible &&
    tab === "inbox" &&
    !builderOpen &&
    !intent;
  useEffect(() => {
    if (!offers.data || !reading) return;
    markTradeOffersSeen(offers.data.inbox.map((o) => o.id));
  }, [offers.data, reading]);
}

function useTradePage() {
  const context = useTradeContext();
  const {
    router,
    navigate,
    canGoBack,
    setTab,
    setHighlightId,
    refreshMine,
    setCompletions,
    myId,
    offers,
    qc,
    setPending,
  } = context;
  const inventory = useTradeInventory(context);
  const { nameOf, rarities } = inventory;
  const arrival = useTradeArrival(context);
  const { wishOpen } = arrival;
  const matches = useDraftState(context, arrival.builderOpen);
  const {
    review,
    current,
    wishes,
    resolveStatus,
    seed,
    uncertain,
    bindOwner,
    leaveSent,
    setUncertain,
  } = matches;
  useInboxRead(context, arrival, matches);
  const acceptFn = useServerFn(acceptTradeOffer);
  const declineFn = useServerFn(declineTradeOffer);
  const cancelFn = useServerFn(cancelTradeOffer);
  const proposeFn = useServerFn(createTradeOffer);
  const reopenFn = useServerFn(reopenTradeOffer);

  function openBuilder() {
    seed(() => undefined);
    navigate({ to: ".", search: (old) => ({ ...old, make: 1 as const }) });
  }

  function closeBuilder() {
    // Back rather than a fresh navigate, so the history entry the open pushed is
    // spent rather than stacked — otherwise Back reopens what you just cancelled.
    if (canGoBack) router.history.back();
    else navigate({ to: ".", search: {}, replace: true });
  }

  async function reconcile(receipt: Pick<MatchSeed, "scope" | "key">) {
    try {
      const result = await wishes.request({
        action: "outcome",
        scope: receipt.scope,
        key: receipt.key,
      });
      if (!result || !resolveStatus(receipt)) return;
      if (result.offerId) {
        setTab("sent");
        setHighlightId(result.offerId);
        leaveSent();
        await refreshMine();
      } else if (result.unknown || !result.replacement) {
        // Never infer a failed Send from an expired status record.
        setTab("sent");
        leaveSent();
        toast.error("Couldn’t confirm that offer. Check Sent before making another.");
        await refreshMine();
      } else {
        const nextKey = result.replacement;
        seed((previous) =>
          previous?.key === receipt.key && previous.scope === receipt.scope
            ? { ...previous, key: nextKey }
            : previous,
        );
        if (router.history.location.state.matchedReview) review.back();
        toast.error(
          current
            ? "No offer was sent. Review your cards again."
            : "No offer was sent. Check matches again.",
        );
      }
    } catch {
      // A failed status check never retries a write.
    }
  }
  function build(selection: MatchSeed) {
    if (uncertain || !wishOpen || selection.scope !== wishes.state?.scope) return;
    bindOwner(wishes.owner);
    seed(selection);
    navigate({ to: ".", search: { make: 1 }, resetScroll: false, replace: true });
  }
  async function accept(offerId: string, reviewed: string[]) {
    setPending(offerId);
    try {
      const res = await acceptFn({ data: { offerId, reviewed } });
      if (res.ok) {
        // MINE ONLY: a two-way swap can finish a set for the other person too and
        // the response names them both, but their ceremony is theirs — the realtime
        // subscription on collection_trophies is what tells their phone.
        //
        // Defaulted rather than asserted, because this response crosses a version
        // boundary: a phone left open across a deploy, or a stubbed response, and
        // reading `.filter` off an absent field turns a trade that worked into a
        // thrown error on the one screen that just moved somebody's cards.
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- crosses a version boundary, see above
        const mine = (res.completedCollections ?? []).filter((c) => c.participantId === myId);
        if (mine.length) {
          // Claimed before the refetch, so the global host does not play these a
          // second time. The OTHER party's trophies are deliberately left
          // unclaimed — their phone is where those belong.
          //
          // That only settles one direction of the race, though. The realtime
          // INSERT on collection_trophies can arrive, invalidate and refetch
          // while this accept is still in the air, and then the host queued its
          // ceremony first — asked afterwards it says yes, and firing ours too
          // puts an identical overlay underneath the one already on screen.
          // Asked BEFORE marking, so the answer is about the host and not about
          // the line below it — and per set rather than all-or-nothing, because
          // one trade can close two and the host may have got to only one.
          const unplayed = myId
            ? mine.filter((c) => !alreadyCelebrated(trophyKey(myId, c.collection)))
            : mine;
          if (myId) {
            markTrophiesCelebrated(mine.map((c) => trophyKey(myId, c.collection)));
          }
          qc.invalidateQueries({ queryKey: collectionTrophiesKey() });
          // Queued rather than collapsed: one trade genuinely can close two sets,
          // and showing one of them would be a worse bug than showing neither.
          // Append so concurrent accepts for different offers do not overwrite
          // ceremonies that are still waiting to play.
          if (unplayed.length) setCompletions((q) => [...q, ...unplayed]);
        } else {
          cue("stamp");
          // The messages leave while something has the whole screen, and come back after it.
          // He doesn't: it is still the same trade.
          const beenRef = { current: false };
          toast.success(
            <>
              <Cameo bit="trade" beenRef={beenRef} />
              Trade done
            </>,
          );
          // The same flourish a pack pull gets, at half strength: a swap is a
          // smaller moment than a hit, but it is still a card arriving.
          //
          // In the arriving card's OWN palette, which this screen used to be the
          // one place not to do — it fired a literal "podium" whatever landed, so
          // a dnf card came in gold and a base one read as a podium finish. The
          // map it needs has been sitting in scope for the tiles all along.
          burst(
            arrivalRarity(
              [...(offers.data?.inbox ?? []), ...(offers.data?.outbox ?? [])].find(
                (o) => o.id === offerId,
              ),
              myId,
              rarities,
            ),
            0.7,
          );
        }
      } else if (res.reason === "voided") {
        toast.error("One of those cards has already moved on");
      } else if (res.reason === "incomplete") {
        toast.error(OFFER_UNREAD);
      } else if (res.reason === "changed") {
        toast(OFFER_CHANGED);
      } else {
        toast("That offer was already settled");
      }
    } catch (e) {
      toast.error(errorMessage(e, "Could not accept"));
    } finally {
      // In `finally` because a dropped connection AFTER the server moved the
      // cards throws here, and skipping the refresh would leave the vault, the
      // spares and the secrets showing the pre-trade collection for minutes.
      await refreshMine();
      setPending(null);
    }
  }

  /**
   * Put back an offer this device has just declined or pulled.
   *
   * The one reversible answer in the app, which is why it is the only one that
   * gets an Undo (§19): neither decline nor cancel moves a card, so
   * `reopen_trade_offer` is a status flip and not a re-trade. Every condition —
   * that it is still declined or cancelled, that this is the person who answered
   * it, that it is inside the window, and that every staked card is still held —
   * is decided under lock in the RPC. This only reports.
   */
  async function undoResolve(offerId: string, kind: "decline" | "cancel") {
    // Quiet for the same reason every other write on this screen is: offline it
    // can only fail, and an Undo that appears to have worked is worse than one
    // that says it cannot.
    //
    // Asked of the browser rather than read off `offline`, because the toast is
    // mounted at the app root and outlives this route: walk back to the vault
    // with it still up and every React value this closure captured stops moving,
    // including a ref an effect here was keeping current.
    if (!isOnlineNow()) {
      toast(OFFLINE_MESSAGE);
      return;
    }
    try {
      const res = await reopenFn({ data: { offerId } });
      if (res.ok) toast.success(kind === "decline" ? "Offer's back" : "Offer's out there again");
      else if (res.reason === "stale") toast.error("One of those cards has already moved on");
      else if (res.reason === "expired") toast("Too late to undo that one");
      else toast("That offer was already settled");
    } catch (e) {
      toast.error(errorMessage(e, "Could not undo that"));
    } finally {
      // Whatever happened, both screens are now wrong about this offer.
      await refreshMine();
    }
  }

  async function resolve(offerId: string, kind: "decline" | "cancel") {
    setPending(offerId);
    try {
      const res = await (kind === "decline" ? declineFn : cancelFn)({ data: { offerId } });
      if (res.ok) {
        // Five seconds on screen, against the longer window the RPC allows: the
        // toast is the prompt, and the slack behind it is what a slow round trip
        // and a backgrounded tab need. Offered on the success path only — an
        // offer somebody else already settled has nothing to put back.
        toast.success(kind === "decline" ? "Declined" : "Offer pulled", {
          duration: 5000,
          action: {
            label: "Undo",
            onClick: () => undoResolve(offerId, kind),
          },
        });
      } else toast("That offer was already settled");
      await refreshMine();
    } catch (e) {
      toast.error(errorMessage(e, "Could not do that"));
    } finally {
      setPending(null);
    }
  }

  /**
   * Send what the builder built.
   *
   * Answers with the new offer's id so the outbox can ring it, or null so the
   * builder knows to stay open with every staged card still in place — a failure
   * that closed the flow would throw away work nobody could get back.
   */
  async function propose(offer: {
    recipientId: string;
    give: Staged[];
    want: Staged[];
    match?: MatchSeed;
    reviewed?: string[];
  }): Promise<string | null> {
    setPending("compose");
    try {
      const matched = offer.match;
      const res = matched
        ? await wishes.request(
            wishInput.parse({
              action: "send",
              scope: matched.scope,
              reviewed: offer.reviewed,
              key: matched.key,
              recipientId: offer.recipientId,
              give: offer.give.map((s) => s.payload),
              want: offer.want.map((s) => s.payload),
            }),
          )
        : await proposeFn({
            data: {
              recipientId: offer.recipientId,
              give: offer.give.map((s) => s.payload),
              want: offer.want.map((s) => s.payload),
            },
          });
      if (!res || !("offerId" in res)) {
        toast.error(
          res && "open" in res
            ? "An offer is already open. Check Inbox or Sent."
            : "This trade changed. Check matches again.",
        );
        return null;
      }
      cue("stamp");
      toast.success(`Offer sent to ${nameOf(offer.recipientId)}`);
      setTab("sent");
      setHighlightId(res.offerId);
      // Replace rather than history.back(): back out of a SENT offer must not be
      // able to reopen a builder holding cards that have already moved.
      leaveSent();
      await refreshMine();
      return res.offerId;
    } catch (e) {
      if (offer.match) {
        setUncertain({ scope: offer.match.scope, key: offer.match.key });
        await reconcile(offer.match);
      } else toast.error(errorMessage(e, "Could not send that offer"));
      return null;
    } finally {
      setPending(null);
    }
  }

  return {
    ...context,
    ...inventory,
    ...arrival,
    ...matches,
    openBuilder,
    closeBuilder,
    reconcile,
    build,
    accept,
    resolve,
    propose,
  };
}
type TradeView = ReturnType<typeof useTradePage>;
type MemberView = { view: TradeView; me: NonNullable<TradeView["me"]> };

function TradePage() {
  const view = useTradePage();
  const {
    me,
    authLoading,
    asking,
    loading,
    bundle,
    backUrl,
    openBuilder,
    realtimeDegraded,
    error,
  } = view;
  // Null on the first render whether or not a token exists — useMemberSession
  // hydrates in an effect so server and client agree — so this must not be read
  // as "signed out" until the query below has something to say.
  if (!me) {
    return (
      <div className="card-bg min-h-[var(--page-min-h)]">
        <div className="nf-page">
          <Header />
          {/* Said here rather than on another screen: the tab they tapped is still the tab
              they are on, and both ways in come back to it. Waits for the account lookup,
              or a collector who is already signed in is asked to choose for a frame. */}
          {!authLoading && (
            <GuestTab
              title="Swap a spare for one you're missing"
              door="Keep your cards and trade"
              why="An offer needs a name on it, so the other collector knows who is asking."
              action="Save your cards and trade"
              asking={asking}
              next="/players/trade"
            >
              <OfferExample
                roster={
                  loading ? null : (bundle?.participants ?? []).map((p) => p.participant.name)
                }
                back={backUrl}
              />
            </GuestTab>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="card-bg min-h-[var(--page-min-h)]">
      <TradeOverlays view={view} />
      <DraftStatus view={view} />
      <TradeComposer view={view} me={me} />
      <div className="nf-page">
        <Header onOffer={openBuilder} />
        {/* The same banner five other screens show. This one watches the event
          channel too and said nothing when it went down — a frozen screen
          with no signal is the exact failure the health states exist for. */}
        {(realtimeDegraded || Boolean(error)) && <FeedDegradedBanner className="mt-3" />}

        <div className="nf-cols">
          <TradeInbox view={view} me={me} />
          <TradeShelf view={view} me={me} />
        </div>
      </div>
    </div>
  );
}

function TradeOverlays({ view }: { view: TradeView }) {
  const {
    completions,
    setCompletions,
    wishOpen,
    uncertain,
    wishes,
    lookup,
    backUrl,
    build,
    focus,
    setFocus,
    closeBuilder,
  } = view;
  return (
    <>
      {/* Outside the page column and above everything, the same way the pack
          screen mounts it. Shifting the queue on dismiss is what plays the second
          one when a single trade closed two sets. */}
      {/* A ceremony only, and deliberately NOT the builder. The flag this writes
          is read by two things: the nav, which it fades out, and ShellFeedback,
          which it unmounts — toaster included. That is right for a card arriving
          and wrong for a working screen: the builder raises the cap refusal and
          the "offer sent" confirmation, and under this flag neither of them ever
          reached a phone. The builder claims the screen the other way instead —
          it paints over the nav at z-50 and traps focus — so nothing is lost by
          leaving the flag alone. */}
      <PresentationMode active={Boolean(completions[0])} />
      {completions[0] && (
        <CollectionComplete
          key={completions[0].collection}
          label={completions[0].label}
          size={completions[0].size}
          onDone={() => setCompletions((q) => q.slice(1))}
        />
      )}

      {wishOpen && !uncertain && (
        <Wishlist
          key={wishes.id}
          w={wishes}
          lookup={lookup}
          backUrl={backUrl}
          build={build}
          clearFocus={() => setFocus(null)}
          focus={focus && focus.scope === wishes.state?.scope ? focus.focus : undefined}
          close={closeBuilder}
        />
      )}
    </>
  );
}

function DraftStatus({ view }: { view: TradeView }) {
  const {
    builderOpen,
    draft,
    current,
    closeBuilder,
    uncertain,
    suspended,
    reconcile,
    offline,
    wishes,
  } = view;
  return (
    <>
      {builderOpen && draft !== undefined && !current && (
        <div className="fixed inset-0 z-50 bg-ink p-6" role="alert">
          This trade changed. Check matches again.{" "}
          <button className="nf-btn" onClick={closeBuilder}>
            Back
          </button>
        </div>
      )}
      {uncertain && !suspended && (
        <div role="alert" className="fixed inset-0 z-50 bg-ink p-6">
          Couldn’t confirm whether your offer was sent.
          <button className="nf-btn" onClick={() => reconcile(uncertain)}>
            Check Sent
          </button>
        </div>
      )}
      {builderOpen && suspended && (
        <div role="status" className="fixed inset-0 z-50 bg-ink p-6">
          {offline ? "Connect to check matches" : "Checking this trade…"}
          <button onClick={() => wishes.retry()}>Try again</button>
          <button onClick={closeBuilder}>Back</button>
        </div>
      )}
    </>
  );
}

function reviewItem({ item }: Staged) {
  return item.kind === "roster"
    ? { kind: item.kind, cardCopyId: item.copyId }
    : { kind: item.kind, secretPullId: item.pullId };
}

function TradeComposer({ view, me }: MemberView) {
  const {
    builderOpen,
    draft,
    current,
    suspended,
    uncertain,
    arrivals,
    review,
    wishes,
    counterparties,
    roster,
    nameOf,
    lookup,
    backUrl,
    heldOf,
    gainOf,
    knownAs,
    event,
    offline,
    pending,
    intent,
    propose,
    closeBuilder,
  } = view;
  if (!builderOpen || (draft !== undefined && !current)) return null;
  return (
    <Activity mode={suspended || uncertain ? "hidden" : "visible"}>
      <TradeBuilder
        // It reads `intent` once, as it opens. One that was opened a moment too soon for the
        // card they came to ask for starts again with it.
        key={me.participantId + arrivals + String(current?.scope)}
        review={current ? review : undefined}
        seed={current ?? undefined}
        checkMatch={async (selection, give, want) => {
          const result = await wishes.request({
            action: "review",
            scope: selection.scope,
            key: selection.key,
            give: give.map(reviewItem),
            want: want.map(reviewItem),
          });
          return result?.last ?? null;
        }}
        me={me.participantId}
        counterparties={counterparties}
        partners={readState(roster)}
        onRetryPartners={() => roster.refetch()}
        nameOf={nameOf}
        lookup={lookup}
        backUrl={backUrl}
        heldOf={heldOf}
        gainOf={gainOf}
        knownAs={knownAs}
        outOfSeason={!event}
        offline={offline}
        sending={pending === "compose"}
        intent={current ? null : intent}
        onSend={propose}
        onClose={closeBuilder}
      />
    </Activity>
  );
}

function TradeInbox({ view, me }: MemberView) {
  const {
    offers,
    wishes,
    tab,
    setTab,
    heldOf,
    gainOf,
    nameOf,
    lookup,
    backUrl,
    pending,
    offline,
    accept,
    resolve,
    highlightId,
    roster,
    counterparties,
    spareCount,
    feed,
    openBuilder,
    faceOf,
  } = view;
  const inbox = offers.data?.inbox ?? [];
  const outbox = offers.data?.outbox ?? [];
  const recent = offers.data?.recent ?? [];

  return (
    <div className="min-w-0">
      {wishes.state && <WishLine className="mb-4 min-[60rem]:hidden!" state={wishes.state} />}
      <PageTabs
        label="Trading Post sections"
        tab={tab}
        onTab={setTab}
        tabs={[
          { key: "inbox", label: "Inbox", count: inbox.length },
          { key: "sent", label: "Sent", count: outbox.length },
          { key: "feed", label: "Feed" },
        ]}
      />

      {tab !== "feed" ? (
        <TradeOffersPanel
          show={tab}
          heldOf={heldOf}
          gainOf={gainOf}
          me={me.participantId}
          inbox={inbox}
          outbox={outbox}
          recent={recent}
          read={readState(offers)}
          retry={{ run: () => offers.refetch(), busy: offers.isFetching }}
          nameOf={nameOf}
          lookup={lookup}
          backUrl={backUrl}
          pending={pending}
          offline={offline}
          onAccept={accept}
          onDecline={(id) => resolve(id, "decline")}
          onCancel={(id) => resolve(id, "cancel")}
          highlightId={highlightId}
          reachableCount={roster.data ? counterparties.length : null}
          spareCount={spareCount}
          latest={feed.data?.[0]}
          onStart={openBuilder}
        />
      ) : (
        <TradeFeedPanel
          entries={feed.data ?? []}
          nameOf={nameOf}
          loading={feed.isPending}
          failed={feed.isError}
          faceOf={faceOf}
          backUrl={backUrl}
        />
      )}
    </div>
  );
}

function TradeShelf({ view, me }: MemberView) {
  const { wishes, lookup, event, setIntent, openBuilder } = view;
  return (
    <div className="min-w-0">
      <div className="max-[60rem]:hidden">{wishes.state && <WishLine state={wishes.state} />}</div>
      <TradeTray
        me={me.participantId}
        lookup={lookup}
        outOfSeason={!event}
        onPick={(picked) => {
          setIntent(picked);
          openBuilder();
        }}
      />
    </div>
  );
}

function Header({ onOffer }: { onOffer?: () => void }) {
  return (
    <header className="nf-page-head">
      <h1 className="nf-title">Trading Post</h1>
      {onOffer && (
        <button
          type="button"
          onClick={onOffer}
          aria-label="Make an offer"
          className="nf-btn nf-btn-outline nf-btn-sm shrink-0"
        >
          <Plus aria-hidden className="h-4 w-4" />
          Offer
        </button>
      )}
    </header>
  );
}
