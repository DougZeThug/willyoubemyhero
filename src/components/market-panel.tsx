import {
  cardPullCountsKey,
  collectionTrophiesKey,
  dustBalanceKey,
  invalidateSpares,
  marketListingsKey,
  myCardStatsKey,
  mySecretsKey,
  myStallKey,
} from "@/lib/query-keys";
import { BuyAct, type Purse, type Unheard } from "@/components/buy-act";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Gem, Plus } from "lucide-react";
import { BoughtPullReveal } from "@/components/bought-pull-reveal";
import { MascotPose } from "@/components/brand/brand-art";
import { PresentationMode } from "@/components/presentation-mode";
import { PrintImage } from "@/components/print-image";
import { CardThumb, MarketSheet, QuoteLine, QuotePanel } from "@/components/quote-panel";
import type { RosterCardLookup } from "@/components/trade-offer-card";
import { LastCopyWarning } from "@/components/last-copy-warning";
import { LevelPips } from "@/components/level-pips";
import { FRESH_LOOK, SpareList, type SpareCopy } from "@/components/spare-list";
import { settleDustMutation, useDustSpares } from "@/hooks/use-dust-cache";
import { ListError } from "@/components/list-error";
import { useMarketListings, useMyStall } from "@/hooks/use-market";
import { offlineReason, useIsOnline } from "@/hooks/use-online";
import { useOverdue } from "@/hooks/use-overdue";
import { useSetOf } from "@/hooks/use-secret-collections";
import { blockedItems, counted } from "@/lib/trade-staging";
import { copyTerms, finishName, sameTerms, shelfRefuses, shelfRoom } from "@/lib/spare-titles";
import type { CopyTerms } from "@/lib/spare-titles";
import { spendId, spendLanded } from "@/lib/spend-id";
import type { HeldOf } from "@/hooks/use-held";
import type { KnownAs } from "@/hooks/use-known-as";
import { editionLabel, editionStyle, toEdition } from "@/lib/card-edition";
import { secretTierStyle } from "@/lib/secret-rarity";
import { houseFloor, marketStatusLabel, MARKET_PRICE_MAX, MARKET_PRICE_MIN } from "@/lib/market";
import type { MarketListing, MarketListingItem, MyMarketListing } from "@/lib/market";
import { buyMarketListing, cancelMarketListing, listCardForDust } from "@/lib/market.functions";
import type { ImageUrlSet } from "@/lib/media";
import { cn } from "@/lib/utils";
import { cardAudio, cue } from "@/lib/card-sfx";
import { memberIdentityOrNull } from "@/lib/identity";
import { getMySecrets } from "@/lib/secret-cards.functions";
import type { OwnedSecret } from "@/lib/secret-cards";
import type { RosterSpare, TradeItemView, TradeSpares } from "@/lib/trades";

/**
 * The marketplace: a spare priced by the person selling it.
 *
 * Its own panel rather than a sixth section inside DustShopPanel, for the reason
 * that file's header gives about itself — everything below is cache bookkeeping
 * whose keys are spelled somewhere else, getting one wrong fails silently, and
 * market-panel.test.tsx can only pin them against something that takes its data
 * as arguments.
 *
 * TWO HALVES, one on the screen at a time, and they are deliberately different shapes. The
 * shelf is a tile grid because you are buying a PICTURE — a card's finish and its art are
 * most of what a price is for. Your own stall is rows, matching the lists at the dust desk,
 * because there you already know what you own and the numbers are the point.
 *
 * NO TOTAL CROSSES THE WIRE HERE either. The shelf is a list; its length is its
 * own length. Nothing says how big the secret set is or what anybody else holds
 * beyond what they have chosen to put up for sale.
 */
export type MarketPanelProps = {
  balance: number | undefined;
  /** Whether that number could be counted, and how to ask again. */
  counting?: Omit<Purse, "balance">;
  participantId: string;
  eventId: string | null | undefined;
  nameFor: (eventParticipantId: string) => string;
  nameOf: (participantId: string) => string;
  lookup: RosterCardLookup;
  /** The event's universal back, for a concealed tile. */
  backUrl: ImageUrlSet | string | null;
  /** How many of a card the viewer holds, for the terms of a purchase. */
  heldOf?: HeldOf;
  /** Who and what a card can be searched for by, besides its name. */
  knownAs?: KnownAs;
  /** Which half is on the screen. The other keeps its data and draws nothing. */
  show: "cards" | "stall";
  /** Whether the "List a spare" sheet is open. The page opens it from beside the shelf too. */
  listing?: boolean;
  onListing?: (open: boolean) => void;
  /** Off to listing something. Handed over while the shelf is empty: it is all there is to do. */
  onList?: () => void;
  /** Off to the counter where dust is made, from a price that cannot be met. */
  onEarn?: (from: number) => void;
  /** Off to the Vault, to see whether a purchase nobody answered for is in it. */
  onVault?: () => void;
  /**
   * The commissioner's switch. False renders the STALL ALONE — no shelf, no
   * listing flow — and nothing at all when there is neither a listing up nor a
   * settled sale to report.
   *
   * Not simply "hide the whole panel", which is what this did and what made
   * `cancel_market_listing`'s promise a lie. That RPC is the one in the feature
   * deliberately built without a dust_enabled() gate, precisely so switching the
   * economy off mid-party cannot strand somebody's cards on a shelf they can no
   * longer reach — and the screen has to offer the way back for that to mean
   * anything.
   */
  dustOn: boolean;
};

