import { WishShortcut } from "./wishlist";
import { retained, type MatchSeed } from "@/lib/match-draft";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ArrowLeft, Check, Plus, Send, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { OfferButton } from "@/components/offer-button";
import { ListError } from "@/components/list-error";
import {
  DealWarning,
  HeldDelta,
  LastCopyWarning,
  LeavesNone,
  TradeTable,
  WhoSees,
  type KeepsOf,
} from "@/components/trade-table";
import type { HeldOf } from "@/hooks/use-held";
import type { KnownAs } from "@/hooks/use-known-as";
import { ParticipantAvatar } from "@/components/participant-avatar";
import { CardThumb } from "@/components/quote-panel";
import { TradeItemTile, type RosterCardLookup } from "@/components/trade-offer-card";
import {
  FRESH_PICK,
  TradePicker,
  type PickerGain,
  type PickerHeld,
  type PickerLook,
} from "@/components/trade-picker";
import { useBodyScrollLock, useModalSurface } from "@/hooks/use-modal-surface";
import { useTradeSpares } from "@/hooks/use-trades";
import { rarityRank } from "@/lib/card-rarity";
import { listed } from "@/lib/format";
import type { ImageUrlSet } from "@/lib/media";
import type { GainOf } from "@/lib/trade-gain";
import type { TradeIntent } from "@/lib/trade-intent";
import {
  BUILDER_STEPS,
  MAX_PER_SIDE,
  counted,
  isIntended,
  mustKeep,
  offeringLine,
  staysOf,
  restaged,
  settledSide,
  spareForIntent,
  stepBlocker,
  toggleStaged,
  tradeableCount,
  type BuilderStep,
  type Staged,
} from "@/lib/trade-staging";
import {
  offerKeys,
  heldAfter,
  tradeItemBareName,
  tradeItemsLabel,
  type TradeItemView,
  type TradeSpares,
} from "@/lib/trades";
import { cn, nth } from "@/lib/utils";
import { cue } from "@/lib/card-sfx";

type BuilderCounterparty = { id: string; name: string };

type TradeBuilderProps = {
  /** The viewer — the first half of every tradeSparesKey read in here. */
  me: string;
  counterparties: BuilderCounterparty[];
  /** Whether that list has been read. Nobody to trade with is a claim, and takes an answer. */
  partners: "loading" | "failed" | "ready";
  onRetryPartners: () => void;
  nameOf: (participantId: string) => string;
  lookup: RosterCardLookup;
  /** The event's universal back, shown instead of art you have not pulled. */
  backUrl: ImageUrlSet | null;
  /** How many of a card the viewer holds, for the last look before it is sent. */
  heldOf: HeldOf;
  gainOf: GainOf;
  /** What a card can be found by besides its name. Only what the viewer may already read. */
  knownAs: KnownAs;
  /** No active event: an empty tray is the season, not a bug. */
  outOfSeason: boolean;
  offline: boolean;
  /** True while createTradeOffer is in flight. */
  sending: boolean;
  /** Taken once by the route on arrival; consumed in here. */
  intent: TradeIntent | null;
  review?: { up: boolean; back: () => void; take: () => void };
  seed?: MatchSeed;
  checkMatch?: (seed: MatchSeed, give: Staged[], want: Staged[]) => Promise<string[] | null>;
  /** Resolves to the new offer id, or null on failure — the builder stays open on null. */
  onSend: (offer: {
    match?: MatchSeed;
    reviewed?: string[];
    recipientId: string;
    give: Staged[];
    want: Staged[];
  }) => Promise<string | null>;
  onClose: () => void;
};

/** vaul's own slide-out, which the sheet is held on screen for. */
const SHEET_EXIT_MS = 500;

/**
 * How long Send waits after Review was pressed. It stands where Review stood, so the second tap of
 * a double one lands on it, and an offer is not something to send by accident.
 */
const REVIEW_SETTLES_MS = 600;

const STEP_TITLE: Record<BuilderStep, string> = {
  who: "Who are you trading with?",
  trays: "What is on the table?",
  review: "Does this look right?",
};

// Only the server can tell concealed, same-named prints apart. Apply its
// per-copy warnings to both the confirmation and the submitted review keys.
function reviewedSide(items: TradeItemView[], last: string[] | undefined) {
  if (!last) return items;
  return items.map((item) =>
    item.kind === "secret" ? { ...item, lastCopy: last.includes(item.pullId) } : item,
  );
}

