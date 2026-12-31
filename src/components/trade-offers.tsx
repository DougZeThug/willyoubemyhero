import { useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { MascotPose } from "@/components/brand/brand-art";
import { ListError } from "@/components/list-error";
import { LastCopyWarning, TradeTable, WhoSees } from "@/components/trade-table";
import { SheetBody } from "@/components/sheet-body";
import type { HeldOf } from "@/hooks/use-held";
import type { GainOf } from "@/lib/trade-gain";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import {
  OfferUnread,
  TradeOfferCard,
  type Retry,
  type RosterCardLookup,
} from "@/components/trade-offer-card";
import { SectionTitle } from "@/components/section-title";
import { LatestSwap } from "@/components/trade-feed";
import {
  OFFER_CHANGED,
  offerKeys,
  offerPerspective,
  sameDeal,
  tradeSwapPrompt,
  type TradeFeedEntry,
  type TradeOfferView,
} from "@/lib/trades";
import type { ImageUrlSet } from "@/lib/media";
import { plural } from "@/lib/format";
import { prefersReducedMotionNow } from "@/lib/motion";
import { OfferButton } from "@/components/offer-button";

type TradeOffersPanelProps = {
  /** Which half: what is waiting on you, or what you are waiting on. */
  show: "inbox" | "sent";
  /** The viewer's participant id, which decides which side of each offer reads as "you". */
  me: string;
  inbox: TradeOfferView[];
  outbox: TradeOfferView[];
  recent: TradeOfferView[];
  /**
   * What the read of all three came back with. An empty list says "nobody wants your cards"
   * only once somebody has looked: `loading` is no answer yet and `failed` is none at all, and
   * a list that is already here stays while a newer one can't be had.
   */
  read: "loading" | "failed" | "ready";
  retry: Retry;
  nameOf: (participantId: string) => string;
  lookup: RosterCardLookup;
  backUrl: ImageUrlSet | null;
  /** How many of a card the viewer holds, for the before and after. */
  heldOf: HeldOf;
  gainOf: GainOf;
  /** The offer mid-request, so only its own buttons go quiet. */
  pending: string | null;
  offline: boolean;
  /** Called only once the confirm sheet has been confirmed, with the deal it was showing. */
  onAccept: (offerId: string, reviewed: string[]) => void;
  onDecline: (offerId: string) => void;
  onCancel: (offerId: string) => void;
  /** The offer just sent, rung for a few seconds so it can be found. */
  highlightId: string | null;
  /**
   * How many people an offer can be sent to, for the empty inbox. Not how many are here: nobody
   * knows that. Null until the list of them has been read.
   */
  reachableCount: number | null;
  /** How many copies the viewer could let go of and still have the card. Null until it is known. */
  spareCount: number | null;
  /** The newest line of the Feed, for the empty inbox. Left out until there is one. */
  latest?: TradeFeedEntry;
  onStart: () => void;
};

/**
 * The offer Accept has been pressed on, waiting for a yes.
 *
 * Accept moves two people's cards and had no confirmation at all (§10 problem
 * 5). Decline and Take it back stay one-tap: neither moves a card, and both
 * already carry an Undo.
 *
 * It keeps which one and what was in it, rather than the offer itself. The sheet draws the offer
 * as the inbox has it now, so one that was taken back, changed or lost a card while the question
 * stood takes the question with it.
 */
function useQuestion(inbox: readonly TradeOfferView[]) {
  const [on, setOn] = useState<{ id: string; reviewed: string[] } | null>(null);
  const live = on ? inbox.find((o) => o.id === on.id) : undefined;
  const changed = !!on && !!live?.complete && !sameDeal(offerKeys(live), on.reviewed);
  const outdated = !!on && (!live || changed);
  useEffect(() => {
    if (!outdated) return;
    setOn(null);
    toast(changed ? OFFER_CHANGED : "That trade is not on the table any more.");
  }, [outdated, changed]);
  return {
    asked: outdated ? null : (live ?? null),
    reviewed: on?.reviewed ?? [],
    ask: (offer: TradeOfferView) => setOn({ id: offer.id, reviewed: offerKeys(offer) }),
    close: () => setOn(null),
  };
}

/** Why there is no list yet, over whatever is known from before. */
function ReadLine({ read, retry }: { read: "loading" | "failed" | "ready"; retry: Retry }) {
  if (read === "failed") return <ListError what="your offers" onRetry={retry.run} />;
  if (read === "ready") return null;
  return (
    <p role="status" className="my-6 text-center text-muted-foreground">
      Loading your offers…
    </p>
  );
}

/**
 * Everything that is already an offer: waiting on you, out there, and settled.
 *
 * Split out of the route (§10) because the builder used to sit BELOW all of this
 * — starting a trade meant scrolling past everything you had not answered. The
 * two are separate screens now, and this is the one the tab bar opens on.
 */
export function TradeOffersPanel({
  show,
  me,
  inbox,
  outbox,
  recent,
  read,
  retry,
  nameOf,
  lookup,
  backUrl,
  heldOf,
  gainOf,
  pending,
  offline,
  onAccept,
  onDecline,
  onCancel,
  highlightId,
  reachableCount,
  spareCount,
  latest,
  onStart,
}: TradeOffersPanelProps) {
  const { asked, ask, close, reviewed } = useQuestion(inbox);
  const known = read === "ready";

  return (
    <>
      {show === "inbox" && (
        <section aria-label="Waiting on you" className="mb-7">
          <ReadLine read={read} retry={retry} />
          {inbox.length === 0 ? (
            known && (
              <>
                <NothingWaiting {...{ reachableCount, spareCount, onStart }} />
                {latest && <LatestSwap entry={latest} nameOf={nameOf} />}
              </>
            )
          ) : (
            <OfferCarousel label="Offers waiting on you">
              {inbox.map((offer) => (
                <TradeOfferCard
                  key={offer.id}
                  offer={offer}
                  me={me}
                  nameOf={nameOf}
                  lookup={lookup}
                  backUrl={backUrl}
                  heldOf={heldOf}
                  gainOf={gainOf}
                  retry={retry}
                  actions={
                    <>
                      <OfferButton
                        tone="decline"
                        onClick={() => onDecline(offer.id)}
                        disabled={pending === offer.id}
                        offline={offline}
                      >
                        Decline
                      </OfferButton>
                      {offer.complete && (
                        <OfferButton
                          tone="primary"
                          onClick={() => ask(offer)}
                          disabled={pending === offer.id}
                          offline={offline}
                        >
                          Review trade
                          <ArrowRight aria-hidden className="h-4 w-4" />
                        </OfferButton>
                      )}
                    </>
                  }
                />
              ))}
            </OfferCarousel>
          )}
        </section>
      )}

      {show === "sent" && <ReadLine read={read} retry={retry} />}
      {show === "sent" && outbox.length === 0 && known && (
        <div className="nf-blank mb-7">
          <MascotPose pose="cards" />
          <h2 className="nf-heading">No offers out</h2>
          <p className="mt-2 text-muted-foreground">
            What you send waits here until somebody answers.
          </p>
        </div>
      )}
      {show === "sent" && outbox.length > 0 && (
        <section aria-label="Out there" className="mb-7">
          <OfferCarousel
            label="Offers you have sent"
            initialIndex={outbox.findIndex((o) => o.id === highlightId)}
          >
            {outbox.map((offer) => (
              <TradeOfferCard
                key={offer.id}
                offer={offer}
                me={me}
                nameOf={nameOf}
                lookup={lookup}
                backUrl={backUrl}
                heldOf={heldOf}
                gainOf={gainOf}
                retry={retry}
                highlighted={offer.id === highlightId}
                actions={
                  <OfferButton
                    tone="retract"
                    onClick={() => onCancel(offer.id)}
                    disabled={pending === offer.id}
                    offline={offline}
                  >
                    Take it back
                  </OfferButton>
                }
              />
            ))}
          </OfferCarousel>
        </section>
      )}

      {show === "sent" && recent.length > 0 && (
        <section className="mb-6">
          <SectionTitle label="Recently settled" />
          {/* Folded, newest settlement first. Ten open receipts is five screens of
              history under the two lists that need answering, and the plan this
              screen was built from asked for this strip to stay text-first. The
              summary line on each one names both sides, so a folded receipt is
              still the whole story — which is what a strip of receipts is for. */}
          <div className="space-y-2">
            {recent.map((offer) => (
              <TradeOfferCard
                key={offer.id}
                offer={offer}
                me={me}
                nameOf={nameOf}
                lookup={lookup}
                backUrl={backUrl}
                retry={retry}
                collapsible
              />
            ))}
          </div>
        </section>
      )}

      <ConfirmAcceptSheet
        offer={asked}
        me={me}
        nameOf={nameOf}
        lookup={lookup}
        backUrl={backUrl}
        heldOf={heldOf}
        gainOf={gainOf}
        retry={retry}
        busy={!!asked && pending === asked.id}
        offline={offline}
        onConfirm={() => {
          if (!asked) return;
          close();
          onAccept(asked.id, reviewed);
        }}
        onCancel={close}
      />
    </>
  );
}

/** An empty inbox, and the two numbers that say whether there is a trade to be had. */
function NothingWaiting({
  reachableCount,
  spareCount,
  onStart,
}: Pick<TradeOffersPanelProps, "reachableCount" | "spareCount" | "onStart">) {
  return (
    <div className="nf-blank">
      <MascotPose pose="read" />
      <h2 className="nf-heading">No offers yet</h2>
      {reachableCount !== null && (
        <p className="mt-2 text-muted-foreground">
          {reachableCount === 0
            ? "Nobody else can receive an offer yet."
            : `${plural(reachableCount, "collector")} can receive an offer.`}
        </p>
      )}
      {spareCount !== null && (
        <p className="mt-1 text-muted-foreground">
          {spareCount === 0
            ? "You have no spares yet."
            : `You have ${plural(spareCount, "spare")}.`}
        </p>
      )}
      {reachableCount !== 0 && (
        <button type="button" onClick={onStart} className="nf-btn nf-btn-outline nf-btn-sm mt-4">
          Find a trade
        </button>
      )}
    </div>
  );
}

/**
 * The yes/no on the one control that moves somebody else's cards too.
 *
 * The deal again, on the same felt, because the sheet covers the one it is asking about.
 */
function ConfirmAcceptSheet({
  offer,
  me,
  nameOf,
  lookup,
  backUrl,
  heldOf,
  gainOf,
  retry,
  busy,
  offline,
  onConfirm,
  onCancel,
}: {
  offer: TradeOfferView | null;
  me: string;
  nameOf: (participantId: string) => string;
  lookup: RosterCardLookup;
  backUrl: ImageUrlSet | null;
  heldOf: HeldOf;
  gainOf: GainOf;
  retry: Retry;
  busy: boolean;
  /**
   * Asked again here rather than trusted from the Accept behind this sheet: the
   * signal can drop in the seconds between opening the question and answering
   * it, and a Confirm that stays lit through that is the one control on the
   * screen that would throw a toast instead of going quiet.
   */
  offline: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const view = offer ? offerPerspective(offer, me) : null;
  const question = view
    ? tradeSwapPrompt({
        give: view.iGive,
        get: view.iGet,
        theirName: nameOf(view.theirId),
        rosterName: (id) => lookup(id).name,
      })
    : "";

  return (
    <Drawer open={!!offer} onOpenChange={(open) => !open && onCancel()}>
      <DrawerContent className="max-h-[85dvh]">
        <SheetBody open={!!offer}>
          <DrawerHeader>
            <DrawerTitle>Confirm trade</DrawerTitle>
            <DrawerDescription>
              {offer?.complete === false
                ? "Nothing has moved."
                : `${question} This exchange is final.`}
            </DrawerDescription>
          </DrawerHeader>
          <div className="overflow-y-auto px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            {view && offer?.complete ? (
              <>
                <TradeTable
                  give={view.iGive}
                  get={view.iGet}
                  lookup={lookup}
                  backUrl={backUrl}
                  heldOf={heldOf}
                  gainOf={gainOf}
                  compact
                />
                {/* Any secret can be handed over, the only one you hold included, and there is
                    no undo. */}
                <LastCopyWarning
                  give={view.iGive}
                  get={view.iGet}
                  theirName={nameOf(view.theirId)}
                />
                {/* The proposer's half first, as the feed will have it. */}
                <WhoSees give={view.iGet} get={view.iGive} until="Once you accept," />
                <OfferButton
                  tone="primary"
                  className="mt-4"
                  disabled={busy}
                  offline={offline}
                  onClick={onConfirm}
                >
                  Accept trade
                </OfferButton>
              </>
            ) : (
              <OfferUnread retry={retry} />
            )}
            <OfferButton tone="dismiss" className="mt-1" onClick={onCancel}>
              Not yet
            </OfferButton>
          </div>
        </SheetBody>
      </DrawerContent>
    </Drawer>
  );
}

