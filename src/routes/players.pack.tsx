import {
  cardPullCountsKey,
  cardUrlsKey,
  collectionTrophiesKey,
  dustSparesKey,
  eventCardBackKey,
  myCardStatsKey,
  mySecretsKey,
  packStatusKey,
  readAfresh,
  streakStatusKey,
  tradeSparesKey,
} from "@/lib/query-keys";
import { deviceIdentity, isMemberIdentity } from "@/lib/identity";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { motion } from "motion/react";
import { MoveHorizontal } from "lucide-react";
import { useEventBundle } from "@/hooks/use-event-bundle";
import { useEnsureGuestSession } from "@/hooks/use-guest-session";
import { useEventCardBack, useEventCardUrls } from "@/hooks/use-photo-urls";
import { useMySecrets, useSecretActor } from "@/hooks/use-daily-secret";
import { usePackFilm } from "@/hooks/use-pack-film";
import { usePackStatus } from "@/hooks/use-pack-status";
import { PackScene, type PackHold } from "@/components/pack-scene";
import { PackStand } from "@/components/pack-stand";
import { BEAT_MS, FACE_LANDS_AT, flipMsFor, type StandSlot } from "@/lib/stand-view";
import { PresentationMode } from "@/components/presentation-mode";
import { communityRecapDay } from "@/lib/community-recap";
import { PackSummary } from "@/components/pack-summary";
import { RevealAll } from "@/components/reveal-all";
import { RecapIntroduction } from "@/components/recap-introduction";
import { RevealFilm } from "@/components/reveal-film";
import { PackTop } from "@/components/pack-top";
import { MilestoneReveal } from "@/components/milestone-reveal";
import { CollectionComplete } from "@/components/collection-complete";
import { markTrophiesCelebrated, trophyKey } from "@/lib/trophy-seen";
import type { CompletedCollection } from "@/lib/collection-trophies";
import { rarityMap, type Rarity } from "@/lib/card-rarity";
import {
  addUnrecorded,
  clearPackDealt,
  collectCard,
  loadPackState,
  packDealtElsewhere,
  retireUnrecorded,
  savePackState,
  type PackSlotRef,
} from "@/lib/card-collection";
import { useMyCollection } from "@/hooks/use-my-collection";
import { usePackSignals } from "@/hooks/use-pack-signals";
import { useTradeSpares } from "@/hooks/use-trades";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { flyToRecap } from "@/lib/card-flight";
import { playReveal, playTear } from "@/lib/card-sfx";
import { celebrate, celebrateSecret, celebrateUpgrade } from "@/lib/card-confetti";
import { openPack } from "@/lib/pack.functions";
import { leagueDay } from "@/lib/league-day";
import { adoptCollection } from "@/lib/card-pulls.functions";
import { introOf, SECRET_CHIME, SECRET_DUPE_CHIME } from "@/lib/secret-cards";
import { clearMemberToken, useMemberSession } from "@/lib/member-token";
import { deviceId, usePackIdentity } from "@/lib/device-id";
import { PACK_FOIL } from "@/lib/brand";
import {
  PACK_SIZE,
  packStage,
  packStep,
  sealedHead,
  todaysStatus,
  type PackRosterSlot,
  type PackSlot,
} from "@/lib/pack";
import { celebrationFor, upgradeLabel, type LocalBefore } from "@/lib/pack-outcome";
import { ladderFor } from "@/lib/reveal-ladder";
import { prefersReducedMotionNow } from "@/lib/motion";
import { editionStyle } from "@/lib/card-edition";
import { dustLive } from "@/lib/dust";
import { secretTierStyle } from "@/lib/secret-rarity";
import type { PackHandoff } from "@/lib/pack-handoff";
import { preloadCard } from "@/lib/preload";
import { useStreakStatus } from "@/hooks/use-streak";
import { useMilestoneClaim } from "@/hooks/use-milestone-claim";
import { usePackSell } from "@/hooks/use-pack-sell";
import { streakLine } from "@/lib/streaks";
import { useCardPullCounts } from "@/hooks/use-card-pulls";
import { CollectorSignupGate } from "@/components/collector-signup";
import { FeedDegradedBanner, FeedError } from "@/components/feed-state";
import { universalBack } from "@/lib/collection-view";
import {
  AUTO_ARRIVE_MS,
  AUTO_MOUNT_MS,
  AUTO_STEP_MS,
  CARRY_GRACE_MS,
  COMPLETION_BEAT_MS,
  DAY_TICK_MS,
  OPEN_TIMEOUT_MS,
  wait,
} from "@/lib/pack-ceremony";
import { PackDealingSlot } from "@/components/pack-dealing-slot";
import { PackRecapWaiting } from "@/components/pack-recap-waiting";
import { RecapStage } from "@/components/recap-stage";
import { pulledCards, standIdOf } from "@/components/viewer-cards";
import { useIsOnline } from "@/hooks/use-online";
import { useRecapIntros } from "@/hooks/use-recap-intros";
import { useQuietStage } from "@/hooks/use-quiet-stage";
import { tradeOf } from "@/lib/pack-now";
import { buildStandSlots, type SoldSlot } from "@/lib/pack-stand-slots";
import { setTradeIntent } from "@/lib/trade-intent";

export const Route = createFileRoute("/players/pack")({
  head: () => ({
    meta: [
      { title: "Open a Pack — Nobody Famous" },
      {
        name: "description",
        content:
          "Rip today's pack of combine trading cards. Three cards, dealt to you and nobody else.",
      },
      { property: "og:title", content: "Nobody Famous — Open a Pack" },
      { property: "og:description", content: "Three cards. Any of them could be a secret." },
    ],
    // The pack waits for its own print before it can be torn, so the print is asked for with
    // the page and not once the page has worked out whose pack it is.
    links: [{ rel: "preload", as: "image", href: PACK_FOIL, crossOrigin: "anonymous" as const }],
  }),
  component: PackPage,
});

/** Nothing sold from this pack. Shared so the stand memo does not rebuild every render. */
const EMPTY_SOLD: Record<number, SoldSlot> = {};

/** Full ceremony for the first few duplicate secrets; after that it is a tax. */
const DUPE_CEREMONY_LIMIT = 3;

/** Why the screen is asking the server for a pack. */
type OpenRequest = {
  /** A tear deals; a resume re-reads today's pack for its fresh signed art. */
  kind: "tear" | "resume";
  /** Bumped by the retry button, so an identical request still re-runs the effect. */
  nonce: number;
};

/** The one slot ref the row stores per card, from a dealt slot. */
function slotRef(slot: PackSlot, local: LocalBefore | undefined): PackSlotRef {
  const ref: PackSlotRef = { kind: slot.kind, id: slot.id };
  if (local) {
    ref.heldBefore = local.heldBefore;
    if (local.editionBefore) ref.editionBefore = local.editionBefore;
  }
  return ref;
}

/**
 * Notes a card as turned on the stored row, for a page that has been left and saves no more.
 *
 * The card is filed all the same, and a guest's copies are counted on the phone: a row that
 * still had it face down would have it turned, and counted, a second time.
 */
async function saveTurnFromAway(dayKey: string, identity: string | null, i: number) {
  const row = await loadPackState();
  if (row?.dayKey !== dayKey || row.identity !== (identity ?? undefined)) return;
  if (!row.revealed.includes(i)) await savePackState({ ...row, revealed: [...row.revealed, i] });
}

// eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it
function PackPage() {
  const navigate = useNavigate();
  const {
    event,
    bundle,
    error,
    loading: eventLoading,
    failedTables,
    realtimeDegraded,
    refetch,
  } = useEventBundle();
  // A read that failed, as opposed to one still on its way — and all three ways
  // it can fail, because every one of them ends with no roster to draw the cards
  // on screen from. The event can be missing, the bundle query can reject, or
  // the bundle can come back fine with the roster table coalesced to `[]` —
  // which is the case `failed` exists to name, and the one an error check alone
  // cannot see. This is what the render bails out on.
  const eventFailed =
    (!!error && (!event || !bundle)) || failedTables.includes("event_participants");
  // What unblocks `useMyCollection` below, and deliberately a wider question than
  // the one above: the hook only needs to know that no event id is coming, and a
  // combine that simply is not on answers that just as finally as a read that
  // broke. Passing `eventFailed` here left a member between combines reconciling
  // for good, because out of season the read SUCCEEDS with no event — so the
  // stats query never runs, never settles, and the counter stayed dashed.
  const noEventComing = (!event && !eventLoading) || eventFailed;
  const cards = useEventCardUrls(event?.id ?? null);
  // The event's back, never a player's — see the note on useEventCardBack. The
  // wrapper is shown before anything has been dealt, so a per-player back here
  // would be the reveal, printed on the outside of the pack.
  const packBack = useEventCardBack(event?.id ?? null);
  const rarities = useMemo(() => rarityMap(bundle), [bundle]);

  // Reconciled against the server rather than read straight off this device.
  // For a member the server is the collection; for a guest the local store is,
  // and it is what the ribbon counts a guest's pulls against.
  const rosterIds = useMemo(() => (bundle?.participants ?? []).map((p) => p.id), [bundle]);
  const mine = useMyCollection(event?.id ?? null, rosterIds, noEventComing);
  const collected = mine.collection;
  const collectionLoaded = mine.ready;

  /**
   * Today's pack, as the server dealt it. Null means nothing is on screen yet:
   * the wrapper is still sealed, or a request is in the air. `stateLoaded`
   * tracks undefined-until-loaded separately, so the sealed pack never flashes
   * on a day that has already been opened.
   */
  const [slots, setSlots] = useState<PackSlot[] | null>(null);
  /** The league day of that pack, and when it reached this screen. */
  const [dealt, setDealt] = useState<{
    day: string | null;
    at: number;
    actor?: string;
    sentOn?: string;
    carried?: boolean;
  }>({ day: null, at: 0 });
  const [stateLoaded, setStateLoaded] = useState(false);
  const [revealed, setRevealed] = useState<number[]>([]);
  /** Which slot is holding while the light behind it climbs, or null for none. */
  const [peeking, setPeeking] = useState<number | null>(null);
  /**
   * The opening ceremony is playing.
   *
   * Set only by `tearOpen`, never by the resume path: coming back to a pack you
   * already tore should land you on the card you were looking at, not replay the
   * production. A payoff, not a toll.
   */
  const [opening, setOpening] = useState(false);
  // Readable from the day-tick interval, whose closure cannot see the state.
  const openingRef = useRef(false);
  /**
   * A ceremony ran on this screen, so the stand is mounting out of a deck rather
   * than out of nothing. Survives `opening` going false, which is the whole point
   * — it is read on the render *after* the ceremony ends.
   */
  const ceremonyRanRef = useRef(false);
  /**
   * Where the ceremony left its deck, for the stand to pick up.
   *
   * Not a stage. `packStage` still steps straight from "opening" to "revealing";
   * by the time this is set the stand genuinely owns the screen and is simply
   * still arriving. Null for all but a few hundred milliseconds a day, and null
   * outright for a skip or under reduced motion.
   */
  const [entering, setEntering] = useState<PackHandoff | null>(null);
  // Which card is on the stand. Advanced only by the user: revealing a card does
  // not move it on, because a card you have not looked at yet is not a card you
  // are finished with.
  const [cursor, setCursor] = useState(0);
  /** The same, for a reveal still finishing after somebody has stepped on. */
  const cursorRef = useRef(cursor);
  useEffect(() => {
    cursorRef.current = cursor;
  }, [cursor]);

  const me = useMemberSession();
  const qc = useQueryClient();
  const open = useServerFn(openPack);
  const adopt = useServerFn(adoptCollection);
  const pullCounts = useCardPullCounts(event?.id ?? null);
  // A guest gets an identity minted for them the moment they land here, so the
  // pack is theirs rather than a locked wrapper. Only for the unclaimed — a
  // member already has one.
  const guestSession = useEnsureGuestSession(true);
  const online = useIsOnline();
  const actor = useSecretActor();
  const quiet = useQuietStage(actor, event?.id ?? null);
  const streakQuery = useStreakStatus(actor);
  const status = usePackStatus(actor);
  const mySecrets = useMySecrets(actor);
  // Every copy the vault holds right now, for the receipt and the question before a sale. Not
  // `mine.collection`: its count has a floor pinned to the deal's at every reveal.
  // Asked again on every visit: a second phone may have traded one of them away, and nothing
  // tells this screen.
  const mySpares = useTradeSpares(me?.participantId, me?.participantId, 0);

  /**
   * The request in flight, or the one that failed and is waiting on a retry.
   *
   * State rather than a call from `tearOpen`, and for the same reason the old
   * secret pull was an effect: the commonest first-timer path is a guest who
   * tears the pack, hits the claim gate, goes to /claim and comes back to the
   * same already-torn pack, where `tearOpen` will never run again. A resume
   * asks too — a secret's art is signed and expires, and only the server has
   * fresh URLs for it.
   */
  const [openRequest, setOpenRequest] = useState<OpenRequest | null>(null);
  const [openState, setOpenState] = useState<"idle" | "pending" | "failed" | "unavailable">("idle");
  /** Which request has been sent, so a re-render cannot send it twice. */
  const openFiredRef = useRef<string | null>(null);
  /** The slot ids the stored row named, for a resume to check the answer against. */
  const storedIdsRef = useRef<string[]>([]);
  /**
   * A guest's collection as it stood when the pack was dealt, by card id.
   *
   * The server answers "held before" for a member off its own ledger and says
   * nothing for a guest, whose collection lives on this phone. Snapshotted at
   * the deal and persisted on the row's slots, so the ribbon reads the same on
   * every load rather than counting a card the reveal has just written.
   */
  const [localBefore, setLocalBefore] = useState<Record<string, LocalBefore>>({});
  /** The name of the pack on screen as the stored row has it. Null on an ordinary day. */
  const [keptTitle, setKeptTitle] = useState<string | null>(null);
  /**
   * Slots whose set-complete ceremony is still owed.
   *
   * Parked rather than fired on arrival because the order is the whole point:
   * you see WHICH card it was, and only then find out it was the last one. Fired
   * at the end of `revealAt`. A ref beside the state because `revealAt` is a
   * plain function re-made every render — reached through a stale closure it
   * would swallow the one ceremony this feature exists for — and state because
   * the save effect has to persist it across the reload that used to lose it.
   */
  const pendingCompletionsRef = useRef<number[]>([]);
  const [pendingCompletions, setPendingCompletions] = useState<number[]>([]);
  /**
   * Owed completions whose time has come, waiting for an empty screen.
   *
   * Two ways in. A card that has just been turned joins once its beat is over.
   * And a resume: the debt above is only dropped once the ceremony has actually
   * played, so a reload inside that beat comes back with a card that is face-up
   * and still owed, and `revealAt` turns such an index away at its first line.
   * The trophy is no safety net either, marked celebrated at deal time so the
   * global host stays out of the way of this screen's own ceremony.
   *
   * A queue, because one pack can finish two sets. The second used to be put
   * straight on the screen, over the first, which nobody then ever saw.
   */
  const [dueCompletions, setDueCompletions] = useState<number[]>([]);
  const [completion, setCompletion] = useState<CompletedCollection | null>(null);
  /**
   * A ceremony is running.
   *
   * Also the re-entrancy latch. A card holds while the light behind it climbs,
   * up to two seconds of it, and for all of that time it is still face-down and
   * still answering taps — so a second tap used to start a whole second ceremony
   * on the same card: two holds, two chimes, two confetti bursts, two writes into
   * the collection, and the index pushed into `revealed` twice.
   */
  const revealingRef = useRef(false);
  /**
   * The same latch, where the UI can see it.
   *
   * A ref alone is invisible to render, so the stand went on offering a tap this
   * would discard. Its two siblings already do this — `autoRef`/`autoRunning`
   * below, and `claimingRef`/`setClaiming` in use-milestone-claim — and this was
   * the only one of the three without a mirror.
   */
  const [revealing, setRevealing] = useState(false);
  /**
   * The revealed indices, readable synchronously.
   *
   * `revealAt` guarded on the `revealed` *state*, which a second call in the
   * same tick — or during a hold — cannot see yet.
   */
  const revealedRef = useRef<number[]>([]);
  /** The screen has been left. A reveal outlives it, so its card is still recorded. */
  const goneRef = useRef(false);
  useEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
    };
  }, []);
  /** The pack on screen, for a run that may outlive it. */
  const packRef = useRef(slots);
  useEffect(() => {
    packRef.current = slots;
  }, [slots]);
  /** When the stand was last sent the next card, which then has to get there. */
  const steppedAtRef = useRef(-Infinity);
  /** When the last card that was turned lay there with its own celebration over. */
  const settledAtRef = useRef(-Infinity);
  /** Set while "Reveal all" owns the sequence, so nothing else can drive it. */
  const autoRef = useRef(false);
  const [autoRunning, setAutoRunning] = useState(false);
  /** The stand sent this pack to its recap, rather than a reload finding it finished. */
  const [finishedHere, setFinishedHere] = useState(false);

  // The pack's day is the league's — see `leagueDay`. The server's answer, when
  // it has one, wins over this phone's idea of it.
  const [dayKey, setDayKey] = useState(leagueDay);
  // Null until the browser has answered. Nothing is dealt against a half-known
  // identity, or a claimed member would flash a device-seeded pack first.
  const identity = usePackIdentity();

  /**
   * The pack on screen was dealt to a guest and carried across by a claim.
   *
   * Read by the reveal, which files the cards the claim's adoption never saw,
   * and by nothing else. A ref rather than state: it is read from inside a
   * function keyed on other things, and nothing renders it.
   */
  const carriedFromRef = useRef<string | null>(null);
  /**
   * Which of the carried pack's cards the claim's adoption already filed.
   *
   * Never assume the whole pack: `collectCard` runs inside the reveal, so a guest
   * who claims with cards still face-down has those in no snapshot and adoption
   * never heard about them. The reveal files exactly the rest, one by one.
   */
  const carriedAdoptedRef = useRef<string[]>([]);
  /**
   * The identity `slots` were actually dealt to.
   *
   * `identity` moves under a pack that is already on screen — a claim in another
   * tab, the 90-day token expiring on the hourly tick — and the resume load that
   * re-seals is always a beat behind it, because it is asynchronous and the
   * effects keyed on the new identity are not. For that beat the cards in hand
   * belong to somebody else, and the save effect below would file them under
   * whoever the phone is now.
   */
  const dealtForRef = useRef<string | null>(null);
  /**
   * The league day `slots` were dealt on.
   *
   * `dayKey` moves on the day tick, a render before the resume load can answer
   * with the new day's row — so for that render the cards in hand are
   * yesterday's while everything keyed on the day says today, and saving them
   * then would rewrite the row to claim yesterday's cards are today's pack.
   */
  const dealtOnRef = useRef<string | null>(null);
  /**
   * A claim in another tab is carrying this pack across right now.
   *
   * Read by `tearOpen`, which must not deal a replacement over a pack that is
   * about to arrive under this identity.
   */
  const awaitingCarryRef = useRef(false);
  /** When this tab stops waiting for that carry. Fixed once, so a re-run cannot push it out. */
  const carryDeadlineRef = useRef<number | null>(null);
  /**
   * Re-run the resume load without waiting for `dayKey` or `identity` to move.
   *
   * Two things need that. Another tab tearing the pack, which reaches this one
   * as a `storage` event and nothing else; and an identity change that arrived
   * while a card was mid-flip, which is deferred below rather than acted on.
   */
  const [resumeNonce, setResumeNonce] = useState(0);
  /**
   * A resume the guard below has held back, waiting for the screen to be still.
   *
   * The day tick refuses to re-seal a pack under somebody's thumb; this effect
   * had no such guard, so any identity flip mid-reveal nulled the pack and the
   * cards vanished under their finger. Reachable from a claim in another tab,
   * the 90-day token expiring on the hourly tick, and this screen's own
   * `clearMemberToken()` when the deal answers "Claim your player first".
   */
  const resumeDeferredRef = useRef(false);

  /**
   * Act on a deferred identity change, now that nothing is in the air.
   *
   * Called from every `finally` that hands `revealingRef` back and from the
   * ceremony's own close — those are the places the guard above can stop being
   * true, and a deferral that outlives all of them is a pack that never
   * re-seals.
   */
  const releaseDeferredResume = useCallback(() => {
    if (!resumeDeferredRef.current) return;
    resumeDeferredRef.current = false;
    setResumeNonce((n) => n + 1);
  }, []);

  /** Everything a fresh wrapper starts from, and everything a re-seal clears. */
  const resetPack = useCallback(() => {
    setSlots(null);
    setOpenRequest(null);
    setOpenState("idle");
    openFiredRef.current = null;
    revealedRef.current = [];
    setRevealed([]);
    setCursor(0);
    setFinishedHere(false);
    setPeeking(null);
    setLocalBefore({});
    setKeptTitle(null);
    pendingCompletionsRef.current = [];
    setPendingCompletions([]);
    setDueCompletions([]);
    carriedFromRef.current = null;
    carriedAdoptedRef.current = [];
    dealtForRef.current = null;
    dealtOnRef.current = null;
  }, []);

  // One pack a day, so a return visit resumes rather than deals. Yesterday's row
  // is simply ignored — the next tear overwrites it.
  useEffect(() => {
    // Wait for the browser to answer who this pack is for. usePackIdentity
    // returns null for one render on every mount while it reads localStorage,
    // and running the load then would compare a stored `d:xxx` against `null`,
    // decide the pack isn't mine, and clear it — briefly rendering a tearable
    // sealed pack that a fast tap can deal straight over the saved one.
    if (identity == null) return;
    // The day tick's guard, which this effect went without. Deferred rather than
    // dropped: whoever the pack now belongs to, the cards already on the stand
    // finish their reveal first and the re-seal happens after.
    if (revealingRef.current || openingRef.current) {
      resumeDeferredRef.current = true;
      return;
    }
    let cancelled = false;
    let graceTimer: number | undefined;
    // Cleared first so the rollover below cannot write today's key over
    // yesterday's cards in the window before this resolves.
    setStateLoaded(false);
    // eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it
    loadPackState().then((s) => {
      if (cancelled) return;
      // A claim in another tab is carrying this pack across right now.
      //
      // `setMemberToken` flips this tab's identity the instant the token is
      // written, which is a whole network round trip before the carry rewrites
      // the row. Re-sealing in that window takes the cards off the screen and
      // lets a fast tap deal a second pack over the one being carried. So an
      // upgrade from THIS DEVICE's own guest identity waits: the pack stays
      // exactly where it is, nothing is saved under the new name (the save
      // effect checks `dealtForRef`), and the carry's own write to the mirror
      // brings us back here with the row it expects.
      const device = deviceId();
      const carrying =
        !!s &&
        s.dayKey === dayKey &&
        !!device &&
        s.identity === deviceIdentity(device) &&
        isMemberIdentity(identity);
      if (carrying) {
        carryDeadlineRef.current ??= Date.now() + CARRY_GRACE_MS;
        const left = carryDeadlineRef.current - Date.now();
        if (left > 0) {
          awaitingCarryRef.current = true;
          graceTimer = window.setTimeout(() => setResumeNonce((n) => n + 1), left);
          setStateLoaded(true);
          return;
        }
      }
      awaitingCarryRef.current = false;
      // A stored row without an identity predates per-person packs; treat it
      // as a match. A row without `cards` was written before the server dealt
      // packs, and is not today's pack: the server either resumes today's or
      // deals it, and either way the row is rewritten.
      const mine = s?.identity == null || s.identity === identity;
      if (s && s.dayKey === dayKey && mine && s.cards && s.cards.length > 0) {
        revealedRef.current = s.revealed;
        setRevealed(s.revealed);
        // Whatever this screen saw finished, it is only being put back now. Nothing to cheer at.
        setFinishedHere(false);
        // Come back to the card you were on, not to the start.
        setCursor(s.cursor ?? s.revealed.length);
        carriedFromRef.current = s.carriedFrom ?? null;
        carriedAdoptedRef.current = s.carriedAdopted ?? [];
        dealtForRef.current = s.identity ?? identity;
        dealtOnRef.current = s.dayKey;
        const before: Record<string, LocalBefore> = {};
        for (const c of s.cards) {
          if (c.heldBefore != null) {
            before[c.id] = { heldBefore: c.heldBefore, editionBefore: c.editionBefore ?? null };
          }
        }
        setLocalBefore(before);
        setKeptTitle(s.title ?? null);
        storedIdsRef.current = s.cards.map((c) => c.id);
        pendingCompletionsRef.current = s.pendingCompletions ?? [];
        setPendingCompletions(s.pendingCompletions ?? []);
        // The cards themselves come from the server: a secret's art is signed
        // and expires, and only the server has fresh URLs. The row's slots are
        // what the answer is checked against.
        setSlots(null);
        setOpenState("pending");
        openFiredRef.current = null;
        setOpenRequest({ kind: "resume", nonce: 0 });
      } else {
        resetPack();
        // The stored row is not this person's pack for today, so neither is the
        // mirror. This is the only place a mirror that outlived its row is ever
        // cleaned up — which is why one that somehow survives can cost at most a
        // single refused tap rather than the day's pack.
        clearPackDealt(dayKey, identity);
      }
      setStateLoaded(true);
    });
    return () => {
      cancelled = true;
      if (graceTimer) window.clearTimeout(graceTimer);
    };
  }, [dayKey, identity, resumeNonce, resetPack]);

  // A different identity waits its own grace, not the leftovers of the last one's.
  useEffect(() => {
    carryDeadlineRef.current = null;
    awaitingCarryRef.current = false;
  }, [identity]);

  // Another tab tore the pack. IndexedDB says nothing across tabs, so the mirror
  // beside it is the only signal this one gets — and without it a tab left on a
  // sealed wrapper stayed sealed, then asked for the same pack over the other
  // tab's reveal progress when somebody eventually tapped it.
  usePackSignals({
    dealtElsewhere: () => setResumeNonce((n) => n + 1),
    // And a carry in THIS tab, which `storage` never reports — a sign-in runs
    // `useAccountSync` right here, so the pack the hold below is waiting for can
    // arrive without a single cross-tab event. Gated on the hold rather than
    // listened to always: this fires on every write to the pack row, and outside
    // the hold that is our own save on every card turned.
    changedHere: () => {
      if (awaitingCarryRef.current) setResumeNonce((n) => n + 1);
    },
  });

  const serverDay = status.data?.day;
  // A tab left open past midnight used to sit on yesterday's pack forever.
  // Polled rather than scheduled, because a phone suspends timers the moment the
  // screen goes dark.
  useEffect(() => {
    function check() {
      // Never re-seal a pack under somebody's thumb. Eating a card mid-reveal is
      // a far worse bug than the stale tab this is fixing — and the same goes for
      // pulling the pack out from under the opening ceremony, which is three
      // cards in the air rather than one on a stand.
      if (revealingRef.current || openingRef.current) return;
      const phone = leagueDay();
      // The server's day is the one a pack is keyed on, so it counts from the moment it is known,
      // also on a phone whose clock is wrong. This phone's own midnight is only the reason to ask
      // again. Turning the day on its say-so put yesterday's pack back up until the answer came.
      if (serverDay && serverDay < phone) {
        void qc.invalidateQueries({ queryKey: packStatusKey(actor) });
      }
      setDayKey(serverDay ?? phone);
    }
    check();
    const id = setInterval(check, DAY_TICK_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, [qc, actor, serverDay]);

  const torn = slots != null || openRequest != null;
  const reduced = usePrefersReducedMotion();

  /**
   * Whether the wrapper can be torn right now.
   *
   * The server has to know the day (so the row is keyed right), the guest
   * session has to exist (so there is somebody to deal to), the bundle has to
   * have answered (so the cards dealt can be drawn), and the collection has to
   * be reconciled (so a guest's "held before" snapshot is honest). The
   * Collected counter's dash is what says the last of those out loud.
   *
   * NOT the roster having anybody on it. The server deals from the secrets
   * alone when the event has no roster yet, and a gate here would keep a pack
   * the server is willing to deal from ever being asked for.
   */
  // What the server says of today's pack while none is torn here: one it opened for another
  // phone comes out again, and a day with nothing to deal must not get as far as a ceremony.
  const today = packStep({
    progress: { state: "sealed", left: 0 },
    status: status.data,
    asking: false,
    today: dayKey,
  });
  // A special pack that is not ready yet: nothing to tear either, but it comes by itself.
  const early = today.kind === "early";
  const nothingIn = !torn && (today.kind === "none" || early);
  // Yesterday's answer can still be in hand just after midnight, and a special day is one day.
  const todays = todaysStatus(status.data, dayKey);
  const packSize = todays?.packSize ?? PACK_SIZE;
  const opensAt = early ? today.opensAt : null;
  // Of this very day and no other: a pack still being looked at over midnight is not the next
  // one, and the next one's name is not to be read off it.
  const said = status.data?.day === dayKey ? status.data.title : null;
  const issue = useMemo(
    () => ({ day: dayKey, title: said ?? keptTitle }),
    [dayKey, said, keptTitle],
  );
  const head = sealedHead(today, todays);
  // Midnight has been here, and the server is just being asked about it. Torn now, the new day's
  // cards would be kept as yesterday's and sealed again halfway through.
  const turning = status.isFetching && !!serverDay && serverDay < leagueDay();
  const canTear =
    !torn &&
    !nothingIn &&
    !turning &&
    !!identity &&
    !!actor &&
    !!status.data &&
    !!bundle &&
    collectionLoaded;
  /**
   * Why it cannot, once that is more than a matter of time.
   *
   * Offline is asked first and holds back a pack that could be torn: the deal has to reach
   * the server, and a whole ceremony with "No signal" at the end of it is worse than a
   * sentence before it. Nothing to press for that one, since it ends by itself.
   */
  const hold = ((): PackHold | null => {
    if (!online) return { says: "No signal. Your pack will wait for you." };
    // Between combines, which is an answer and not a wait.
    if (!event && !eventLoading) return { says: "No pack to open right now." };
    // The words over the pack say when, and it opens by itself: nothing to press for that.
    if (opensAt) return { says: "Not long now." };
    if (nothingIn) {
      return {
        says: early
          ? "It checks once a minute."
          : "Nothing is in the packs right now. Look again tomorrow.",
        retry: () => void status.refetch(),
      };
    }
    const retry = guestSession.failed
      ? guestSession.retry
      : status.isError
        ? () => void status.refetch()
        : null;
    return retry && !canTear
      ? { says: "Couldn't fetch your pack. It's still yours.", retry }
      : null;
  })();

  /**
   * Tear today's pack. Answers whether it did.
   *
   * The false case is the beat on arrival where the server has not answered the
   * status or the collection is not reconciled yet: the wrapper is simply not
   * tearable for that beat. The ceremony has to hear about it, or it plays a
   * full production over a pack that was never dealt.
   */
  const tearOpen = useCallback((): boolean => {
    if (!canTear || !identity) return false;
    // A pack of this device's is on its way over from a claim in another tab.
    // Dealing now would put a second one on top of it. The resume load comes back
    // on its own when the carry lands, or when it gives up waiting.
    if (awaitingCarryRef.current) return false;
    // Another tab already tore this pack. `slots` above only knows about this
    // one, and IndexedDB fires no cross-tab event — so without the mirror a
    // second tab asked for the same pack and wrote `revealed: []` and `cursor: 0`
    // over the first tab's progress. Refused rather than merged, and the resume
    // load is nudged so this tab picks the other's row up instead of sitting sealed.
    if (packDealtElsewhere(dayKey, identity)) {
      setResumeNonce((n) => n + 1);
      return false;
    }
    // Asked for at the moment the rip commits rather than when the ceremony
    // ends, so the round trip gets the ceremony's whole run as a head start.
    revealedRef.current = [];
    setRevealed([]);
    setCursor(0);
    carriedFromRef.current = null;
    carriedAdoptedRef.current = [];
    dealtForRef.current = identity;
    dealtOnRef.current = dayKey;
    // By the time it is turned over the status can be the next day's, which does not know it.
    setKeptTitle(said ?? null);
    pendingCompletionsRef.current = [];
    setPendingCompletions([]);
    setDueCompletions([]);
    setOpenState("pending");
    openFiredRef.current = null;
    setOpenRequest({ kind: "tear", nonce: 0 });
    // The ceremony is the only thing the preference silences. Everything above is
    // the pack actually opening and happens either way.
    openingRef.current = !reduced;
    ceremonyRanRef.current = !reduced;
    setOpening(!reduced);
    playTear();
    return true;
  }, [canTear, identity, dayKey, said, reduced]);

  const closeCeremony = useCallback(
    (from: PackHandoff | null) => {
      openingRef.current = false;
      setEntering(from);
      setOpening(false);
      // One of the moments the resume guard stops holding. Three cards in the
      // air is the worst thing to re-seal under, so an identity that changed
      // during the ceremony has been waiting for exactly this.
      releaseDeferredResume();
    },
    [releaseDeferredResume],
  );

  // The actor behind a request is live — a phone can change hands while one is
  // in the air. The middleware reads whatever token localStorage holds at send
  // time, so a late answer is checked against who the phone is now before it is
  // shown.
  const actorRef = useRef(actor);
  useEffect(() => {
    actorRef.current = actor;
  });
  // Read by the open effect after its await, where its own closure is stale.
  const collectedRef = useRef(collected);
  useEffect(() => {
    collectedRef.current = collected;
  }, [collected]);
  const revealedForRef = useRef(revealed);
  useEffect(() => {
    revealedForRef.current = revealed;
  }, [revealed]);
  // The two query keys the answer refreshes, read through refs so that neither
  // arriving mid-request re-runs the effect below — its cleanup cancels the
  // request in flight, and the latch would then refuse to send it again.
  const eventIdRef = useRef(event?.id);
  const participantIdRef = useRef(me?.participantId);
  useEffect(() => {
    eventIdRef.current = event?.id;
    participantIdRef.current = me?.participantId;
  });

  /**
   * Ask the server for today's pack.
   *
   * Fired on a tear and on a resume, once per request. Idempotent server-side:
   * the same league day answers the same three cards, so a retry after a lost
   * response, a second phone and a reload all land on one pack.
   */
  useEffect(() => {
    if (!openRequest || !actor || !identity) return;
    const key = `${actor}:${dayKey}:${openRequest.kind}:${openRequest.nonce}`;
    if (openFiredRef.current === key) return;
    openFiredRef.current = key;
    setOpenState("pending");
    const sentAs = actor;
    const sentOn = dayKey;
    const kind = openRequest.kind;
    // The pack this answer is for can be re-sealed before it lands: the day
    // tick and a deferred resume both reset everything, and a stale answer
    // applied on top put yesterday's cards back on a stand that had moved on.
    // Both halves are needed — the cleanup catches the request being replaced,
    // the day catches a reset that left the request alone.
    let cancelled = false;

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      // The row may still land server-side. That is fine: the retry re-reads
      // the day's pack rather than dealing a new one, so nothing is lost.
      setOpenState("failed");
    }, OPEN_TIMEOUT_MS);

    // eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it
    const deal = async () => {
      try {
        const res = await open();
        settled = true;
        // The phone can have changed hands during the request, and this pack
        // belongs to the actor that asked for it — and to the day it was asked on.
        if (cancelled || actorRef.current !== sentAs || dealtOnRef.current !== sentOn) return;
        if (!res.ok) {
          // The status first: it says whether this is a day with nothing in it, or a special
          // pack torn in the minute before it is ready, on a phone that had not heard.
          await qc.invalidateQueries({ queryKey: packStatusKey(sentAs) });
          if (actorRef.current !== sentAs || dealtOnRef.current !== sentOn) return;
          setSlots([]);
          setOpenState("unavailable");
          return;
        }
        // A resumed row that does not describe this pack — a deal the phone
        // recorded that the server never kept, which should be impossible — is
        // progress over cards that are not on screen. Started over rather than
        // trusted.
        if (kind === "resume") {
          const stored = storedIdsRef.current;
          const answered = res.cards.map((c) => c.id);
          if (stored.length !== answered.length || stored.some((id, i) => id !== answered[i])) {
            revealedRef.current = [];
            setRevealed([]);
            setCursor(0);
            pendingCompletionsRef.current = [];
          }
        }
        // A guest's collection is the phone's. Snapshotted now, on the fresh
        // deal, and never from the live collection afterwards — the reveal
        // writes into it, and a snapshot taken then would count this pull.
        if (kind === "tear") {
          const before: Record<string, LocalBefore> = {};
          for (const slot of res.cards) {
            if (slot.kind === "roster" && slot.heldBefore == null) {
              const held = collectedRef.current[slot.id];
              before[slot.id] = { heldBefore: held?.count ?? 0, editionBefore: held?.edition ?? null }; // prettier-ignore
            }
          }
          setLocalBefore(before);
        }
        // The set(s) this pack finished, owed to the reveal of the card that
        // did it. On a resume the row says which are still owed; a row from
        // before the field existed owes every one not yet turned.
        const owed =
          kind === "tear"
            ? res.cards.flatMap((c, i) => (c.kind === "secret" && c.completedCollection ? [i] : []))
            : pendingCompletionsRef.current.length > 0
              ? pendingCompletionsRef.current
              : res.cards.flatMap(
                  (c, i) =>
                  c.kind === "secret" && c.completedCollection && !revealedForRef.current.includes(i) ? [i] : [], // prettier-ignore
                );
        pendingCompletionsRef.current = owed;
        setPendingCompletions(owed);
        // Anything owed over a card that is already face-up is a ceremony a
        // reload caught mid-beat — see `dueCompletions`. Empty on a tear,
        // where nothing has been turned yet, and empty on a resume the mismatch
        // branch above started over.
        setDueCompletions(owed.filter((i) => revealedRef.current.includes(i)));
        if (kind === "tear") {
          // Claimed HERE rather than when the ceremony fires, because the fire
          // is a beat behind the card and the refetch below is not. Left until
          // then, the global host would see an uncelebrated trophy first and
          // play a second ceremony over the top of this one. A guest is marked
          // under the identity they actually have; `carryTrophySeen` translates
          // the key at claim time.
          const keys = res.cards.flatMap((c) =>
            c.kind === "secret" && c.completedCollection
              ? [trophyKey(participantIdRef.current ?? identity, c.completedCollection.collection)]
              : [],
          );
          if (keys.length > 0) markTrophiesCelebrated(keys);
        }
        setSlots(res.cards);
        // The server's own day and not the one it was asked on: a pack asked for at 11:59 can be
        // the next day's by the time it is dealt, and the copies are filed under that one.
        setDealt({
          day: res.day,
          at: Date.now(),
          actor: sentAs,
          sentOn,
          carried: Boolean(carriedFromRef.current),
        });
        setOpenState("idle");
        await Promise.all([
          qc.invalidateQueries({ queryKey: packStatusKey(sentAs) }),
          // This and the Trading Post's list are what the receipt goes by. One still on its way
          // from before the deal would not know these cards and call them gone.
          readAfresh(qc, mySecretsKey(sentAs)),
          // The pack open is what advances the streak, for a guest as much as
          // for a member.
          qc.invalidateQueries({ queryKey: streakStatusKey(sentAs) }),
          qc.invalidateQueries({ queryKey: cardPullCountsKey(eventIdRef.current) }),
          qc.invalidateQueries({ queryKey: collectionTrophiesKey() }),
          // Only a member has card rows to recount; a guest's slots went nowhere.
          ...(participantIdRef.current
            ? [
                qc.invalidateQueries({
                  queryKey: myCardStatsKey(eventIdRef.current, participantIdRef.current),
                }),
                // Both spares lists — the Shop and market read one key, the
                // Trading Post the other. Today's pull is a spare the moment it
                // lands, and a list cached before the pack would not have it.
                qc.invalidateQueries({ queryKey: dustSparesKey(participantIdRef.current) }),
                readAfresh(qc, tradeSparesKey(participantIdRef.current)),
              ]
            : []),
        ]);
      } catch (e) {
        settled = true;
        if (cancelled || actorRef.current !== sentAs) return;
        // The only place this app matches on an error string, justified because
        // the messages in require-auth.server.ts are explicitly contractual. A
        // token the server rejects is a token worth dropping, so the gate shows
        // instead of a retry that can never work.
        //
        // The request goes first. Dropping the token flips `actor`, which this
        // effect depends on, and the latch key carries the actor — so a request
        // still standing re-ran the effect straight past the latch and asked
        // again as the guest, unasked, able to spend the day's pack on a guest
        // deal. With no request the pack re-seals, which is what shows the gate.
        if (e instanceof Error && e.message.includes("Claim your player first")) {
          setOpenRequest(null);
          openFiredRef.current = null;
          clearMemberToken();
        }
        setOpenState("failed");
      } finally {
        clearTimeout(timer);
      }
    };
    deal();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [openRequest, actor, identity, dayKey, open, qc]);

  // A phone changing hands mid-party is a real thing in this league. The resume
  // effect re-seals for the new person; this drops the request that was theirs.
  useEffect(() => {
    openFiredRef.current = null;
  }, [actor]);

  const streak = streakQuery.data ?? null;
  // Shared with the vault, which can now cash a rung from home — see
  // use-milestone-claim.ts for why the latches are what they are, and
  // `waitingRewards` for the order. This screen keeps the claim as well as home
  // does: it is where the streak was just extended.
  const {
    waiting: rewards,
    claimable,
    claiming,
    claimError,
    milestoneReveal,
    claim: claimMilestone,
    dismiss: dismissMilestone,
  } = useMilestoneClaim(actor, streak);

  const sellSlot = usePackSell(actor, me?.participantId, event?.id);
  /**
   * What each slot has been sold for from the summary, by index. Local to this
   * visit, and that is enough: the pack replays the same slots all day, and a
   * copy that has gone answers "already gone" if it is offered again.
   */
  const [soldFor, setSoldFor] = useState<{ pack: string; by: Record<number, SoldSlot> }>({
    pack: "",
    by: {},
  });
  // Keyed on the pack it was said about, and read through that key during render
  // rather than cleared from an effect: tomorrow's pack in a tab nobody closed
  // must not inherit today's receipts, and a resume that hands back the same
  // slots in a fresh array must keep them.
  const packKey = (slots ?? [])
    .map((s) => (s.kind === "secret" ? (s.pullId ?? s.id) : s.id))
    .join();
  const sold = soldFor.pack === packKey ? soldFor.by : EMPTY_SOLD;
  const soldAwards = useMemo(
    () => Object.fromEntries(Object.entries(sold).map(([i, s]) => [i, s.awarded])),
    [sold],
  );

  const pricing = !!me?.participantId && dustLive(event);
  const mySecretCards = mySecrets.data?.cards;
  const mySparesData = mySpares.data;
  const standSlots = useMemo<StandSlot[]>(
    () =>
      buildStandSlots({
        slots,
        participants: bundle?.participants ?? [],
        rarities,
        localBefore,
        mySecrets: {
          data: mySecretCards,
          fetching: mySecrets.isFetching,
          errored: mySecrets.isError,
        },
        mySpares: {
          // One from before the pack was on this screen may not know of it yet.
          data: mySpares.dataUpdatedAt < dealt.at ? undefined : mySparesData,
          fetching: mySpares.isFetching,
          // Asked again after a failure it is being checked, not still unknown.
          errored: mySpares.isError && !mySpares.isFetching,
        },
        member: !!me?.participantId,
        outOfSeason: noEventComing,
        day: dealt.day,
        sold,
        pricing,
      }),
    [
      slots,
      bundle,
      rarities,
      localBefore,
      mySecretCards,
      mySecrets.isFetching,
      mySecrets.isError,
      mySparesData,
      mySpares.dataUpdatedAt,
      mySpares.isFetching,
      mySpares.isError,
      me?.participantId,
      noEventComing,
      dealt,
      pricing,
      sold,
    ],
  );

  const packFilm = usePackFilm({
    dealt: slots,
    slots: standSlots,
    cursor,
    revealed,
    onStand: !opening && entering === null,
    automatic: autoRunning,
    mine: mySecretCards,
    cards: cards.data,
  });
  const intros = useRecapIntros(
    standSlots,
    revealed,
    { mine: mySecretCards, cards: cards.data },
    packFilm.cue,
  );

  /** Writes a roster card into the collection, on the phone and where it has to be on the server. */
  function fileRosterCard(slot: PackRosterSlot, tier: Rarity["tier"]) {
    const edition = slot.edition ?? "standard";
    void collectCard(slot.id, tier, edition);
    // Optimistic, and held apart from the reconciled collection: a card the
    // server has not vouched for is exactly what the merge would prune, so
    // without this a guest's card would light up as they flipped it and then
    // vanish. Counted from the snapshot the pack was dealt against.
    const before = slot.heldBefore ?? localBefore[slot.id]?.heldBefore ?? 0;
    mine.markCollected(slot.id, tier, edition, before + 1);
    // A carried pack's card the claim's adoption never saw. The server
    // minted nothing for a guest, and this is the only thing that will ever
    // file it — protected by the unrecorded row until it lands, because the
    // merge deletes anything the server cannot vouch for.
    if (
      carriedFromRef.current &&
      me?.participantId &&
      !carriedAdoptedRef.current.includes(slot.id)
    ) {
      carriedAdoptedRef.current = [...carriedAdoptedRef.current, slot.id];
      void (async () => {
        await addUnrecorded({ dayKey, identity: identity ?? undefined, ids: [slot.id] });
        try {
          await adopt({ data: { eventParticipantIds: [slot.id] } });
          await qc.invalidateQueries({ queryKey: myCardStatsKey(event?.id, me.participantId) });
          await retireUnrecorded([slot.id]);
        } catch {
          /* the row keeps protecting it; the next claim adopts it */
        }
      })();
    }
  }

  // eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it
  async function revealAt(i: number, automatic = false) {
    // Both guards read refs, not state. A tap during a hold, and a second tap in
    // the same tick as the first, are the two ways this used to run twice over
    // one card — and neither is visible in `revealed` yet.
    if (revealingRef.current || revealedRef.current.includes(i)) return;
    const stand = standSlots[i];
    if (!stand) return;
    const { slot, rarity, outcome } = stand;
    const isSecret = slot.kind === "secret";

    if (!automatic) packFilm.tap(slot.id);
    revealingRef.current = true;
    setRevealing(true);
    try {
      // Hold while the light behind the card climbs to what the card is. The
      // pause is the whole trick — and a duplicate secret you have seen three
      // times does not need the full production, nor a roster card no better than
      // yours. Unless its film is about to rise out of that light. The stand plays the climb;
      // with reduced motion it draws none, so there would be nothing to wait for.
      const reduce = prefersReducedMotionNow();
      const skipHold =
        outcome === "duplicate" &&
        !(packFilm.film.expected && !automatic) &&
        (!isSecret || (status.data?.secretsOwned ?? 0) > DUPE_CEREMONY_LIMIT);
      const ladder = skipHold || reduce ? null : ladderFor(slot, outcome);
      if (ladder) {
        setPeeking(i);
        await wait(ladder.ms);
      }

      const turn = () => {
        setPeeking(null);
        revealedRef.current = [...revealedRef.current, i];
        setRevealed(revealedRef.current);
        if (goneRef.current) void saveTurnFromAway(dayKey, identity, i);
        // With the turn and not after it. The row says this card has been turned, so a phone
        // that dies during its film would never file it again.
        if (slot.kind === "roster") fileRosterCard(slot, rarity.tier);
      };
      // The film goes where the turn would have been, and the card counts as turned from
      // its first frame: somebody who leaves in the middle has seen it. The stand hears of
      // it once the film is over. See usePackFilm.
      const filmed = await packFilm.film.play({ onStart: turn });
      if (!filmed) turn();
      // A film that ran to its end has only just finished on music of its own.
      if (!filmed || (filmed === "cut" && !goneRef.current)) {
        // Not a tier: a secret's rarity carries tier "base" so it satisfies the
        // type, and nothing may branch on that. The chime is named explicitly.
        // An upgrade gets the fresh chime: the level is the news.
        const secretChime = outcome === "duplicate" ? SECRET_DUPE_CHIME : SECRET_CHIME;
        // The finish's own cue is deliberately not fired here. It belongs to the
        // beat *after* the card lands, and PackStand fires it on the frame the
        // metal comes up.
        playReveal(isSecret ? secretChime : rarity.tier);
      }

      // The face has to be there before anything celebrates it, and before
      // "Reveal all" moves on from it. After a film it is there already.
      if (!reduce && !filmed) await wait(flipMsFor(isSecret) * FACE_LANDS_AT + BEAT_MS);
      // The confetti is drawn over whatever screen is up, and this card is not on it.
      if (goneRef.current) return;

      // Which burst, if any: the tier's own for a champion or a good finish, the
      // framed shot for a new secret, the lift for a rung climbed. None for a card
      // already stepped past, or it would go off over the next one, still face down.
      // And none for one whose film has thrown its own.
      const burst =
        cursorRef.current === i && filmed !== "feted"
          ? celebrationFor({ slot, outcome, tier: rarity.tier })
          : "quiet";
      if (burst === "tier") {
        await celebrate(rarity, slot.kind === "roster" ? (slot.edition ?? "standard") : "standard");
      } else if (burst === "secret") {
        await celebrateSecret(rarity);
      } else if (burst === "upgrade") {
        const rung = upgradeLabel(slot);
        const accent =
          rung?.accent ??
          (isSecret ? secretTierStyle(slot.card.tier).accent : editionStyle("standard").accent);
        await celebrateUpgrade(accent);
      }

      // And only now, once the card has been seen and its own burst has run:
      // "that was the last one". Two celebrations on top of each other is one
      // celebration nobody can read.
      if (isSecret && slot.completedCollection && pendingCompletionsRef.current.includes(i)) {
        await wait(COMPLETION_BEAT_MS);
        // Still owed until it has actually played, which the effect below sees to: a
        // reload during the beat above would otherwise lose the ceremony.
        setDueCompletions((due) => [...due, i]);
      }
    } finally {
      revealingRef.current = false;
      settledAtRef.current = performance.now();
      setRevealing(false);
      releaseDeferredResume();
    }
  }

  // Written on every step rather than only on tear, so a phone that loses the tab
  // mid-reveal comes back to the cards it had already flipped.
  useEffect(() => {
    if (!slots || slots.length === 0 || !stateLoaded) return;
    // Never write this pack under an identity it was not dealt to. `identity`
    // moves a whole render before the resume load can answer — a claim in another
    // tab is the case — and `stateLoaded` is still true on that render, because
    // the resume effect's `setStateLoaded(false)` lands with the next one.
    //
    // The day is the same argument. `dayKey` moves on the tick a render before
    // the load can answer, and writing then rewrites the row to claim yesterday's
    // cards are today's pack — which the next resume believes.
    if (dealtForRef.current !== identity || dealtOnRef.current !== dayKey) return;
    void savePackState({
      dayKey,
      title: issue.title ?? undefined,
      // The roster ids alone, in lockstep with `cards`: `carriedAdopted` and the
      // unrecorded row name roster ids, and the e2e suite reads this field.
      ids: slots.filter((s) => s.kind === "roster").map((s) => s.id),
      cards: slots.map((s) => slotRef(s, localBefore[s.id])),
      revealed,
      identity: identity ?? undefined,
      cursor,
      // Both survive the reload for the same reason the reveal progress does:
      // whoever loads this row next has to know the pack was carried, and that a
      // ceremony is still owed.
      carriedFrom: carriedFromRef.current ?? undefined,
      carriedAdopted: carriedFromRef.current ? [...carriedAdoptedRef.current] : undefined,
      pendingCompletions: pendingCompletions.length > 0 ? pendingCompletions : undefined,
    });
  }, [
    slots,
    dayKey,
    issue.title,
    revealed,
    stateLoaded,
    identity,
    cursor,
    pendingCompletions,
    localBefore,
  ]);

  /**
   * Play the ceremonies that are due.
   *
   * Keyed on `dueCompletions` and NOT on `pendingCompletions ∩ revealed`, which
   * holds for the whole of COMPLETION_BEAT_MS: an effect watching that would fire
   * the set closing on the render the card turns — over the top of the card,
   * which is the one thing the beat exists to prevent.
   *
   * No beat in here. A card just turned has had its own, and one a reload caught
   * mid-beat was turned last session.
   *
   * One at a time, waiting on an empty screen, because a pack really can close
   * two sets and `completion` renders one. The debt is dropped as each is
   * played, so the row stops owing it.
   */
  useEffect(() => {
    if (completion || dueCompletions.length === 0 || !slots) return;
    const [i, ...rest] = dueCompletions;
    setDueCompletions(rest);
    pendingCompletionsRef.current = pendingCompletionsRef.current.filter((n) => n !== i);
    setPendingCompletions(pendingCompletionsRef.current);
    const slot = i === undefined ? undefined : slots[i];
    if (slot?.kind === "secret" && slot.completedCollection)
      setCompletion(slot.completedCollection);
  }, [completion, dueCompletions, slots]);

  const stage = packStage({
    torn,
    opening,
    packSize: slots?.length ?? PACK_SIZE,
    cursor,
  });

  const waitedRef = useRef(false);
  // The pack this page was waiting for is ready, once any ceremony on it is over. Below the effect
  // that asks for a pack: reset ahead of it, in one and the same render, it would ask again.
  useEffect(() => {
    if (early) waitedRef.current = true;
    if (early || opening || !waitedRef.current) return;
    waitedRef.current = false;
    // Torn a minute early, it had nothing in it and was never spent, so it is sealed again. Only
    // after a wait: a refusal nobody can explain has to be seen, not sealed over.
    if (openState === "unavailable") resetPack();
  }, [early, opening, openState, resetPack]);

  const ready = status.data != null && !early;
  // A launch brings a new card back, which the first phone to ask puts in place for everybody, and
  // introductions for cards that were always there. Left to their own timers those are up to 45
  // minutes and three hours away, so they are asked for with every pack that can be opened: after
  // a wait, on a new day, and on arriving here. A phone that slept past the launch saw no wait.
  // Afresh, over a request that is on its way: that one may have left before the launch.
  useEffect(() => {
    if (!ready) return;
    for (const queryKey of [eventCardBackKey(event?.id), cardUrlsKey(event?.id)]) {
      void qc.invalidateQueries({ queryKey });
    }
  }, [qc, ready, dayKey, event?.id]);

  // Insurance. `entering` is normally cleared by the stand landing, but a stand
  // that never mounts — a deal that failed, or the day tick re-sealing underneath
  // — would otherwise leave a deck of card backs pinned over a screen that has
  // moved on.
  useEffect(() => {
    if (stage !== "revealing" && entering) setEntering(null);
  }, [stage, entering]);

  /** Off the last card and into the recap, with that card in the air between the two. */
  function finishPack() {
    flyToRecap(() => {
      setCursor(slots?.length ?? PACK_SIZE);
      setFinishedHere(true);
    });
  }

  /**
   * Turn every card, in order, without waiting for a tap between them.
   *
   * Kept sequential: the chimes are tuned to land one after another, and firing
   * them together stacks into noise.
   */
  async function revealEverything() {
    // Two taps used to start two sequences over the same cards, each collecting
    // and celebrating them again.
    if (autoRef.current || !slots) return;
    autoRef.current = true;
    setAutoRunning(true);
    try {
      // A card somebody tapped may still be on its way over, and `revealAt` turns away a
      // second caller. A run that did not wait would walk past cards and leave them unturned.
      while (revealingRef.current) await wait(50);
      let i = cursor;
      if (revealedRef.current.includes(i)) {
        // Turned by hand already. It gets as long to be read as a card that is turned in here, and
        // where it has had that, the next one sets off with the press.
        await wait(settledAtRef.current + AUTO_STEP_MS - performance.now());
        if (packRef.current !== slots) return;
        i++;
      }
      for (; i < slots.length; i++) {
        if (i !== cursor) steppedAtRef.current = performance.now();
        setCursor(i);
        // Let the card arrive face-down and paint before it turns. Without this
        // the cursor move and the reveal batch into one render, so the stand
        // mounts the next card already face-up and the flip — the thing being
        // animated — is skipped for every card the sequence advances to.
        // Asked again for every card, as `revealAt` does. With less motion the next card is
        // simply there, so there is no flight to wait out, and somebody who asked for less
        // of the show gets through it sooner. How long a face can be read is not show, and
        // `AUTO_STEP_MS` below is the same for everybody.
        const flies = prefersReducedMotionNow() ? 0 : AUTO_ARRIVE_MS;
        const arrives = steppedAtRef.current + flies - performance.now();
        await wait(Math.max(AUTO_MOUNT_MS, arrives));
        // Sealed again meanwhile, for somebody else or for a new day. These are not the
        // cards on the stand any more, and turning one would file it a second time.
        if (packRef.current !== slots) return;
        await revealAt(i, true);
        await wait(AUTO_STEP_MS);
        if (packRef.current !== slots) return;
      }
      finishPack();
    } finally {
      autoRef.current = false;
      setAutoRunning(false);
    }
  }

  // Warm the art for the card on the stand and the one behind it. A flip that
  // lands on a half-decoded image is the one failure the ceremony cannot absorb,
  // and nothing else in the app preloads — the vault grid can afford to stream in
  // because nothing there is a surprise.
  useEffect(() => {
    if (stage !== "revealing" && stage !== "opening") return;
    for (const s of [slots?.[cursor], slots?.[cursor + 1]]) {
      if (!s) continue;
      void preloadCard(s.kind === "secret" ? s.card.artUrl : (cards.data?.[s.id]?.front ?? null));
    }
  }, [stage, cursor, slots, cards.data]);

  const collectedCount = mine.collectedCount;
  const total = bundle?.participants.length ?? 0;

  // Nothing on this screen survives a league nobody can reach: no roster means
  // no cards to draw. Said out loud here rather than above the wrapper, because
  // on the commonest version of this — a pack already torn today — the row comes
  // back from IndexedDB while the roster is still empty, and the guard below
  // would sit on "Loading…" for good. The same shape /leaderboard and /analytics
  // use for a read they cannot make.
  if (eventFailed) {
    return (
      <div className="nf-pack">
        <PackTop title="Daily pack" opening={false} />
        <div className="nf-pack-main max-w-md">
          <FeedError
            message="Your cards are safe on this phone — today's pack needs the roster before it can be dealt."
            onRetry={() => void refetch()}
          />
        </div>
      </div>
    );
  }

  // The sealed pack must not flash on a day already opened, so nothing renders
  // until the stored state has been read.
  if (!stateLoaded) {
    return (
      <div className="nf-pack">
        <PackTop title="Daily pack" opening={false} />
        <p role="status" className="nf-pack-main text-sm text-muted-foreground">
          Checking your pack…
        </p>
      </div>
    );
  }

  // The scene owns the device from the moment the rip commits until the pack is
  // finished. Released on `complete`, which is a page again — a collection
  // summary with links out of it wants its navigation back.
  const presenting = stage === "opening" || stage === "revealing";
  // What "presentation mode is active" actually means on this route: the pack's
  // own ceremony, plus the milestone reveal, which claims the screen the same way
  // from a different trigger. Three things key off it and they must not drift.
  const presentingAny = presenting || milestoneReveal !== null;

  /** The wrapper is off and the cards are not here yet, or never will be. */
  const dealing = torn && !opening && (slots == null || slots.length === 0);
  /** Which of the two is on its way: a pack finished before, or one still to be looked at. */
  const recapDue = dealing && stage === "complete" && openState !== "unavailable";
  const askAgain = () => {
    setOpenState("pending");
    setOpenRequest((r) => ({ kind: r?.kind ?? "tear", nonce: (r?.nonce ?? 0) + 1 }));
  };
  /** A card is up over the recap, or its film. */
  const covered = quiet.open !== null || intros.place !== null;
  /** What the recap can hold up: this pack's own prints, and only those turned over. */
  const pulled =
    stage === "complete"
      ? pulledCards(
          standSlots.filter((_, i) => revealed.includes(i)),
          {
            bundle,
            art: cards.data,
            eventBack: universalBack(packBack.data?.urls),
            day: dealt.day ?? dayKey,
            mine: mySecretCards ?? [],
          },
        )
      : [];
  /**
   * Whether that is all of it. Back here from a player's page the pack is asked for again, and
   * until it has come the card that was up is on its way and not gone.
   */
  const pulledRead =
    stage !== "complete" || (slots !== null && !eventLoading)
      ? "known"
      : openState === "pending" || openState === "idle" || eventLoading
        ? "waiting"
        : "failed";

  return (
    <div className="nf-pack" data-room={stage}>
      <PresentationMode active={presentingAny} />
      {completion && (
        <CollectionComplete
          label={completion.label}
          size={completion.size}
          onDone={() => setCompletion(null)}
        />
      )}
      {milestoneReveal && (
        <MilestoneReveal
          milestone={milestoneReveal.milestone}
          streak={milestoneReveal.streak}
          card={milestoneReveal.card}
          tierFloor={milestoneReveal.tierFloor}
          duplicate={milestoneReveal.duplicate}
          film={introOf(mySecretCards, milestoneReveal.card.id)}
          universalBack={universalBack(packBack.data?.urls)}
          onDone={dismissMilestone}
        />
      )}
      {quiet.open && (
        <RecapStage
          quiet={quiet}
          cards={pulled}
          read={pulledRead}
          onRetry={askAgain}
          display={{
            actor,
            eventId: event?.id ?? null,
            waiting: !mine.ready || eventLoading,
            rosterUnread: !mine.countKnown || eventFailed,
            roster: (bundle?.participants ?? []).filter((p) => mine.collection[p.id]),
            faces: cards.data,
            collected: mine.collection,
            secrets: mySecrets,
          }}
        />
      )}
      <PackTop
        title={
          stage === "complete" && (!dealing || recapDue)
            ? "Pack recap"
            : // From the tear on. Until then the day's name stands over the pack, in large.
              (presenting && issue.title) || "Daily pack"
        }
        opening={stage === "opening"}
        covered={covered}
      />
      {/* The same banner five other screens show. Silent while the ceremony has
          the screen: a warning strip over the one moment this app is asking for
          your attention is noise, and the pack is not where anybody can act on
          it. It comes back the instant the summary lands. */}
      {!presentingAny && (realtimeDegraded || !!error) && (
        <FeedDegradedBanner className="relative z-10 mx-auto mt-2 w-full max-w-[568px]" />
      )}
      <div className="nf-pack-main" inert={covered}>
        {/* Same gate as the vault, and here for the same reason: a pack opened
            before they pick a name lands on the device, not on them. Kept out of
            the ceremony itself — only while the pack is still sealed. */}
        {stage === "sealed" && <CollectorSignupGate className="mt-1 mb-3 w-full" compact />}
        {stage === "sealed" || stage === "opening" ? (
          <PackScene
            // Only the look is seeded off this — how the pack tears, and which way
            // each card leans as it leaves. Nothing about which cards they are.
            // The size too, on a day that has its own: a foil is built for so many cards, and the
            // answer that says how many can come in after it has been.
            seed={`${dayKey}:${identity ?? ""}${packSize === PACK_SIZE ? "" : `:${packSize}`}`}
            backUrl={packBack.data?.urls ?? null}
            packSize={packSize}
            // The pack's own, which from January on is not the combine's.
            year={dayKey.slice(0, 4)}
            // As many as the server deals today, and every one shows the same back.
            // Which of them is a secret is the stand's news to break.
            slots={packSize}
            ready={canTear && online}
            hold={hold}
            replay={today.kind === "spent"}
            onTear={tearOpen}
            onDone={closeCeremony}
            // Faded rather than unmounted. Removing the words at the moment the rip
            // commits would move the pack on the exact frame the tear is meant to be
            // the only thing moving.
            head={
              <motion.div
                className="nf-pack-head"
                animate={{ opacity: stage === "opening" ? 0 : 1 }}
                transition={{ duration: 0.3 }}
              >
                <h1 className="nf-title">{head.title}</h1>
                <p className="mt-1.5 text-sm font-medium text-muted-foreground">{head.line}</p>
                {/* Not over an empty pack, which is not theirs to open or to miss. */}
                {!nothingIn && streak && streakLine(streak) && (
                  <p className="mt-1 text-meta font-bold text-gold">{streakLine(streak)}</p>
                )}
              </motion.div>
            }
            foot={
              <>
                <p className="nf-pack-note">
                  <MoveHorizontal aria-hidden className="h-4 w-4" />
                  Or swipe across the gold seam
                </p>
                {/* Only for somebody it can mean something to. "0 / 18" under a first pack
                      is a score in a game nobody has explained yet, and three secrets do not
                      move it. The dash is the collection still being reconciled, which the
                      e2e suite waits out, hence the test id. */}
                <p className="nf-mark" data-testid="collected-count">
                  {!mine.ready
                    ? "Roster progress —"
                    : collectedCount > 0 && total > 0
                      ? `Roster progress ${collectedCount} / ${total}`
                      : `${packSize} prints in ${packSize === PACK_SIZE ? "every" : "today's"} pack`}
                </p>
              </>
            }
          />
        ) : recapDue ? (
          <PackRecapWaiting
            prints={revealed.length}
            failed={openState === "failed"}
            onRetry={askAgain}
          />
        ) : dealing ? (
          <PackDealingSlot
            state={openState}
            again={openRequest?.kind === "resume"}
            early={early}
            opensAt={opensAt}
            art={universalBack(packBack.data?.urls)}
            onRetry={askAgain}
          />
        ) : stage === "revealing" ? (
          // No heading. The card is the interface — a title over it is a web page
          // telling you what the thing below it is for, and with the shell gone
          // the only thing on screen should be the card.
          <PackStand
            slots={standSlots}
            bundle={bundle}
            cursor={cursor}
            cards={cards.data}
            revealed={packFilm.shown}
            universalBack={universalBack(packBack.data?.urls)}
            pullCounts={pullCounts.data}
            peeking={peeking === cursor}
            busy={autoRunning}
            revealing={revealing}
            film={packFilm.stand}
            boxRef={packFilm.boxRef}
            fromPack={ceremonyRanRef.current}
            enteringFrom={entering}
            onEntered={() => setEntering(null)}
            onReveal={(i) => void revealAt(i)}
            onAdvance={() => {
              if (cursor + 1 >= standSlots.length) {
                finishPack();
                return;
              }
              steppedAtRef.current = performance.now();
              setCursor((c) => c + 1);
            }}
            footer={
              <RevealAll
                onPress={() => void revealEverything()}
                // Also off while the deck is still landing: for those few
                // hundred milliseconds the real card is invisible behind the
                // flight, and this would turn a card nobody can see.
                disabled={autoRunning || entering != null}
                done={!standSlots.some((_, i) => i >= cursor && !packFilm.shown.includes(i))}
              />
            }
          />
        ) : (
          <PackSummary
            slots={standSlots}
            cards={cards.data}
            revealed={revealed}
            pullCounts={pullCounts.data}
            universalBack={universalBack(packBack.data?.urls)}
            progress={mine.ready && total > 0 ? { collected: collectedCount, total } : null}
            // Every print they own came out of this pack.
            firstPack={
              mine.ready &&
              mySecretCards !== undefined &&
              collectedCount + mySecretCards.length === standSlots.length
            }
            communityDay={communityRecapDay({
              dealt,
              identity,
              actor,
              dayKey,
              slots,
              standCount: standSlots.length,
              blocked: [
                presentingAny,
                covered,
                revealing,
                autoRunning,
                packFilm.film.up,
                completion,
                dueCompletions.length,
                pendingCompletions.length,
              ].some(Boolean),
            })}
            justFinished={finishedHere}
            guest={!me}
            onLook={(id) => quiet.show(pulled.map(standIdOf), id)}
            playable={intros.playable}
            onPlay={intros.play}
            issue={issue}
            streak={streak}
            resetsAt={status.data?.resetsAt}
            waiting={rewards}
            canClaim={streak?.canClaim ?? false}
            claiming={claiming}
            claimError={claimError}
            onClaim={() => {
              if (claimable) void claimMilestone(claimable.days);
            }}
            onSell={
              me?.participantId && dustLive(event)
                ? async (i, agreed, other) => {
                    const stand = standSlots[i];
                    if (!stand) return "Couldn't sell it — try again";
                    const res = await sellSlot(stand.slot, stand.edition, dealt.day, agreed, other);
                    if (!res.ok) return res.message;
                    // The card that came out of this pack is still theirs.
                    if (other) return null;
                    // A roster sale counted what was left itself. For a secret it is the
                    // copies its question said would stay.
                    const left = res.remaining ?? stand.others?.length ?? null;
                    setSoldFor((prev) => ({
                      pack: packKey,
                      by: {
                        ...(prev.pack === packKey ? prev.by : {}),
                        [i]: { awarded: res.awarded, copies: left },
                      },
                    }));
                    return null;
                  }
                : undefined
            }
            onTrade={
              me?.participantId
                ? (i, copyId) => {
                    const slot = standSlots[i]?.slot;
                    if (!slot) return;
                    const owned = mySparesData?.ownedRoster ?? [];
                    setTradeIntent(tradeOf(slot, owned, dealt.day, copyId));
                    void navigate({ to: "/players/trade" });
                  }
                : undefined
            }
            sold={soldAwards}
            onRecheck={() => void mySpares.refetch()}
          />
        )}
      </div>
      {/* Out here and not in the stand, whose card column has a transform on it at all
          times. PresentationMode above goes on holding the chrome while it plays. */}
      <RevealFilm
        film={packFilm.film}
        target={packFilm.boxRef}
        glow={packFilm.glow}
        hint={packFilm.hint}
      />
      <RecapIntroduction intros={intros} cards={pulled} />
    </div>
  );
}

// Same as the other tested pages in this folder: the test imports the component
// as the module's default, and a route file otherwise exports only `Route`.
export default PackPage;