function useTradeBuilder(props: TradeBuilderProps) {
  const { me, nameOf, lookup, intent, seed, review, checkMatch, onSend, onClose } = props;
  // Only the server may rotate the submission key after a confirmed miss.
  // Keep both edited trays mounted, and detach permanently on partner change.
  const [suggested, setSuggested] = useState(Boolean(seed));
  const match = suggested ? seed : undefined;
  const [problem, warn] = useState("");
  const [checking, check] = useState(false);
  const [stage, setStep] = useState<BuilderStep>(seed ? "trays" : "who");
  const step = review?.up ? "review" : stage;
  const revision = useRef(0);
  useEffect(
    () => () => {
      revision.current++;
    },
    [],
  );
  const [theirId, setTheirId] = useState<string | null>(seed?.recipientId ?? null);
  const [givePicks, setGive] = useState<Staged[]>(seed?.give ?? []);
  const [wantPicks, setWant] = useState<Staged[]>(seed?.want ?? []);
  /** Which tray's picker is open. Also what Escape defers to. */
  const [picking, setPicking] = useState<"give" | "want" | null>(null);
  /**
   * Which picker is on screen, which trails `picking` out by one animation.
   *
   * vaul slides the sheet away itself and then unmounts on `transitionend` —
   * right in a browser, and never in a test runner, where a closed sheet sits
   * there forever still holding the page's `pointer-events: none`. Taking it out
   * on a timer instead happens behind vaul's own animation, so nothing is lost
   * on a phone, and a closed sheet is genuinely gone whoever is looking.
   */
  const [sheetFor, setSheetFor] = useState<"give" | "want" | null>(null);
  /** What somebody came here for. Never cleared: the route lets go of its own at once. */
  const [asked] = useState(intent);
  /** The same, until it is on the table. */
  const [intentLeft, setIntentLeft] = useState(asked);

  /** What each side's list is narrowed to, and how far down each view of it somebody was. */
  const [looks, setLooks] = useState({ give: FRESH_PICK, want: FRESH_PICK });
  const [places] = useState(() => new Map<string, number>());
  const lookAt = (side: "give" | "want") => (look: PickerLook) =>
    setLooks((all) => ({ ...all, [side]: look }));

  const mySpares = useTradeSpares(me, me);
  const theirSpares = useTradeSpares(theirId, me);
  // Everything below reads the two sides from here, and never the copies as they were picked.
  const give = useMemo(() => restaged(givePicks, mySpares.data), [givePicks, mySpares.data]);
  const want = useMemo(() => restaged(wantPicks, theirSpares.data), [wantPicks, theirSpares.data]);

  // Lent while the picker is up: useModalSurface pulls focus back to this
  // surface on Tab, and vaul portals its content to document.body — outside it.
  // Handing the trap over is one line; fighting it is a bug nobody can see.
  const surfaceRef = useModalSurface<HTMLDivElement>(true, picking !== null);

  useEffect(() => {
    if (picking) {
      setSheetFor(picking);
      return undefined;
    }
    const timer = setTimeout(() => setSheetFor(null), SHEET_EXIT_MS);
    return () => clearTimeout(timer);
  }, [picking]);

  const back = useCallback(() => {
    revision.current++;
    if (review?.up) {
      review.back();
      return;
    }
    const i = BUILDER_STEPS.indexOf(step);
    if (i <= 0) onClose();
    else setStep(nth(BUILDER_STEPS, i - 1));
  }, [step, onClose, review]);

  // Escape, hand-rolled for the same reason card-viewer.tsx hand-rolls its own:
  // this is not a Radix surface. Capture phase so it beats anything underneath,
  // and it defers to the picker — Escape over an open drawer means "shut the
  // drawer", not "throw away the offer".
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || picking) return;
      e.stopPropagation();
      if (review?.up) back();
      else onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [picking, onClose, review, back]);

  useBodyScrollLock();

  // A new step is a new screen: its question takes the focus, and the thing that was just pressed
  // doesn't keep it. Review is read from the top; the others are where they were left.
  const column = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const cameFrom = useRef(step);
  useLayoutEffect(() => {
    if (cameFrom.current === step) return;
    cameFrom.current = step;
    heading.current?.focus({ preventScroll: true });
    if (column.current) column.current.scrollTop = places.get(step) ?? 0;
  }, [step, places]);

  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (step !== "review") return undefined;
    const timer = setTimeout(() => setSettled(true), REVIEW_SETTLES_MS);
    return () => {
      clearTimeout(timer);
      setSettled(false);
    };
  }, [step]);

  const rosterRank = useCallback(
    (eventParticipantId: string) => rarityRank(lookup(eventParticipantId).rarity.tier),
    [lookup],
  );

  /**
   * Stage the intended card the moment a counterparty is picked.
   *
   * And again for the next one: "ask Bob, no, ask Carol" is the normal way this goes, and the
   * trays are cleared on the way (`pickPartner`).
   */
  useEffect(() => {
    if (!intentLeft || !theirId) return;
    const staged = spareForIntent(
      intentLeft,
      intentLeft.side === "give" ? mySpares.data : theirSpares.data,
    );
    if (!staged) return;
    const set = intentLeft.side === "give" ? setGive : setWant;
    setIntentLeft(null);
    set((list) => (list.some((x) => x.key === staged.key) ? list : [...list, staged]));
  }, [intentLeft, theirId, mySpares.data, theirSpares.data]);

  function pickPartner(id: string) {
    revision.current++;
    setSuggested(false);
    warn("");
    setTheirId(id === theirId ? null : id);
    // Their spares are half of what is staged, so keeping the
    // selection across a switch would send cards the new
    // counterparty does not own.
    setGive([]);
    setWant([]);
    // Their list is another list now. Yours is still yours.
    setLooks((all) => ({ ...all, want: FRESH_PICK }));
    for (const view of [...places.keys()]) if (view.startsWith("want|")) places.delete(view);
    setIntentLeft(asked);
  }

  /**
   * What the Trading Post says back to somebody who arrived from a card.
   *
   * That somebody "has no spare" is a claim about their collection, so it takes an answer that
   * says so. A read that failed says nothing: the card is still being asked for, and the way to
   * find out is to ask again.
   */
  const askUnread =
    intentLeft !== null && theirId !== null && (intentLeft.side === "give" ? mySpares : theirSpares).isError; // prettier-ignore
  const intentLine = useMemo(() => {
    if (!asked) return null;
    const what = tradeItemBareName(asked, (id) => lookup(id).name);
    const giving = asked.side === "give";
    const them = theirId && nameOf(theirId);
    const read = giving ? mySpares : theirSpares;
    // The copy it is about, which is undefined for as long as nobody has said.
    const copy = counted(read) ? spareForIntent(asked, read.data) : undefined;
    if (!them) {
      return giving ? offeringLine(what, null, copy, Boolean(asked.copyId)) : `Asking for ${what} — pick who to ask.`;
    }
    if (askUnread) {
      return giving
        ? `Couldn't check your spares for ${what}.`
        : `Couldn't check whether ${them} has a spare ${what}.`;
    }
    if (intentLeft && copy === null) {
      return giving ? offeringLine(what, them, null, Boolean(asked.copyId)) : `${them} has no spare ${what}.`;
    }
    // On the table by then, which says it better. Over the list it stays, because the names
    // under it would all move up as one of them was pressed.
    const staged = (giving ? give : want).some((s) => isIntended(asked, s));
    if (!intentLeft && (step !== "who" || !staged)) return null;
    return giving ? offeringLine(what, them, copy ?? undefined, Boolean(asked.copyId)) : `Asking ${them} for ${what}.`;
  }, [asked, askUnread, intentLeft, lookup, mySpares, theirSpares, theirId, nameOf, step, give, want]); // prettier-ignore

  function toggle(side: "give" | "want", staged: Staged) {
    revision.current++;
    const [list, set] = side === "give" ? [give, setGive] : [want, setWant];
    const { next, capped } = toggleStaged(list, staged);
    if (capped) {
      toast(`${MAX_PER_SIDE} cards a side is the limit`);
      return;
    }
    cue(next.length > list.length ? "cardPick" : "cardPut");
    set(next);
  }

  const theirName = theirId ? nameOf(theirId) : "";
  // What the whole deal leaves behind, from the first card that is picked. Not only at the end.
  const [reviewedLast, setReviewedLast] = useState<string[]>();
  const retainedMatch = retained(match, give, want);
  const last = step === "review" && retainedMatch ? reviewedLast : undefined;
  const giving = reviewedSide(settledSide(give, want, mySpares.data), last);
  const getting = reviewedSide(settledSide(want, give, theirSpares.data), last);
  /** The one rule a side can break here, in words: of a player's card one always stays. */
  const keeps = {
    give: keepLine("Keep", mustKeep(give, mySpares.data), lookup),
    want: keepLine(`${theirName} has to keep`, mustKeep(want, theirSpares.data), lookup),
  };
  // Review is as good as the trays under it: another trade can land while it is being read.
  const blocker = stepBlocker(step === "review" ? "trays" : step, {
    theirId,
    give,
    want,
    keep: keeps.give ?? keeps.want,
  });

  async function advance() {
    if (step === "trays" && retainedMatch) {
      const version = ++revision.current;
      check(true);
      try {
        const valid = await checkMatch?.(retainedMatch, give, want);
        if (version !== revision.current) return;
        if (!valid) {
          warn("This trade changed. Check matches again.");
          return;
        }
        setReviewedLast(valid);
      } catch {
        warn("Couldn’t check for trades. Try again.");
        return;
      } finally {
        check(false);
      }
    }
    warn("");
    if (review && step === "trays") {
      review.take();
      return;
    }
    setStep(nth(BUILDER_STEPS, BUILDER_STEPS.indexOf(step) + 1));
  }
  const sheetRead = sheetFor === "want" ? theirSpares : mySpares;

  const under = useRef(false);
  async function send() {
    if (!theirId || give.length === 0 || want.length === 0 || under.current) return;
    under.current = true;
    try {
      await onSend({
        recipientId: theirId,
        give,
        want,
        ...(retainedMatch
          ? {
              match: retainedMatch,
              reviewed: offerKeys({ proposerGives: giving, recipientGives: getting }),
            }
          : {}),
      });
      // Nothing here on success: a sent offer unmounts this component, and a
      // failed one must leave every staged card exactly where it was.
    } finally {
      under.current = false;
    }
  }

  return {
    ...props,
    surfaceRef,
    back,
    step,
    column,
    places,
    heading,
    intentLine,
    asked,
    mySpares,
    theirSpares,
    askUnread,
    theirId,
    pickPartner,
    match,
    give,
    want,
    theirName,
    giving,
    getting,
    setPicking,
    toggle,
    send,
    settled,
    blocker,
    advance,
    checking,
    problem,
    sheetFor,
    picking,
    sheetRead,
    keeps,
    rosterRank,
    looks,
    lookAt,
  };
}

