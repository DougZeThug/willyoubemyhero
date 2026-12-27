import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { MascotPose } from "@/components/brand/brand-art";
import { DealWarning, TradeTable } from "@/components/trade-table";
import { SheetBody } from "@/components/sheet-body";
import type { HeldOf } from "@/hooks/use-held";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { TradeOfferCard, type RosterCardLookup } from "@/components/trade-offer-card";
import { SectionTitle } from "@/components/section-title";
import { offerPerspective, tradeSwapPrompt, type TradeOfferView } from "@/lib/trades";
import type { ImageUrlSet } from "@/lib/media";
import { OfferButton } from "@/components/offer-button";

type TradeOffersPanelProps = {
  /** Which half: what is waiting on you, or what you are waiting on. */
  show: "inbox" | "sent";
  /** The viewer's participant id, which decides which side of each offer reads as "you". */
  me: string;
  inbox: TradeOfferView[];
  outbox: TradeOfferView[];
  recent: TradeOfferView[];
  nameOf: (participantId: string) => string;
  lookup: RosterCardLookup;
  backUrl: ImageUrlSet | null;
  /** How many of a card the viewer holds, for the before and after. */
  heldOf: HeldOf;
  /** The offer mid-request, so only its own buttons go quiet. */
  pending: string | null;
  offline: boolean;
  /** Called only once the confirm sheet has been confirmed. */
  onAccept: (offerId: string) => void;
  onDecline: (offerId: string) => void;
  onCancel: (offerId: string) => void;
  /** The offer just sent, rung for a few seconds so it can be found. */
  highlightId: string | null;
  /** How many people could actually answer an offer, for the empty state's hint. */
  reachableCount: number;
};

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
  nameOf,
  lookup,
  backUrl,
  heldOf,
  pending,
  offline,
  onAccept,
  onDecline,
  onCancel,
  highlightId,
  reachableCount,
}: TradeOffersPanelProps) {
  /**
   * The offer Accept has been pressed on, waiting for a yes.
   *
   * Accept moves two people's cards and had no confirmation at all (§10 problem
   * 5). Decline and Take it back stay one-tap: neither moves a card, and both
   * already carry an Undo.
   */
  const [confirming, setConfirming] = useState<TradeOfferView | null>(null);

  return (
    <>
      {show === "inbox" && (
        <section aria-label="Waiting on you" className="mb-7">
          {inbox.length === 0 ? (
            <div className="nf-blank">
              <MascotPose pose="read" />
              <h2 className="nf-heading">Nothing waiting</h2>
              <p className="mt-2 text-muted-foreground">Nobody wants your cards. Yet.</p>
              {reachableCount > 0 && (
                <p className="mt-1 text-meta text-muted-foreground">
                  {reachableCount} {reachableCount === 1 ? "player is" : "players are"} on their
                  phones.
                </p>
              )}
            </div>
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
                      <OfferButton
                        tone="primary"
                        onClick={() => setConfirming(offer)}
                        disabled={pending === offer.id}
                        offline={offline}
                      >
                        Review trade
                        <ArrowRight aria-hidden className="h-4 w-4" />
                      </OfferButton>
                    </>
                  }
                />
              ))}
            </OfferCarousel>
          )}
        </section>
      )}

      {show === "sent" && outbox.length === 0 && (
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
                collapsible
              />
            ))}
          </div>
        </section>
      )}

      <ConfirmAcceptSheet
        offer={confirming}
        me={me}
        nameOf={nameOf}
        lookup={lookup}
        backUrl={backUrl}
        heldOf={heldOf}
        busy={!!confirming && pending === confirming.id}
        offline={offline}
        onConfirm={(offerId) => {
          setConfirming(null);
          onAccept(offerId);
        }}
        onCancel={() => setConfirming(null)}
      />
    </>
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
  busy: boolean;
  /**
   * Asked again here rather than trusted from the Accept behind this sheet: the
   * signal can drop in the seconds between opening the question and answering
   * it, and a Confirm that stays lit through that is the one control on the
   * screen that would throw a toast instead of going quiet.
   */
  offline: boolean;
  onConfirm: (offerId: string) => void;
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

  // Any secret can be handed over, the only one you hold included, and there is no undo.
  const leaving = (view?.iGive ?? []).flatMap((item) =>
    item.kind === "secret" && item.lastCopy ? [item.name] : [],
  );

  return (
    <Drawer open={!!offer} onOpenChange={(open) => !open && onCancel()}>
      <DrawerContent className="max-h-[85dvh]">
        <SheetBody open={!!offer}>
          <DrawerHeader>
            <DrawerTitle>Confirm trade</DrawerTitle>
            <DrawerDescription>{question} This exchange is final.</DrawerDescription>
          </DrawerHeader>
          <div className="overflow-y-auto px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            {view && (
              <TradeTable
                give={view.iGive}
                get={view.iGet}
                lookup={lookup}
                backUrl={backUrl}
                heldOf={heldOf}
                compact
              />
            )}
            {leaving.map((name) => (
              <DealWarning key={name}>
                Last copy of <b>{name}</b>. You will not have this card any more.
              </DealWarning>
            ))}
            <OfferButton
              tone="primary"
              className="mt-4"
              disabled={busy}
              offline={offline}
              onClick={() => offer && onConfirm(offer.id)}
            >
              Accept trade
            </OfferButton>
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

  // Opening on the offer that was just sent, rather than making somebody swipe
  // to find it. `scrollLeft` rather than scrollIntoView: the latter scrolls every
  // ancestor too, which on this page means jumping the whole tab.
  useEffect(() => {
    const el = scroller.current;
    if (!el || start === 0) return;
    el.scrollLeft = start * el.clientWidth;
    setActive(start);
  }, [start]);

  // "1 of 1" is noise, and a single offer needs no scroller around it.
  if (children.length === 1) return <>{children[0]}</>;
  return (
    <div>
      <div
        ref={scroller}
        role="group"
        aria-label={label}
        className="-mx-page-x flex snap-x snap-mandatory gap-3 overflow-x-auto px-page-x pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onScroll={(e) => {
          const el = e.currentTarget;
          setActive(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
        }}
      >
        {children.map((child, i) => (
          <div key={i} className="w-full shrink-0 snap-center">
            {child}
          </div>
        ))}
      </div>
      <p
        role="status"
        aria-live="polite"
        className="nf-mark mt-1.5 text-center text-muted-foreground"
      >
        {Math.min(active + 1, children.length)} of {children.length}
      </p>
    </div>
  );
}