/**
 * One offer at a time, swiped.
 *
 * A vertical stack of full-size offers buries the second one below the fold on a
 * phone, which is where this screen actually gets used. Scroll-snap rather than a
 * carousel library: the browser already does the physics.
 *
 * The position used to be three decorative `<span>`s, which said nothing at all
 * to anybody not looking at them (§10 problem 8). It is words now, in a live
 * region, so a swipe is announced.
 *
 * And it has buttons, because the strip has no scrollbar and the next offer is off the
 * edge: to anybody who did not try a swipe there was one offer here and a small "1 of 3".
 */
function OfferCarousel({
  children,
  label,
  initialIndex = 0,
}: {
  children: React.ReactNode[];
  /** Names the scroller, which is otherwise an unlabelled group of offers. */
  label: string;
  /** Which one to open on — the freshly-sent offer. Tolerates a -1 from findIndex. */
  initialIndex?: number;
}) {
  const start = initialIndex > 0 && initialIndex < children.length ? initialIndex : 0;
  const [active, setActive] = useState(start);
  const scroller = useRef<HTMLDivElement>(null);
  /** Where a button is taking it, so the offers it passes on the way are not counted out. */
  const heading = useRef<number | null>(null);

  // Opening on the offer that was just sent, rather than making somebody swipe
  // to find it. `scrollLeft` rather than scrollIntoView: the latter scrolls every
  // ancestor too, which on this page means jumping the whole tab.
  useEffect(() => {
    const el = scroller.current;
    if (!el || start === 0) return;
    el.scrollLeft = leftOf(el, start);
    setActive(start);
  }, [start]);

  const at = Math.min(active, children.length - 1);
  // The strip goes when one offer is left, and a new one starts at its beginning: a declined
  // offer that came back found the first on the screen under "2 of 2".
  if (children.length === 1 && active !== 0) setActive(0);
  const go = (to: number) => {
    const el = scroller.current;
    if (!el || to < 0 || to >= children.length) return;
    heading.current = to;
    setActive(to);
    el.scrollTo({
      left: leftOf(el, to),
      behavior: prefersReducedMotionNow() ? "auto" : "smooth",
    });
  };

  // "1 of 1" is noise, and a single offer needs no scroller around it.
  if (children.length === 1) return <>{children[0]}</>;
  return (
    <div>
      <div
        ref={scroller}
        role="group"
        aria-label={label}
        className="-mx-page-x flex snap-x snap-mandatory gap-3 overflow-x-auto px-page-x pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        // A finger on it means the finger decides, wherever a button was going.
        onPointerDown={() => (heading.current = null)}
        onWheel={() => (heading.current = null)}
        onScroll={(e) => {
          const near = nearest(e.currentTarget);
          if (heading.current !== null && heading.current !== near) return;
          heading.current = null;
          setActive(near);
        }}
        onScrollEnd={(e) => {
          heading.current = null;
          setActive(nearest(e.currentTarget));
        }}
      >
        {children.map((child, i) => (
          <div key={i} className="w-full shrink-0 snap-center">
            {child}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex items-center justify-center gap-1">
        {/* `aria-disabled` and not `disabled`: at the last offer the button would drop the
            focus of whoever got there by pressing it. */}
        <button
          type="button"
          className="nf-turn aria-disabled:opacity-40"
          aria-label="Previous offer"
          aria-disabled={at === 0}
          onClick={() => go(at - 1)}
        >
          <ChevronLeft aria-hidden className="h-5 w-5" />
        </button>
        <p
          role="status"
          aria-live="polite"
          className="nf-mark min-w-16 text-center text-muted-foreground"
        >
          {at + 1} of {children.length}
        </p>
        <button
          type="button"
          className="nf-turn aria-disabled:opacity-40"
          aria-label="Next offer"
          aria-disabled={at === children.length - 1}
          onClick={() => go(at + 1)}
        >
          <ChevronRight aria-hidden className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}

/** How far along an offer is. Measured, because the gap between two of them adds up. */
function leftOf(el: HTMLElement, i: number): number {
  const [first, slide] = [el.children[0], el.children[i]] as HTMLElement[];
  return first && slide ? slide.offsetLeft - first.offsetLeft : 0;
}

function nearest(el: HTMLElement): number {
  let best = 0;
  for (let i = 1; i < el.children.length; i++) {
    const off = (n: number) => Math.abs(leftOf(el, n) - el.scrollLeft);
    if (off(i) < off(best)) best = i;
  }
  return best;
}