type BuilderView = ReturnType<typeof useTradeBuilder>;

/**
 * Building an offer, as three screens rather than as a form (§10).
 *
 * The compose panel it replaces was a wrapping row of 33px pills above two
 * horizontal strips of 84px tiles that looked identical to each other, with no
 * tray, no summary and nothing that said what the deal was. A person scanning it
 * saw four rows of the same cards.
 *
 * IT HOLDS THE OFFER AND NOTHING ELSE. No router, no server function: `onSend`
 * and `onClose` are props, and the only data it fetches is the two spares lists
 * it needs to draw. That is what lets its test render it with no providers at
 * all, and it is why the half-built offer dies with the component — which is
 * exactly what "kept in memory until sent or cancelled" means.
 */
export function TradeBuilder(props: TradeBuilderProps) {
  const view = useTradeBuilder(props);
  const { surfaceRef, back, step, column, places, heading } = view;
  return (
    <div
      ref={surfaceRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Make an offer"
      // The app's own ground, opaque, rather than the dimmed vignette a ceremony
      // gets. A card being revealed wants the room behind it; a form does not —
      // 80% over a busy Trading Post left the heading and an offer card legible
      // straight through the flow.
      className="card-bg fixed inset-0 z-50 flex flex-col pt-safe px-safe outline-none"
    >
      <header className="flex items-center justify-between gap-2 border-b border-line px-page-x py-2">
        <button type="button" onClick={back} className="nf-backlink">
          <ArrowLeft aria-hidden className="h-[18px] w-[18px]" />
          {step === "who" ? "Cancel" : "Back"}
        </button>
        {/* Where in the flow this is, without a progress bar nobody would read.
            The step's question is a heading in the column below instead: at 390
            a centred title between two controls truncates to "Who are you tra…". */}
        <span className="nf-mark shrink-0 text-mint">
          {BUILDER_STEPS.indexOf(step) + 1} of {BUILDER_STEPS.length}
        </span>
      </header>

      <div
        ref={column}
        onScroll={(e) => step !== "review" && places.set(step, e.currentTarget.scrollTop)}
        className="flex-1 overflow-y-auto overscroll-contain px-page-x py-5"
      >
        <div className="mx-auto max-w-3xl">
          <h2
            ref={heading}
            tabIndex={-1}
            className="nf-title mb-4 text-[clamp(1.875rem,8vw,2.75rem)] outline-none"
          >
            {STEP_TITLE[step]}
          </h2>
          <BuilderIntent view={view} />
          <BuilderTrays view={view} />
        </div>
      </div>

      <BuilderFooter view={view} />
      <BuilderPicker view={view} />
    </div>
  );
}

function BuilderIntent({ view }: { view: BuilderView }) {
  const {
    intentLine,
    asked,
    mySpares,
    theirSpares,
    lookup,
    askUnread,
    step,
    partners,
    onRetryPartners,
    me,
    counterparties,
    theirId,
    pickPartner,
  } = view;
  return (
    <>
      {intentLine && (
        // Announced, not just drawn: somebody arrives here mid-thought from
        // a card they were looking at, and the screen has to pick that
        // thought back up.
        <div className="mb-3 flex items-center gap-3">
          {asked && <OfferedPrint asked={asked} spares={mySpares} lookup={lookup} />}
          <p role="status" className={cn("min-w-0", askUnread ? "text-warn" : "text-mint")}>
            {intentLine}
          </p>
        </div>
      )}
      {/* The trays have one of their own, under the side that could not be counted. */}
      {askUnread && step === "who" && (
        <OfferButton
          tone="dismiss"
          onClick={() => (asked?.side === "give" ? mySpares : theirSpares).refetch()}
          className="mb-3 px-4"
        >
          Try again
        </OfferButton>
      )}

      {/* Each step is UNMOUNTED rather than hidden. A hidden Who list leaves
              player-named buttons in the tree that collide with the picker's
              player-named tiles under getByRole("button"). */}
      {step === "who" && (
        <WhoList
          read={partners}
          onRetry={onRetryPartners}
          me={me}
          counterparties={counterparties}
          theirId={theirId}
          wanted={asked?.side === "want" ? asked : null}
          wantedName={asked ? tradeItemBareName(asked, (id) => lookup(id).name) : ""}
          onPick={pickPartner}
        />
      )}
    </>
  );
}

function BuilderTrays({ view }: { view: BuilderView }) {
  const {
    match,
    step,
    give,
    want,
    theirName,
    giving,
    getting,
    heldOf,
    mySpares,
    theirSpares,
    lookup,
    backUrl,
    outOfSeason,
    setPicking,
    toggle,
    gainOf,
  } = view;
  return (
    <>
      {match && step !== "who" && (
        <p className="mb-3 text-body">
          {[...give, ...want].map((s) => s.key).join() !==
          [...match.give, ...match.want].map((s) => s.key).join()
            ? "You’ve edited this suggestion. Check both sides before sending."
            : !match.give.length
              ? `Choose what to offer ${theirName}.`
              : !match.want.length
                ? "Choose what you’d like in return."
                : "You’ll review it before sending."}
        </p>
      )}
      {step === "trays" && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Tray
            label="You give"
            staged={give}
            settled={giving}
            leaves={<LeavesNone who="You" items={giving} />}
            heldOf={(item) => heldAfter(item, heldOf(item), giving, getting)}
            keepsOf={(item) => staysOf(item, giving, mySpares.data)}
            spares={mySpares.data}
            loading={!mySpares.isError && !counted(mySpares)}
            failed={mySpares.isError}
            onRetry={() => mySpares.refetch()}
            lookup={lookup}
            backUrl={backUrl}
            outOfSeason={outOfSeason}
            addLabel="Add your cards"
            onAdd={() => setPicking("give")}
            onRemove={(s) => toggle("give", s)}
          />
          <Tray
            label="You get"
            staged={want}
            settled={getting}
            leaves={<LeavesNone who={theirName} items={getting} />}
            spares={theirSpares.data}
            loading={!theirSpares.isError && !counted(theirSpares)}
            failed={theirSpares.isError}
            onRetry={() => theirSpares.refetch()}
            lookup={lookup}
            backUrl={backUrl}
            outOfSeason={outOfSeason}
            conceal
            gainOf={(item) => gainOf(item, giving)}
            addLabel={`Ask for ${theirName}'s cards`}
            onAdd={() => setPicking("want")}
            onRemove={(s) => toggle("want", s)}
          />
        </div>
      )}

      {step === "review" && (
        <Review
          giving={giving}
          getting={getting}
          lookup={lookup}
          backUrl={backUrl}
          heldOf={heldOf}
          gainOf={gainOf}
          keepsOf={(item) => staysOf(item, giving, mySpares.data)}
          theirName={theirName}
        />
      )}
    </>
  );
}