/**
 * A listing in the shape a held count is asked for in.
 *
 * A market listing deliberately carries no copy or pull id: the listing id is the only
 * handle that crosses the wire, precisely so browsing does not hand every member a stable
 * reference to everybody else's rows. So the listing id stands in where one is needed.
 */
function asTradeItem({ id, item }: MarketListing): TradeItemView {
  return item.kind === "roster"
    ? {
        kind: "roster",
        copyId: id,
        eventParticipantId: item.eventParticipantId,
        edition: item.edition,
      }
    : {
        kind: "secret",
        pullId: id,
        name: item.name,
        artUrl: item.artUrl,
        tier: item.tier,
        // A shelf browse can hold every unowned secret in the league at once, and a set on
        // those rows would sort the catalogue into piles for the price of scrolling, so
        // none is sent. The count then has to be looked up without one.
        collection: null,
        lastCopy: false,
        viewerOwns: !item.concealed,
      };
}

/**
 * "Gold" / "Mythic": the one word beside a card that is not its name.
 *
 * "unsettled" is the shop's word for a finish Postgres did not decide: a client-asserted
 * platinum mills for the flat floor, so a buyer reading "Platinum" alone was paying for the
 * word. editionLabel is null for standard, which every adopted copy now is, so the two
 * halves are joined rather than templated.
 */
function itemMeta(item: MarketListingItem | TradeItemView): {
  label: string | null;
  accent: string;
} {
  if (item.kind === "roster") {
    const unsettled = "assertedBy" in item && item.assertedBy === "client";
    return {
      label:
        [editionLabel(item.edition), unsettled && "unsettled"].filter(Boolean).join(" · ") || null,
      accent: editionStyle(item.edition).accent,
    };
  }
  const style = secretTierStyle(item.tier);
  return { label: style.label, accent: style.accent };
}

/** One of the viewer's own cards that could go on the shelf, and what the house pays for it. */
type Sellable = SpareCopy & { floor: number };

/** Somebody's own spares as the picker lists them, by name. */
function sellableOf(
  data: TradeSpares | undefined,
  nameFor: (eventParticipantId: string) => string,
): Sellable[] {
  if (!data) return [];
  const ofPlayer = ({ eventParticipantId }: RosterSpare) =>
    data.roster.filter((c) => c.eventParticipantId === eventParticipantId);
  const copies: Sellable[] = [
    ...data.roster.map((r) => ({
      key: r.copyId,
      note: r.assertedBy === "server" ? undefined : <span>unsettled</span>,
      taken: shelfRefuses(r, ofPlayer(r)),
      room: shelfRoom(ofPlayer(r)),
      committed: r.committed,
      item: {
        kind: "roster" as const,
        copyId: r.copyId,
        eventParticipantId: r.eventParticipantId,
        edition: toEdition(r.edition),
      },
      floor: houseFloor({
        kind: "roster",
        eventParticipantId: r.eventParticipantId,
        edition: toEdition(r.edition),
        assertedBy: r.assertedBy,
      }),
    })),
    ...data.secrets.map((s) => ({
      key: s.pullId,
      taken: shelfRefuses(s),
      committed: s.committed,
      item: {
        kind: "secret" as const,
        pullId: s.pullId,
        // Two cards can share a name, and their copies must not end up under one line.
        cardId: s.cardId,
        name: s.name,
        artUrl: s.artUrl,
        tier: s.tier,
        // Your own spares, on their way to the picker. The set is safe here for
        // the reason it is not safe on a stall row above: these are cards you
        // already hold, so naming their shelf tells you nothing new.
        collection: s.collection,
        lastCopy: s.lastCopy,
      },
      floor: houseFloor({ kind: "secret", name: s.name, artUrl: s.artUrl, tier: s.tier, concealed: false }), // prettier-ignore
    })),
  ];
  const name = ({ item }: Sellable) =>
    item.kind === "roster" ? nameFor(item.eventParticipantId) : item.name;
  // By name, and of one card the plainest copy first: it is the one most people let go of.
  return copies.sort((a, b) => name(a).localeCompare(name(b)) || a.floor - b.floor);
}

/**
 * Why the copy being priced cannot go up as things are now, or null where it can.
 *
 * Going on is what the server would refuse as well, except where the read failed: it lets the only
 * copy of a secret go without a word, so with nothing to read here there is nobody to say so.
 */