function BuilderFooter({ view }: { view: BuilderView }) {
  const { step, send, settled, sending, offline, blocker, advance, checking, problem } = view;
  return (
    <footer className="border-t border-line bg-ink px-page-x pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3">
      <div className="mx-auto max-w-3xl">
        {step === "review" ? (
          // Two buttons in one place, and never one that changes its mind: with a key each,
          // neither the focus nor a second tap carries over from Review to Send.
          <button
            key="send"
            type="button"
            onClick={send}
            disabled={!settled || sending || offline || Boolean(blocker)}
            className="nf-btn nf-btn-lg w-full"
          >
            <Send aria-hidden className="h-4 w-4" />
            Send offer
          </button>
        ) : (
          <button
            key="on"
            type="button"
            onClick={advance}
            disabled={checking || Boolean(blocker)}
            className="nf-btn nf-btn-lg w-full"
          >
            {step === "who" ? "Next" : "Review"}
          </button>
        )}
        {/* The reason, in words, under the control it disables. A disabled
              button that says nothing is the thing the offline banner work
              already rejected. */}
        {problem && <p role="alert">{problem}</p>}
        {blocker && (
          <p role="status" className="mt-2 text-center text-meta text-muted-foreground">
            {blocker}
          </p>
        )}
        {offline && step === "review" && (
          <p role="status" className="mt-2 text-center text-meta text-muted-foreground">
            You are offline — this needs a connection.
          </p>
        )}
      </div>
    </footer>
  );
}

function BuilderPicker({ view }: { view: BuilderView }) {
  const {
    sheetFor,
    picking,
    setPicking,
    theirName,
    sheetRead,
    want,
    give,
    heldOf,
    giving,
    getting,
    gainOf,
    keeps,
    lookup,
    knownAs,
    rosterRank,
    backUrl,
    outOfSeason,
    toggle,
    looks,
    lookAt,
    places,
  } = view;
  if (sheetFor === null) return null;
  return (
    <TradePicker
      // Read off `sheetFor` rather than `picking`, so the sheet does not
      // blank out halfway through its own slide down.
      side={sheetFor}
      open={picking !== null}
      onOpenChange={(open) => !open && setPicking(null)}
      title={sheetFor === "want" ? `${theirName}'s cards` : "Your cards"}
      spares={sheetRead.data}
      loading={!sheetRead.isError && !counted(sheetRead)}
      failed={sheetRead.isError}
      onRetry={() => sheetRead.refetch()}
      staged={sheetFor === "want" ? want : give}
      heldOf={
        sheetFor === "give" ? (item) => heldAfter(item, heldOf(item), giving, getting) : undefined
      }
      gainOf={sheetFor === "want" ? (item) => gainOf(item, giving) : undefined}
      says={
        keeps[sheetFor] ?? (
          <LeavesNone
            who={sheetFor === "want" ? theirName : "You"}
            items={sheetFor === "want" ? getting : giving}
          />
        )
      }
      lookup={lookup}
      knownAs={knownAs}
      rosterRank={rosterRank}
      backUrl={backUrl}
      outOfSeason={outOfSeason}
      onToggle={(s) => toggle(sheetFor, s)}
      look={looks[sheetFor]}
      onLook={lookAt(sheetFor)}
      places={places}
    />
  );
}