function whyNot(
  picked: Sellable,
  terms: CopyTerms<Sellable> | null,
  read: { data: TradeSpares | undefined; isError: boolean },
): string | null {
  if (read.isError) return "Could not check your copies just now, so nothing is listed.";
  if (terms && !terms.copy.taken) return null;
  if (terms?.copy.committed === "market") return "This copy is already up for sale.";
  const { item } = picked;
  // Held once it is not among the spares, and is still theirs.
  const only = blockedItems(read.data).some(
    (b) => b.item.kind === "roster" && item.kind === "roster" && b.item.copyId === item.copyId,
  );
  return terms || only
    ? "A player card always leaves one with you, so this copy can’t go up now."
    : "This copy is no longer in your vault.";
}

/** Said under the button that lets somebody's only copy into the list. */
const LAST_COPIES = "A secret can go even when it's your only one, and then it leaves your vault. A player card always leaves a copy with you."; // prettier-ignore

const byNameOnly: KnownAs = () => [];

// eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it
export function MarketPanel({
  balance,
  counting,
  participantId,
  eventId,
  nameFor,
  nameOf,
  lookup,
  backUrl,
  heldOf,
  knownAs = byNameOnly,
  dustOn,
  show,
  listing = false,
  onListing,
  onList,
  onEarn,
  onVault,
}: MarketPanelProps) {
  const qc = useQueryClient();
  // The shelf is unreachable while the switch is off — every buy would answer
  // `disabled` — so it is not asked for. The stall is, because taking a listing
  // down still works.
  const market = useMarketListings(dustOn ? participantId : null);
  const stall = useMyStall(participantId);

  const buyFn = useServerFn(buyMarketListing);
  const listFn = useServerFn(listCardForDust);
  const cancelFn = useServerFn(cancelMarketListing);

  const spares = useDustSpares(participantId, dustOn);

  // Buying, listing and taking a card down all reach a server. Offline they can
  // only fail, and dust moving is the one thing on these screens nobody would
  // want to have to guess about — so they go quiet with the reason on them.
  const offline = !useIsOnline();

  const actor = memberIdentityOrNull(participantId);
  const mySecretsFn = useServerFn(getMySecrets);
  /** The listing whose terms are being read. */
  const [reading, setReading] = useState<MarketListing | null>(null);
  /** Where the page was when it was opened: under a sheet, an iPhone says 0. */
  const readFrom = useRef(0);
  /** The last purchase no answer came back for, and what the shelf says became of it. */
  const [unheard, setUnheard] = useState<{ id: string; what: Unheard } | null>(null);
  /** A secret bought unseen, held until it has been turned over. */
  const [bought, setBought] = useState<OwnedSecret | null>(null);
  /** From that purchase until its card has been looked at. The screen is taken all along. */
  const [turning, setTurning] = useState(false);
  const [pulling, setPulling] = useState<string | null>(null);
  /** The copy being priced, as it was picked. What it is NOW comes out of `terms`. */
  const [staged, setStaged] = useState<Sellable | null>(null);
  /** Whether they know that it is their last copy: picked as that, or told so since. */
  const [warned, setWarned] = useState(false);
  const [price, setPrice] = useState("");
  const [look, setLook] = useState(FRESH_LOOK);
  /** "List a spare" on the stall, which every way into that sheet leads to. */
  const lister = useRef<HTMLButtonElement>(null);
  /**
   * One id per purchase, reused until it lands: see spend-id.ts. The listing's own status
   * cannot key it — a retry finds it already sold, to this very caller. Per listing, so two
   * buys in a row are two purchases.
   */
  const buySpend = (listingId: string) => `buy:${participantId}:${listingId}`;

  /**
   * Everything a sale moves, on the buyer's phone.
   */
  function refreshAfterBuy(balance: number, completedCollection: unknown) {
    // Written straight in rather than refetched: the response already carries the
    // new balance, and a refetch would race the invalidations.
    settleDustMutation(qc, { participantId, eventId }, balance, {
      secrets: true,
      stats: true,
    });
    void qc.invalidateQueries({ queryKey: marketListingsKey(participantId) });
    void qc.invalidateQueries({ queryKey: myStallKey(participantId) });
    // A buyer who held none of that card now holds one, so the public "Held by
    // N" has genuinely risen — the same reason a completed trade invalidates it.
    void qc.invalidateQueries({ queryKey: cardPullCountsKey(eventId) });
    if (completedCollection) void qc.invalidateQueries({ queryKey: collectionTrophiesKey() });
  }

  /**
   * Find out what became of a purchase no answer came back for.
   *
   * It may have gone through, so it is neither called a failure nor sent again by itself. The
   * shelf is asked afresh, and so is everything a sale would have moved, for whoever goes to
   * look in the Vault.
   */
  async function lookUp(id: string) {
    setUnheard({ id, what: "looking" });
    void qc.invalidateQueries({ queryKey: dustBalanceKey(participantId) });
    void qc.invalidateQueries({ queryKey: mySecretsKey(actor) });
    void qc.invalidateQueries({ queryKey: myCardStatsKey(eventId, participantId) });
    const { data, isError } = await market.refetch();
    const there = data?.listings.some((listing) => listing.id === id);
    const what = isError || !data ? "unknown" : there ? "unsold" : "gone";
    setUnheard((now) => (now?.id === id ? { id, what } : now));
  }

  const buy = useMutation({
    mutationFn: (listing: MarketListing) =>
      buyFn({ data: { listingId: listing.id, requestId: spendId(buySpend(listing.id)) } }),
    onMutate: () => setUnheard(null),
    onSuccess: (res, listing) => {
      if (!res.ok) {
        toast(BUY_REFUSALS[res.reason] ?? "Could not buy that just now");
        // A refused buy still changed the world when the reason was `resolved` or
        // `voided` — the shelf is stale either way, so it is worth a refresh.
        void qc.invalidateQueries({ queryKey: marketListingsKey(participantId) });
        // And the balance the button was let through on was behind.
        if (res.reason === "insufficient")
          void qc.invalidateQueries({ queryKey: dustBalanceKey(participantId) });
        // Nothing left to read the terms of.
        if (res.reason === "resolved" || res.reason === "voided") setReading(null);
        return;
      }
      refreshAfterBuy(res.balance, res.completedCollection);
      spendLanded(buySpend(listing.id));
      setReading(null);
      cue("stamp");
      if (listing.item.kind === "secret" && listing.item.concealed) {
        // Before the answers to the refresh come in: a set this card closes would otherwise
        // be celebrated while the card itself is still face down.
        setTurning(true);
        void turnOver(res.price);
        return;
      }
      toast(
        listing.item.kind === "roster"
          ? `${nameFor(listing.item.eventParticipantId)} is yours — ${res.price} dust`
          : `${listing.item.name} is yours — ${res.price} dust`,
      );
    },
    onError: (_error, listing) => {
      toast("No answer came back for that purchase");
      void lookUp(listing.id);
    },
  });
  const overdue = useOverdue(buy.isPending);

  /**
   * Show the card that was bought face down.
   *
   * The purchase does not say which card it was, so the vault is read once and the card
   * that was not in it before is the one. Anything less certain than exactly one new card
   * is left to the vault to tell.
   */
  async function turnOver(paid: number) {
    const before = qc.getQueryData<{ cards: OwnedSecret[] }>(mySecretsKey(actor));
    try {
      if (!before) throw new Error("nothing to compare the vault with");
      const fresh = await mySecretsFn();
      qc.setQueryData(mySecretsKey(actor), fresh);
      const known = new Set(before.cards.map((card) => card.id));
      const [card, ...others] = fresh.cards.filter((c) => !known.has(c.id));
      if (!card || others.length > 0) throw new Error("not exactly one new card");
      setBought(card);
    } catch {
      setTurning(false);
      toast(`Bought for ${paid} dust — it is in your vault`);
    }
  }

  const putUp = useMutation({
    mutationFn: async ({ read, price }: { read: CopyTerms<Sellable>; price: number }) => {
      // The server takes somebody's only secret without a word: that it IS the only one is said
      // here or nowhere. So what was read is held against a fresh answer, which a poke that got
      // lost would have brought.
      const { data, isError } = await spares.refetch();
      const { item } = read.copy;
      const now = copyTerms(sellableOf(data, nameFor), read.copy);
      if (isError || !now || now.copy.taken || (now.last && !read.last))
        return { ok: false as const, reason: "told" as const };
      if (!sameTerms(now, read)) return { ok: false as const, reason: "changed" as const };
      return listFn({
        data:
          item.kind === "roster"
            ? { kind: "roster" as const, copyId: item.copyId, price }
            : { kind: "secret" as const, pullId: item.pullId, price },
      });
    },
    onSuccess: (res, { read }) => {
      // They can go back and pick another card while this one is on its way.
      const another = staged && staged.key !== read.copy.key;
      if (!res.ok) {
        // The price step has the new answer by now and says itself what is in the way.
        if (res.reason === "told" && staged && !another) return;
        toast(LIST_REFUSALS[res.reason] ?? "Could not list that one");
        // Told here and not in the list it was picked from, so that one is behind.
        void invalidateSpares(qc, participantId);
        return;
      }
      void qc.invalidateQueries({ queryKey: myStallKey(participantId) });
      // Both lists: each copy on them says whether it is up for sale.
      void invalidateSpares(qc, participantId);
      if (!another) closeListing();
      cue("stamp");
      toast(`Up for ${res.price} dust`);
    },
    onError: () => toast("Could not list that one"),
  });

  const pull = useMutation({
    mutationFn: (listingId: string) => cancelFn({ data: { listingId } }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: myStallKey(participantId) });
      void invalidateSpares(qc, participantId);
      if (!res.ok) {
        toast(res.reason === "resolved" ? "Somebody already bought that one" : "Could not pull it");
        return;
      }
      toast("Taken off the market");
    },
    onError: () => toast("Could not pull it"),
    onSettled: () => setPulling(null),
  });

  const listings = market.data?.listings ?? [];
  const active = stall.data?.active ?? [];
  const recent = stall.data?.recent ?? [];

  /** Your spares, in the order the picker reads them. */
  const sellable = useMemo(() => sellableOf(spares.data, nameFor), [spares.data, nameFor]);
  /** What is on the price step, out of the same read as the list: null once the copy has left it. */
  const terms = staged && copyTerms(sellable, staged);
  const last = terms?.last ?? false;
  // A copy that is no longer the last one was read about as one that is not, so if it is the last
  // again later that is news again.
  useEffect(() => {
    if (!last) setWarned(false);
  }, [last]);

  const asking = Number(price);
  const priceOk =
    Number.isInteger(asking) && asking >= MARKET_PRICE_MIN && asking <= MARKET_PRICE_MAX;

  function stage(entry: Sellable) {
    setStaged(entry);
    setWarned(entry.item.kind === "secret" && entry.item.lastCopy);
    // Pre-filled with what the house would pay, so nobody shelves a platinum for
    // three by accident — the one mistake a free-text price field invites.
    setPrice(String(entry.floor));
  }

  function closeListing() {
    onListing?.(false);
    setStaged(null);
    setPrice("");
    setLook(FRESH_LOOK);
  }

  /** What a card on the market looks like to this viewer. */
  function faceOf(item: MarketListingItem | TradeItemView) {
    if (item.kind === "roster") {
      const card = lookup(item.eventParticipantId);
      return { name: nameFor(item.eventParticipantId), url: card.frontUrl };
    }
    const hidden = "concealed" in item && item.concealed;
    return { name: item.name, url: hidden ? backUrl : item.artUrl };
  }

  // With the economy off and nothing on the shelf AND nothing settled there is
  // nothing to say, and the route's "not switched on yet" line says it already.
  // Below every hook, because an early return above one would change the hook
  // order between renders.
  //
  // `recent` counts as much as `active` does. The settled half is the only place
  // a sale is ever visible — it writes no row into `trades` and reaches no public
  // feed — so a seller who was not on this tab when their card sold learned about
  // it as "huh, I have more dust", which is the exact failure the Lately strip
  // was built to prevent.
  //
  // `!stall.isLoading` matters: this path exists so a seller can always take a
  // listing down after dust is switched off, and returning null while the stall
  // was still in flight rendered a blank frame that then popped in — which,
  // right there, reads as "my cards are gone".
  //
  // `!stall.isError` for the same reason from the other side: a failed first read
  // leaves active and recent both empty, and "empty" there means "unknown". With
  // dust off that would hide the retry, and the seller could not reach a listing
  // they may still need to take down.
  if (!dustOn && active.length === 0 && recent.length === 0 && !stall.isLoading && !stall.isError)
    return null;

  const busy = buy.isPending;
  const heldNow = reading ? (heldOf?.(asTradeItem(reading)) ?? null) : null;

  return (
    <>
      {show === "cards" && dustOn && (
        <section aria-label="Cards for sale">
          {market.isLoading ? (
            <p className="text-meta text-muted-foreground">Reading the shelf…</p>
          ) : market.isError ? (
            <ListError what="the market" onRetry={() => void market.refetch()} />
          ) : listings.length === 0 ? (
            <div className="nf-blank">
              <MascotPose pose="shrug" />
              <h2 className="nf-heading text-section">Nothing for sale right now</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Put a spare on the shelf and name your price.
              </p>
              {onList && (
                <button
                  type="button"
                  onClick={onList}
                  className="nf-btn nf-btn-outline nf-btn-sm mt-4"
                >
                  List a spare
                </button>
              )}
              {/* Somebody who came to get a card and not to sell one. Dust buys there too. */}
              {onEarn && (
                <button
                  type="button"
                  onClick={() => onEarn(window.scrollY)}
                  className="nf-btn nf-btn-ghost mt-1"
                >
                  Visit the Dust desk
                </button>
              )}
            </div>
          ) : (
            <ul className="nf-counter">
              {listings.map((listing) => {
                const face = faceOf(listing.item);
                const need = balance == null ? 0 : listing.price - balance;
                return (
                  <li key={listing.id}>
                    <button
                      type="button"
                      className="nf-slot-item"
                      onClick={() => {
                        readFrom.current = window.scrollY;
                        setReading(listing);
                      }}
                    >
                      <span className="nf-slot">
                        <span className="nf-slot-card">
                          <PrintImage url={face.url} name={face.name} />
                        </span>
                        <span className="nf-tag">
                          <Gem aria-hidden />
                          {listing.price.toLocaleString()} dust
                        </span>
                      </span>
                      <span className="block font-bold leading-tight">{face.name}</span>
                      <ItemMeta item={listing.item} />
                      <span className="block text-meta text-muted-foreground">
                        From {nameOf(listing.sellerId)}
                      </span>
                      {/* Said on the shelf rather than discovered in the sheet: being told
                          how far off a price is is more use than being told no. */}
                      {need > 0 && (
                        <span className="block text-meta text-muted-foreground">
                          {need.toLocaleString()} more to go
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {show === "stall" && (
        <section aria-label="Your stall">
          {dustOn ? (
            <>
              <button
                ref={lister}
                type="button"
                className="nf-btn w-full"
                disabled={spares.isLoading}
                onClick={() => onListing?.(true)}
              >
                <Plus aria-hidden className="h-5 w-5" />
                List a spare
              </button>
              <p className="mt-3 text-meta text-muted-foreground">
                Player cards: you always keep one. A sale is between you and the buyer.
              </p>
            </>
          ) : (
            <p className="text-meta text-muted-foreground">
              {active.length > 0
                ? "The market is shut while dust is off, so nothing here can sell — but these are still yours to take back."
                : stall.isError
                  ? // The read failed, so emptiness is unknown: do not claim it.
                    "The market is shut while dust is off."
                  : // Nothing up, so there is nothing to take back — and with dust off
                    // the panel is only on screen at all because something settled.
                    "The market is shut while dust is off. Nothing of yours is on it."}
            </p>
          )}

          {stall.isLoading ? (
            <p className="mt-4 text-meta text-muted-foreground">Counting your stall…</p>
          ) : stall.isError ? (
            <ListError what="your stall" onRetry={() => void stall.refetch()} />
          ) : active.length === 0 ? (
            dustOn && (
              <div className="nf-blank">
                <MascotPose pose="cards" />
                <h2 className="nf-heading text-section">Nothing on your stall</h2>
              </div>
            )
          ) : (
            <ul className="mt-2">
              {active.map((listing) => (
                <li key={listing.id} className="nf-line nf-stall">
                  <StallLine listing={listing} face={faceOf(listing.item)} nameOf={nameOf} />
                  <button
                    type="button"
                    className="nf-stall-end nf-btn nf-btn-ghost nf-btn-sm shrink-0 text-mint"
                    disabled={(pulling === listing.id && pull.isPending) || offline}
                    {...offlineReason(offline)}
                    onClick={() => {
                      setPulling(listing.id);
                      pull.mutate(listing.id);
                    }}
                  >
                    {pulling === listing.id && pull.isPending ? "…" : "Withdraw"}
                  </button>
                </li>
              ))}
            </ul>
          )}

          {recent.length > 0 && (
            <>
              {/* The ONLY place a sale is ever visible. A completed sale writes no
                  row into the trade feed, so without this list somebody learns
                  about it as "huh, I have more dust". */}
              <h2 className="nf-mark nf-rule mt-8 text-paper">Lately</h2>
              <ul>
                {recent.map((listing) => (
                  <li key={listing.id} className="nf-line nf-stall">
                    <StallLine listing={listing} face={faceOf(listing.item)} nameOf={nameOf} />
                    <span
                      className={
                        listing.status === "sold"
                          ? "nf-stall-end nf-mark shrink-0 text-mint"
                          : "nf-stall-end nf-mark shrink-0"
                      }
                    >
                      {marketStatusLabel(listing.status)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {/* Not while the purchase is in the air: closing it then would hide whether it
          went through. Unless it hangs, see use-overdue.ts. */}
      <MarketSheet
        open={reading !== null}
        onClose={() => (!busy || overdue) && setReading(null)}
        title="Review purchase"
        description={reading ? `From ${nameOf(reading.sellerId)}` : ""}
      >
        {reading && (
          <QuotePanel
            card={{ ...faceOf(reading.item), detail: <ItemMeta item={reading.item} /> }}
            balance={counting?.failed ? undefined : balance}
            change={-reading.price}
            held={heldNow === null ? null : { now: heldNow, after: heldNow + 1 }}
            note={
              reading.item.kind === "secret" && reading.item.concealed
                ? "Not in your vault yet. It stays face down until it is yours."
                : undefined
            }
          >
            <BuyAct
              price={reading.price}
              purse={{ ...counting, balance }}
              offline={offline}
              busy={busy}
              elsewhere={buy.variables?.id !== reading.id}
              overdue={overdue}
              unheard={unheard?.id === reading.id ? unheard.what : null}
              onBuy={() => {
                // In the tap: a card bought face down may turn over with a film, and an
                // iPhone only lets sound begin from a tap.
                cardAudio();
                buy.mutate(reading);
              }}
              onLook={() => void lookUp(reading.id)}
              onVault={onVault}
              onEarn={
                onEarn &&
                (() => {
                  setReading(null);
                  onEarn(readFrom.current);
                })
              }
              onClose={() => setReading(null)}
            />
          </QuotePanel>
        )}
      </MarketSheet>

      {dustOn && (
        <MarketSheet
          open={listing}
          onClose={closeListing}
          // From beside the shelf or under an empty one it opens over the stall, and the button
          // that was pressed is gone or is another one by then.
          returnTo={lister}
          title={staged ? "Set a price" : "List a spare"}
          description={
            staged
              ? "It waits in your stall until it sells or you withdraw it."
              : "Pick a card, then which copy goes, then your price."
          }
        >
          {staged ? (
            <ListingForm
              staged={terms?.copy ?? staged}
              terms={terms}
              face={faceOf(staged.item)}
              stop={whyNot(staged, terms, spares)}
              onRetry={spares.isError ? () => void spares.refetch() : undefined}
              news={last && !warned}
              onRead={() => setWarned(true)}
              price={price}
              onPrice={setPrice}
              ok={priceOk}
              busy={putUp.isPending || (spares.isError && spares.isFetching)}
              offline={offline}
              onBack={() => setStaged(null)}
              onList={() => terms && putUp.mutate({ read: terms, price: asking })}
            />
          ) : spares.isError ? (
            <ListError what="your spares" onRetry={() => void spares.refetch()} />
          ) : !counted(spares) ? (
            <p className="text-meta text-muted-foreground">Counting your cards…</p>
          ) : sellable.length === 0 ? (
            <p className="text-meta text-muted-foreground">
              Nothing spare to sell yet. Player cards need a second copy; any secret will do.
            </p>
          ) : (
            <SpareList
              copies={sellable}
              faceOf={faceOf}
              knownAs={knownAs}
              look={look}
              onLook={setLook}
              onPick={stage}
              once={LAST_COPIES}
            />
          )}
        </MarketSheet>
      )}

      {/* While the reveal owns the screen the nav behind it goes inert. */}
      <PresentationMode active={turning} />
      {bought && (
        <BoughtPullReveal
          card={bought}
          duplicate={false}
          universalBack={backUrl}
          onDone={() => {
            setBought(null);
            setTurning(false);
          }}
        />
      )}
    </>
  );
}

/** The last step before a card goes on the shelf: its price. */
function ListingForm({
  staged,
  terms,
  face,
  stop,
  onRetry,
  news,
  onRead,
  price,
  onPrice,
  ok,
  busy,
  offline,
  onBack,
  onList,
}: {
  staged: Sellable;
  /** What goes and what stays, or null when the copy is not there to go. */
  terms: CopyTerms<Sellable> | null;
  face: { name: string; url: ImageUrlSet | string | null };
  /** Why it cannot go up as things are now. */
  stop: string | null;
  /** To ask again, where the reason is that nobody could say. */
  onRetry?: () => void;
  /** It has become their last copy while the price was being named, and they have not said so. */
  news: boolean;
  onRead: () => void;
  price: string;
  onPrice: (price: string) => void;
  ok: boolean;
  busy: boolean;
  offline: boolean;
  onBack: () => void;
  onList: () => void;
}) {
  const id = useId();
  const { item } = staged;
  const set = useSetOf()(item);
  // Nothing is said about what stays while nobody knows, or while nothing can go.
  const open = stop ? null : terms;
  const input = useRef<HTMLInputElement>(null);
  const go = useRef<HTMLButtonElement>(null);
  return (
    <div>
      {/* At twice the text size the words go under the picture instead of breaking beside it. */}
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <CardThumb {...face} className="w-16 rounded-[5px]" />
        <div className="min-w-0 flex-[1_1_8rem] [overflow-wrap:anywhere]">
          <p id={`${id}-name`} className="text-lg font-bold leading-tight">
            {face.name}
          </p>
          {/* The copy that goes, in words: two cards of one name and one finish differ only in
              their set, and the picture is all that told them apart here. Yours to read and
              nobody else's: a shelf that everybody sees is sent no set at all. */}
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-muted-foreground">
            <span id={`${id}-print`} className="font-semibold text-paper">
              {set && `${set} · `}
              <span style={{ color: itemMeta(item).accent }}>{finishName(item)}</span>
            </span>
            {item.kind === "secret" && <LevelPips tier={item.tier} />}
            {open?.last && <span>Last copy</span>}
          </p>
        </div>
      </div>
      <dl>
        {open && <QuoteLine label="Copies held">{`${open.held} → ${open.held - 1}`}</QuoteLine>}
        {open?.keeps && (
          <QuoteLine id={`${id}-stays`} label="You keep">
            {open.keeps}
          </QuoteLine>
        )}
        {/* A hint, never a rule. Undercutting the mill is a legitimate thing to do for a
            card you would rather see in somebody's collection than burn. */}
        <QuoteLine label="The house would pay">{`${staged.floor} dust`}</QuoteLine>
      </dl>
      <PriceField field={input} price={price} onPrice={onPrice} ok={ok} />
      {/* A player card always leaves a copy behind; a secret does not have to. */}
      {(stop || open?.last) && (
        <LastCopyWarning
          id={`${id}-stays`}
          name={face.name}
          then="When it sells, it leaves your vault."
          stop={stop}
          news={news}
          onRead={() => {
            onRead();
            // The button that was pressed goes with what it answered. On to the one it was in the
            // way of, or to the price that still is.
            setTimeout(() => (go.current?.disabled ? input : go).current?.focus());
          }}
        />
      )}
      <div className="nf-deal px-0 pb-0">
        <button type="button" className="nf-btn nf-btn-ghost" onClick={onBack}>
          Back
        </button>
        {stop ? (
          <button type="button" className="nf-btn" disabled={busy} onClick={onRetry ?? onBack}>
            {onRetry ? (busy ? "…" : "Try again") : "Pick another copy"}
          </button>
        ) : (
          <button
            ref={go}
            type="button"
            className="nf-btn"
            disabled={!ok || busy || offline || news}
            // Which copy goes and what stays, for whoever hears the button before the card. Not
            // over the word on why it is off: of the two, only one is read.
            aria-describedby={offline ? undefined : `${id}-name ${id}-print ${id}-stays`}
            {...offlineReason(offline)}
            onClick={onList}
          >
            {listLabel({ busy, news, ok, price })}
          </button>
        )}
      </div>
    </div>
  );
}

/** The price, and what one can be as soon as something else stands there. */
function PriceField({
  field,
  price,
  onPrice,
  ok,
}: {
  field: RefObject<HTMLInputElement | null>;
  price: string;
  onPrice: (price: string) => void;
  ok: boolean;
}) {
  const id = useId();
  // "1e" is no number to the browser, which then hands over nothing at all, as if it were empty.
  const [garbled, setGarbled] = useState(false);
  const wrong = garbled || (price !== "" && !ok);
  return (
    <>
      <label htmlFor="market-price" className="mt-4 block text-sm font-semibold">
        Your price in dust
      </label>
      <Input
        ref={field}
        id="market-price"
        type="number"
        inputMode="numeric"
        min={MARKET_PRICE_MIN}
        max={MARKET_PRICE_MAX}
        value={price}
        onChange={(e) => {
          setGarbled(e.target.validity.badInput);
          onPrice(e.target.value);
        }}
        aria-invalid={wrong || undefined}
        aria-describedby={wrong ? id : undefined}
        className={cn("mt-2 h-12 font-mono text-base", wrong && "border-destructive")}
      />
      {wrong && (
        <p id={id} role="alert" className="mt-2 text-meta font-semibold text-destructive">
          Enter a whole number from {MARKET_PRICE_MIN.toLocaleString()} to{" "}
          {MARKET_PRICE_MAX.toLocaleString()} dust.
        </p>
      )}
    </>
  );
}

/** What the button that lists it says: what it does, or what is still in its way. */
function listLabel(at: { busy: boolean; news: boolean; ok: boolean; price: string }): string {
  if (at.busy) return "…";
  if (at.news) return "See the warning";
  return at.ok ? `List for ${Number(at.price)} dust` : "Name a price";
}

/** A secret's level or a player card's finish, under its name. */
function ItemMeta({ item }: { item: MarketListingItem | TradeItemView }) {
  const meta = itemMeta(item);
  const last = "lastCopy" in item && item.lastCopy;
  const hidden = "concealed" in item && item.concealed;
  if (!meta.label && !last) return null;
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-meta text-muted-foreground">
      {/* Only a secret has a level; a finish has no pips. */}
      {item.kind === "secret" && <LevelPips tier={item.tier} />}
      {meta.label && <span style={{ color: meta.accent }}>{meta.label}</span>}
      {last && <span>Last copy</span>}
      {hidden && <span>Not yours yet</span>}
    </span>
  );
}

/** One line of your own stall: what it is, what it costs, and who took it. */
function StallLine({
  listing,
  face,
  nameOf,
}: {
  listing: MyMarketListing;
  face: { name: string; url: ImageUrlSet | string | null };
  nameOf: (participantId: string) => string;
}) {
  return (
    <>
      <CardThumb {...face} />
      <span className="nf-stall-says">
        <span className="block font-bold">{face.name}</span>
        <ItemMeta item={listing.item} />
        <span className="block text-meta text-muted-foreground">
          {listing.price} dust
          {listing.status === "sold" && listing.buyerId && ` · to ${nameOf(listing.buyerId)}`}
        </span>
      </span>
    </>
  );
}

/**
 * What each refusal says on a button.
 *
 * Every one of these is something a person can act on, which is why the RPCs
 * return them rather than raising — see the header of dust-rows.ts.
 */
const BUY_REFUSALS: Record<string, string> = {
  resolved: "Somebody got there first",
  voided: "That card had already moved",
  insufficient: "Not enough dust for that one",
  own_listing: "That one's yours",
  disabled: "Dust is switched off",
};

const LIST_REFUSALS: Record<string, string> = {
  last_copy: "You would have none left",
  // Nothing returns this since 20260930120000; kept for an older server.
  too_fresh: "That one cannot go up yet",
  staked: "Take it off the market first",
  already_listed: "That one is already up",
  too_many: "Your stall is full. Withdraw something first",
  bad_price: "That price is out of range",
  not_yours: "That one is not yours",
  // These two are said by this app and not by the server: see putUp.
  told: "Not listed. Your copies just changed",
  changed: "Your copies just changed. Check what you keep, then list it",
  disabled: "Dust is switched off",
};