/** Not with the letters all the way: in the largest they need the room more than it does. */
const SMALL = "w-[min(2.75rem,14vw)]";

/**
 * The print somebody came to give away, small, beside the sentence about it: one face can be in
 * several sets, and its name does not say which of them this is.
 *
 * Only ever one of their own. A card they would like from somebody else can be one whose picture
 * they have not earned, and a copy that has gone is nothing to show.
 */
function OfferedPrint({
  asked,
  spares,
  lookup,
}: {
  asked: TradeIntent;
  spares: ReturnType<typeof useTradeSpares>;
  lookup: RosterCardLookup;
}) {
  if (asked.side !== "give") return null;
  const copy = counted(spares) ? spareForIntent(asked, spares.data) : undefined;
  if (copy === null) return null;
  if (asked.kind === "roster") {
    const { frontUrl, name } = lookup(asked.eventParticipantId);
    return <CardThumb url={frontUrl} name={name} className={SMALL} />;
  }
  // In its frame before the answer is in, or the names below would move as the picture comes.
  const art = copy?.item.kind === "secret" ? copy.item.artUrl : null;
  return <CardThumb url={art} name={asked.name} className={SMALL} />;
}

/**
 * Who to trade with — a list, not pills (§10 problem 2).
 *
 * Twelve possible partners used to be two rows of identical 33px chips with no
 * avatar, no `aria-pressed` and no hint of what anybody had. These are 56px rows
 * that say who somebody is and how much they have to trade.
 */
function WhoList({
  read,
  onRetry,
  me,
  counterparties,
  theirId,
  wanted,
  wantedName,
  onPick,
}: {
  read: TradeBuilderProps["partners"];
  onRetry: () => void;
  me: string;
  counterparties: BuilderCounterparty[];
  theirId: string | null;
  /** The card they came to ask for, if they did. */
  wanted: TradeIntent | null;
  wantedName: string;
  onPick: (id: string) => void;
}) {
  if (counterparties.length === 0) {
    if (read === "failed") return <ListError what="who can trade" onRetry={onRetry} />;
    if (read === "loading") {
      return (
        <p role="status" className="text-muted-foreground">
          Finding out who can trade…
        </p>
      );
    }
    return (
      <p className="text-sm text-muted-foreground">
        Nobody else has claimed their player or signed in yet.
      </p>
    );
  }
  return (
    <ul role="group" aria-label="Who to trade with">
      {counterparties.map((p) => (
        <li key={p.id}>
          <WhoRow
            person={p}
            me={me}
            selected={p.id === theirId}
            wanted={wanted}
            wantedName={wantedName}
            onPick={() => onPick(p.id)}
          />
        </li>
      ))}
    </ul>
  );
}

const toTrade = (count: number) => (count === 0 ? "nothing to trade" : `${count} to trade`);

/**
 * One person, and what they have.
 *
 * The count is its own `getTradeSpares` — there is no bulk endpoint and this PR
 * adds no server function. That is one request per partner, at most twelve in a
 * thirteen-person league, each cached for thirty seconds; and it doubles as the
 * prefetch for the picker two taps later, which used to sit spinning on
 * "Counting spares…" the moment somebody was chosen.
 *
 * It answers the question of somebody who came here for one card, too: who has it. Said only
 * out of an answer that arrived, on the line that was there already, and the rows stay in their
 * order, so nothing moves under a thumb while twelve answers come in.
 */
function WhoRow({
  person,
  me,
  selected,
  wanted,
  wantedName,
  onPick,
}: {
  person: BuilderCounterparty;
  me: string;
  selected: boolean;
  wanted: TradeIntent | null;
  wantedName: string;
  onPick: () => void;
}) {
  const spares = useTradeSpares(person.id, me);
  const count = spares.data ? tradeableCount(spares.data) : null;
  // Three states, not two: an unanswered read and a failed one both have no
  // count, and an ellipsis that never resolves is the worse of the two to show.
  const known = !spares.isError && count !== null;
  const has = known && wanted !== null && spareForIntent(wanted, spares.data) !== null;
  // Asked again by the same tap that picks them: there is no other way to it from this list.
  const unread = spares.isError && !spares.isFetching;
  const spareLine = unread ? "couldn’t check, tap to try again" : known ? toTrade(count) : null;
  const hasLine = has ? `Has ${wantedName}` : null;
  const lacksLine = known && wanted && !has && count > 0 ? `no ${wantedName}` : null;

  return (
    <button
      type="button"
      aria-pressed={selected}
      // Spelled out rather than left to the name and the count running together:
      // two stacked block elements concatenate with no space between them, so
      // the row announced as "Bob Blitz5 to trade".
      aria-label={[person.name, hasLine, spareLine, lacksLine].filter(Boolean).join(", ")}
      onClick={() => {
        if (unread) spares.refetch();
        if (!unread || !selected) onPick();
      }}
      className={cn("nf-line", selected && "bg-mint/5")}
    >
      <ParticipantAvatar name={person.name} size={40} className="rounded-full" />
      <span className="min-w-0 flex-1">
        <span className="block font-bold [overflow-wrap:anywhere]">{person.name}</span>
        {/* A long name is cut and never the count, and never onto a line more: the rows must not
            move as the answers come in, and the name is in full over the list. */}
        <span className="flex text-meta whitespace-pre text-muted-foreground">
          {hasLine && <b className="truncate text-mint">{hasLine}</b>}
          <span className="shrink-0">
            {hasLine && " · "}
            {spareLine ?? "…"}
            {lacksLine && ", "}
          </span>
          {lacksLine && <span className="truncate">{lacksLine}</span>}
        </span>
      </span>
      {selected && <Check aria-hidden className="h-5 w-5 text-mint" strokeWidth={3} />}
    </button>
  );
}

/** "Keep one copy of Alice Ace.", or null while nobody has to be told. */
function keepLine(who: string, cards: readonly string[], lookup: RosterCardLookup): string | null {
  if (cards.length === 0) return null;
  return `${who} one copy ${listed(cards.map((id) => `of ${lookup(id).name}`))}.`;
}

/**
 * One side of the table, as a tray rather than a strip.
 *
 * The old picker put everything you owned in a horizontal scroller and called the
 * result an offer. Staging is a decision, so the staged cards get their own
 * space, two across, with a 44px way to change your mind (§10 problem 4).
 */
function Tray({
  label,
  staged,
  settled,
  leaves,
  heldOf,
  gainOf,
  keepsOf,
  spares,
  loading,
  lookup,
  backUrl,
  outOfSeason,
  failed,
  onRetry,
  conceal = false,
  addLabel,
  onAdd,
  onRemove,
}: {
  label: string;
  staged: Staged[];
  /** The same cards, each knowing what the whole deal leaves behind. */
  settled: TradeItemView[];
  /** What this side would be left without, if anything. */
  leaves: ReactNode;
  /** Your own side: how many of a card there are now, and would be. */
  heldOf?: PickerHeld;
  /** Their side: what a card would be to you. */
  gainOf?: PickerGain;
  /** The finishes of a card that stay behind, on your own side only. */
  keepsOf?: KeepsOf;
  spares: TradeSpares | undefined;
  loading: boolean;
  lookup: RosterCardLookup;
  backUrl: ImageUrlSet | null;
  outOfSeason: boolean;
  /** The spares read failed. Distinct from having none, which is a fact. */
  failed: boolean;
  /** Ask for the spares again — the only way out of `failed` without leaving. */
  onRetry: () => void;
  conceal?: boolean;
  addLabel: string;
  onAdd: () => void;
  onRemove: (staged: Staged) => void;
}) {
  // Blocked cards count as something to show. Somebody whose only copies are
  // all only-copies has plenty in the picker — a greyed row with "only copy" on
  // it, which is the answer to "where is my card?" and the whole reason that row
  // exists. Hiding the button behind a spares count would bury it.
  const nothingToOffer =
    !loading &&
    !failed &&
    (spares?.roster.length ?? 0) + (spares?.secrets.length ?? 0) + (spares?.blocked.length ?? 0) ===
      0;

  return (
    <section aria-label={label} className="nf-staging">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h3 className="nf-mark text-paper">{label}</h3>
        <span className="nf-mark tabular">
          {staged.length} / {MAX_PER_SIDE}
        </span>
      </div>

      {staged.length > 0 && (
        <ul className="mb-3 grid grid-cols-[repeat(auto-fit,minmax(110px,1fr))] gap-2">
          <AnimatePresence initial={false}>
            {staged.map((s, i) => (
              <motion.li
                key={s.key}
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
                className="flex flex-col items-center"
              >
                <TradeItemTile
                  item={settled[i] ?? s.item}
                  lookup={lookup}
                  size="lg"
                  concealed={conceal && s.item.viewerOwns === false}
                  gain={gainOf?.(settled[i] ?? s.item)}
                  backUrl={backUrl}
                />
                {heldOf && (
                  <HeldDelta
                    held={heldOf(settled[i] ?? s.item)}
                    keeps={keepsOf?.(settled[i] ?? s.item)}
                  />
                )}
                <button
                  type="button"
                  onClick={() => onRemove(s)}
                  aria-label={`Remove ${tradeItemBareName(s.item, (id) => lookup(id).name)}`}
                  className="nf-icon-btn mt-1.5"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}

      {conceal &&
        spares?.participantId &&
        staged.map(({ item, key }) =>
          item.kind === "secret" && item.viewerOwns === false ? (
            <WishShortcut key={key} partner={spares.participantId} pull={item.pullId} />
          ) : null,
        )}
      {settled.some((item) => item.kind === "secret" && item.lastCopy) && (
        <div className="mb-3">
          <DealWarning>{leaves}</DealWarning>
        </div>
      )}

      {/* The reason lives on the TRAY, not inside the drawer. An empty tray whose
          explanation is behind a button nobody has pressed reads as a broken
          screen — which is what B-33 is about. */}
      {loading ? (
        <p className="text-meta text-muted-foreground">Counting spares…</p>
      ) : failed ? (
        // `getTradeSpares` is a member-guarded read that deliberately does not
        // retry, so a token that expired mid-party lands here. Saying "no spares
        // to trade" instead would be a claim about somebody's collection that
        // the app has no basis for, and it takes the add button away with it.
        //
        // The button matters as much as the wording. Automatic retries are off
        // on purpose, and focus refetching only helps somebody who leaves the
        // app and comes back — which is not a thing to ask of a person standing
        // in a garden mid-offer. A tap is what gets them out of here.
        <div role="status">
          <p className="text-meta text-warn">Couldn&apos;t count the spares.</p>
          <OfferButton tone="dismiss" onClick={onRetry} className="mt-2 px-4">
            Try again
          </OfferButton>
        </div>
      ) : nothingToOffer ? (
        <p className="text-meta text-muted-foreground">
          {outOfSeason ? "Trading opens with the next combine." : "No spares to trade."}
        </p>
      ) : (
        <button type="button" onClick={onAdd} className="nf-addcard">
          <Plus className="h-4 w-4" aria-hidden />
          {addLabel}
        </button>
      )}
    </section>
  );
}

/** The deal in one place, which is the thing the old compose panel never had. */
function Review({
  giving,
  getting,
  lookup,
  backUrl,
  heldOf,
  gainOf,
  keepsOf,
  theirName,
}: {
  giving: TradeItemView[];
  getting: TradeItemView[];
  lookup: RosterCardLookup;
  backUrl: ImageUrlSet | null;
  heldOf: HeldOf;
  gainOf: GainOf;
  keepsOf: KeepsOf;
  theirName: string;
}) {
  return (
    <div>
      {/* Above the cards rather than below them: on a phone, in a garden, this is
          usually the only part anyone reads. */}
      <p className="mb-4">
        <b>{tradeItemsLabel(giving)}</b> <span className="text-muted-foreground">for</span>{" "}
        <b>{tradeItemsLabel(getting)}</b>
        <span className="text-muted-foreground">, with {theirName}.</span>
      </p>
      <div className="overflow-hidden rounded-xl">
        <TradeTable
          give={giving}
          get={getting}
          lookup={lookup}
          backUrl={backUrl}
          heldOf={heldOf}
          gainOf={gainOf}
          keepsOf={keepsOf}
        />
      </div>
      <LastCopyWarning give={giving} get={getting} theirName={theirName} />
      <WhoSees
        give={giving}
        get={getting}
        until={`Only you and ${theirName} can see this offer. If it is accepted,`}
      />
    </div>
  );
}
