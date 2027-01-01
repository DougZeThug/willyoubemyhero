import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { useBackStep } from "@/hooks/use-back-step";
import { useEventBundle } from "@/hooks/use-event-bundle";
import { useEventCardBack, useEventCardUrls } from "@/hooks/use-photo-urls";
import { HoloCard } from "@/components/holo-card";
import { LOCKED_EDITION, LockedCard } from "@/components/locked-card";
import { MysterySlot } from "@/components/mystery-slot";
import { SetChip } from "@/components/set-chip";
import { CardSkeleton } from "@/components/card-skeleton";
import { rarityMap, rarityStyle, type Rarity } from "@/lib/card-rarity";
import { cardBadge, editionRank, editionStyle, toEdition } from "@/lib/card-edition";
import type { RosterAcquisition } from "@/lib/acquisitions.functions";
import { useMemberSession } from "@/lib/member-token";
import { useWasMember } from "@/hooks/use-was-member";
import { useTransientId } from "@/hooks/use-transient-id";
import {
  collectionSettled,
  identityKnown,
  idOf,
  LOCKED_RARITY_RANK,
  printsHeld,
  rosterHeld,
  universalBack,
} from "@/lib/collection-view";
import { useMySecrets, useSecretActor } from "@/hooks/use-daily-secret";
import { usePackToday } from "@/hooks/use-pack-today";
import { useCardPullCounts } from "@/hooks/use-card-pulls";
import { useTradeBadge } from "@/hooks/use-trade-badge";
import { useStreakStatus } from "@/hooks/use-streak";
import { useMyCollection } from "@/hooks/use-my-collection";
import { heldByLabel } from "@/lib/card-pulls";
import { ReadFailed } from "@/components/read-failed";
import type { ViewerCard } from "@/components/card-viewer";
import { HeldCardViewer } from "@/components/held-card-viewer";
import { displayCards, secretViewerCard } from "@/components/viewer-cards";
import { QuietDisplay } from "@/components/quiet-stage";
import { useFocusBack } from "@/hooks/use-focus-back";
import { useQuietStage } from "@/hooks/use-quiet-stage";
import { useAuthUser } from "@/hooks/use-account";
import { FirstPack } from "@/components/first-pack";
import { RosterNames, RosterNamesWaiting } from "@/components/roster-names";
import { VaultEmpty } from "@/components/vault-empty";
import { isFirstVisit, mayBeFirstVisit } from "@/lib/first-visit";
import { VaultResults } from "@/components/vault-results";
import { SetEmblem } from "@/components/set-emblem";
import { SetIndex, SetList } from "@/components/set-index";
import { ShelfWaiting, VaultSection } from "@/components/vault-section";
import { VaultHero, VaultNotices } from "@/components/vault-hero";
import { VAULT_LOOKS } from "@/components/vault-looks";
import { VaultViewSheet } from "@/components/vault-view-sheet";
import { MascotPose } from "@/components/brand/brand-art";
import { DisplayEdited } from "@/components/display-saved";
import { ShowcaseDisplay } from "@/components/showcase-display";
import { ShowcaseSheet } from "@/components/showcase-sheet";
import { ShowcaseStage } from "@/components/showcase-stage";
import { comeHome, flyCard, takeOff } from "@/lib/card-flight";
import { keepPlace, placeHere } from "@/lib/binder-place";
import { useStage } from "@/hooks/use-stage";
import { TodayCard } from "@/components/today-card";
import {
  NewSinceStrip,
  manyLooks,
  type NewLook,
  type NewSinceItem,
} from "@/components/new-since-strip";
import { VaultSortSheet, VaultSortTool } from "@/components/vault-sort-sheet";
import { MilestoneReveal } from "@/components/milestone-reveal";
import { PresentationMode } from "@/components/presentation-mode";
import { FavouriteButton } from "@/components/favourite-button";
import { LevelPips } from "@/components/level-pips";
import {
  groupBySecretCollection,
  introOf,
  peopleLine,
  secretFoil,
  SECRET_RARITY,
  VAULT_UNSORTED_LABEL,
  type OwnedSecret,
  atEachLevel,
} from "@/lib/secret-cards";
import {
  FAVOURITES_SECTION,
  ROSTER_SECTION,
  secretSectionId,
  TROPHIES_SECTION,
  useVaultLayout,
  useVaultPrefs,
  VAULT_FILTERS,
  type VaultFilter,
  type VaultSort,
} from "@/lib/vault-layout";
import { useDisplayEdit } from "@/hooks/use-display-change";
import { useDisplayPin } from "@/hooks/use-display-pin";
import { useCollectionTrophies } from "@/hooks/use-collection-trophies";
import { completedIds, trophiesFor, type CollectionTrophy } from "@/lib/collection-trophies";
import {
  rosterFavouriteId,
  secretFavouriteId,
  setVaultFavourites,
  useVaultFavourites,
} from "@/lib/vault-favourites";
import { orderSecrets } from "@/lib/secret-order";
import { secretTierLabel, secretTierStyle } from "@/lib/secret-rarity";
import { newSeed, seededRng, shuffle } from "@/lib/format";
import { CollectorSignupGate } from "@/components/collector-signup";
import { cn } from "@/lib/utils";
import { FeedDegradedBanner } from "@/components/feed-state";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { useAccountSyncState } from "@/lib/account-sync-state";
import { useMilestoneClaim } from "@/hooks/use-milestone-claim";
import { useIsOnline } from "@/hooks/use-online";
import { packWaiting as packStillSealed } from "@/lib/pack";
import { namesFoundBy, vaultSearch } from "@/lib/vault-search";
import { ownedLine, rosterKnown } from "@/lib/vault-summary";
import {
  acquisitionWindow,
  isNewSince,
  markVaultSeen,
  useVaultLastSeen,
} from "@/lib/vault-last-seen";
import { useRecentAcquisitions } from "@/hooks/use-recent-acquisitions";
import { playerKnownAs, secretKnownAs } from "@/hooks/use-known-as";
import { useSecretCollections, useSetName } from "@/hooks/use-secret-collections";
import { cue } from "@/lib/card-sfx";
import { PACK_FOIL_MINI } from "@/lib/brand";
import { loadVaultQueries } from "@/lib/vault-query";

export const Route = createFileRoute("/players/")({
  loader: async ({ context }) => {
    // These reads are public and already shared by useEventBundle and SiteNav.
    // Account, collection and secret art still wait for the device's identity.
    await loadVaultQueries(context.queryClient);
  },
  errorComponent: VaultLoadError,
  notFoundComponent: () => (
    <div className="px-page-x py-8">
      <p>This Vault could not be found.</p>
      <Link to="/" className="nf-textlink">
        Go home
      </Link>
    </div>
  ),
  head: () => ({
    // The first-visit image otherwise waits for hydration, roster and identity
    // reads before the browser can discover it. This is public wrapper art,
    // never a player's card or a secret image.
    links: [{ rel: "preload", as: "image", href: PACK_FOIL_MINI, fetchPriority: "high" }],
    meta: [
      { title: "The Vault — Nobody Famous" },
      {
        name: "description",
        content: "A free pack of people you know, every day. No account needed to start.",
      },
      { property: "og:title", content: "Nobody Famous — The Vault" },
      // What is true for whoever the link is sent to, who holds nothing yet.
      {
        property: "og:description",
        content: "A free pack of people you know, every day. No account needed to start.",
      },
    ],
  }),
  component: PlayersPage,
});

function VaultLoadError() {
  const router = useRouter();
  return (
    <div className="px-page-x py-8">
      <ReadFailed says="The Vault could not be loaded." onRetry={() => void router.invalidate()} />
    </div>
  );
}

/**
 * How many placeholders to draw while even the roster is still unknown.
 *
 * Six is two rows on a phone — enough to read as a shelf rather than a stray
 * tile. It cannot be the right number, because the number is the thing not yet
 * known: a league smaller than this watches a couple of placeholders disappear
 * when the bundle lands, which is a smaller lie than a shelf that reads as
 * empty. The moment the roster is in, `rows.length` takes over, and that is the
 * common case — the roster is public and cached, and it is the *collection*
 * query underneath it that keeps everyone waiting.
 */
const SKELETON_TILES = 6;
/** And on the first shelf of sets, whose number nobody is to be told either: a row or two. */
const WAITING_TILES = 4;

/**
 * The streak header and the milestone claim, which only ever make sense together.
 * Called at the position the two hooks used to occupy, so hook order is unchanged.
 */
function useVaultStreak(actor: string | null) {
  // Off the actor rather than the member, same as the secrets above: a guest
  // builds a real streak too, and claim_guest_packs carries it over when they
  // finally put a name to the phone. StreakStatus is a Streak with the milestone
  // ladder bolted on, which is more than the header needs and costs nothing.
  const streakQuery = useStreakStatus(actor);
  const streak = streakQuery.data ?? null;
  // Whether an answer is still coming, which is what decides if the Today card
  // reserves the strip's slot. `isPending` alone would be true forever for a
  // device with no actor, where the query never runs at all — and that person
  // has no streak to wait for, so the slot should collapse rather than sit
  // empty above the shelves.
  const streakPending = Boolean(actor) && streakQuery.isPending;
  // Claiming a rung from home. The same hook the pack summary's button uses, so
  // a milestone cannot pay twice or show its reveal on two screens at once.
  const milestone = useMilestoneClaim(actor, streak);
  return { streak, streakPending, milestone };
}

/**
 * What a filter makes of a card you may or may not hold, on whichever shelf it stands.
 *
 * "Missing" can only ever be a roster card: who is on the roster is public, and what else
 * there is to find is the one thing this app never says.
 */
/** Said of a card in a search, where one they have can stand beside one they have not. */
const IN_VAULT = "In your Vault";

function passesFilter(filter: VaultFilter, copies: number): boolean {
  switch (filter) {
    case "owned":
      return copies > 0;
    case "missing":
      return copies === 0;
    case "spares":
      return copies > 1;
    default:
      return true;
  }
}

/** Beside a set's name: what you hold of it or, under a filter, how many of those answered. */
function shelfCount(shown: number, filter: VaultFilter, searching: boolean): string {
  if (searching) return `${shown} ${shown === 1 ? "match" : "matches"}`;
  return filter === "spares" ? `${shown} with spares` : `${shown} found`;
}

/** The finishes of the copies that arrived, and not the best one ever held, which the shelf wears. */
const finishesOf = (arrivals: readonly RosterAcquisition[], rarity: Rarity): NewLook[] =>
  [...new Set(arrivals.map((a) => toEdition(a.edition)))]
    .sort((a, b) => editionRank(b) - editionRank(a))
    .map((edition) => ({ ...editionStyle(edition), rarity }));

const secretArrival = (card: OwnedSecret): NewSinceItem => ({
  kind: "secret",
  id: card.id,
  name: card.name,
  url: card.artUrl,
  copies: card.count,
  known: card.count === 1 || card.levels?.length === card.count ? "all" : "best",
  looks: atEachLevel(card).map(({ tier }) => ({
    label: secretTierLabel(tier),
    accent: secretTierStyle(tier).accent,
    rarity: secretFoil(card.foil, card.borderFx, tier),
  })),
});

// eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it
function PlayersPage() {
  const {
    event,
    bundle,
    error,
    loading: eventLoading,
    failedTables,
    realtimeDegraded,
    refetch,
  } = useEventBundle();
  const eventId = idOf(event);
  const cards = useEventCardUrls(eventId);
  // Hoisted once for the whole grid, and the *event's* back rather than each
  // player's — see the note on useEventCardBack. A player's own back on their
  // locked slot would be half the reveal, printed on the thing hiding it.
  const cardBack = useEventCardBack(eventId);
  /**
   * The SEED is ephemeral on purpose while the sort itself is stored: a frozen
   * shuffle is not a shuffle, so a device that reloads on it gets a fresh deal.
   *
   * Which means it has to be minted, not counted from zero. A counter starting
   * at 0 on every mount made `evt:0` the seed of every reload, so the "fresh
   * deal" this comment promises was the same deal every time — the one order
   * the persisted sort could never escape.
   *
   * Minted lazily rather than during render, and safe against hydration for a
   * reason worth writing down: `useVaultPrefs` starts at the default and settles
   * from an effect, so `sort` is "name" on the server AND on the first client
   * render. The shuffle branch is not taken until after hydration, which is the
   * only moment a server seed and a client seed could have disagreed.
   */
  const member = useMemberSession();
  // A guest holds secrets too, so the shelf follows whoever this device is
  // pulling as. No session is minted here — that happens on the pack screen,
  // where a card is actually at stake; the vault only ever reads.
  const actor = useSecretActor();
  // Back from a card's page: the search as it was left, and the same deal of a shuffle.
  const [place] = useState(() => placeHere(actor));
  const [shuffleSeed, setShuffleSeed] = useState(() => place?.shuffleSeed ?? newSeed());
  const [sortSheetOpen, setSortSheetOpen] = useState(false);
  const [viewSheetOpen, setViewSheetOpen] = useState(false);
  // How this device reads the binder. Read here rather than beside the shelf
  // arrangement below, because the sort is what builds the grid the arrangement
  // is then computed from — see useVaultPrefs.
  const { sort, filter, view, setSort, setFilter, setView } = useVaultPrefs();
  const ViewSign = VAULT_LOOKS[view].icon;
  // Not a preference: a search is a question you ask once, so it is never stored.
  const [searching, setSearching] = useState(place?.searching ?? false);
  const [query, setQuery] = useState(place?.query ?? "");
  const [searchId, setSearchId] = useState(() => place?.searchId ?? newSeed());
  // The keyboard is for somebody who has just pressed Search, not for one coming back to it.
  const [asked, setAsked] = useState(false);
  // Another person's cards from here on, on a phone that was handed over or signed out with the
  // binder open. What the last one was looking for is not for the next one to read.
  const [searcher, setSearcher] = useState(actor);
  if (searcher !== actor) {
    setSearcher(actor);
    if (searcher) {
      setSearching(false);
      setQuery("");
    }
  }
  useEffect(() => {
    keepPlace(actor, { searching, query, searchId, shuffleSeed });
  }, [actor, searching, query, searchId, shuffleSeed]);
  const asking = searching ? query : "";
  const wanted = asking.trim();
  /** Nothing asked of the binder, so every shelf in it is whole. */
  const whole = filter === "all" && wanted === "";
  const matches = useMemo(() => vaultSearch(asking) ?? (() => true), [asking]);
  const secrets = useMySecrets(actor);
  // The sets, purely for their names, their colours and their order — this says
  // nothing about what is inside one, so the vault's silence about unpulled cards
  // holds. Shared now with the viewer, the trade screen and the shop, which print
  // the same names on the same cards.
  const collections = useSecretCollections();
  const setName = useSetName();
  // The whole league's trophies, because the same rows badge your card backs and
  // fill your shelf. Public data, so this is the one collection query on this
  // page that is not scoped to whoever is holding the phone.
  const allTrophies = useCollectionTrophies();
  // A guest has no trophies by design — they are banked by claim_guest_secrets
  // the moment a guest claims a player — so this reads the member id and not the
  // actor.
  const myTrophies = useMemo(
    () => trophiesFor(allTrophies.data?.trophies ?? [], member?.participantId ?? null),
    [allTrophies.data, member?.participantId],
  );
  const myCompleted = useMemo(
    () => completedIds(allTrophies.data?.trophies ?? [], member?.participantId ?? null),
    [allTrophies.data, member?.participantId],
  );
  // Read, never written: dealing still belongs to the pack screen, which is what keeps one
  // pack a day one pack a day.
  const { status: packStatus, progress: packProgress, step, nextPackAt } = usePackToday(actor);
  const { streak, streakPending, milestone } = useVaultStreak(actor);
  const offline = !useIsOnline();
  const pullCounts = useCardPullCounts(eventId);
  // An index rather than the card itself: the sheet swipes between secrets, so it
  // needs to know where in the shelf the open one sits.
  //
  // And WHICH list that index is into, because there are now two. The shelves
  // swipe `visibleSecrets`, which is built from open shelves only — a secret
  // opened from the "new since" strip can easily be sitting in a rolled-up one,
  // and `indexOf` would answer -1 for it. One sheet with two sources rather than
  // two sheets: two dialogs could both believe they were open.
  //
  // The strip's list is SNAPSHOT rather than followed. Opening a card from the
  // strip also marks the strip seen, which empties it — and a sheet reading a live
  // list would lose the card out from under the person who just tapped it. The
  // shelves stay live (`cards: null`), because nothing about opening a shelf card
  // changes what is on that shelf.
  const [openSecret, setOpenSecret] = useState<{
    cards: OwnedSecret[] | null;
    index: number;
    /** The card that index meant when it was set — see `openSecretIndex`. */
    id: string;
  } | null>(null);
  /** Back to its sleeve, whichever way it was sent. */
  const cardStep = useBackStep("vaultCard", () => {
    const id = openSecret?.id;
    if (id) flyCard(secretFavouriteId(id), "close", () => setOpenSecret(null));
  });
  // Reorder mode. Off by default and never persisted: it is a thing you turn on
  // for a moment, not a preference — and while it is off a shelf header has one
  // job, which is what stops the arrows being mistapped for the chevron.
  const [rearranging, setRearranging] = useState(false);
  const wasMember = useWasMember();
  const account = useAuthUser();

  const rarities = useMemo(() => rarityMap(bundle), [bundle]);

  // Off the bundle rather than off `rows`, which now needs the collection to sort
  // and cannot also be what the collection is asked about. The hook only ever
  // builds a Set from this, so the order the grid happens to be in is irrelevant.
  const rosterIds = useMemo(() => (bundle?.participants ?? []).map((p) => p.id), [bundle]);
  // The third argument is what stops a missing event locking the vault: with no
  // id the stats query never runs, so without it `mine.ready` never turns true
  // and every slot below renders face-down for good. It covers BOTH ways an id
  // fails to arrive — a read that broke, and a read that answered "no combine on"
  // — because the difference does not matter to a collection that is never going
  // to be reconciled against a server. `eventLoading` is the only part that
  // does: while it is true the answer is still coming.
  const mine = useMyCollection(eventId, rosterIds, !event && !eventLoading);
  const collected = mine.collection;
  // A phone that has just signed in has no member token yet, so the collection
  // settles off the local store alone and the counter would state "0 collected"
  // as a fact while the account is still being linked. Folded into the one
  // `ready` flag rather than a second one, so the counters and the grid can
  // never disagree about whether the answer is known.
  const sync = useAccountSyncState();
  const ready = collectionSettled(mine.ready, sync);
  /**
   * Whether the shelf below knows what it is drawing.
   *
   * BOTH answers, not just the collection's. `ready` says which cards are yours;
   * the bundle says which cards exist, and it arrives on its own schedule behind
   * a second request. Either one landing first showed its own wrong state for a
   * frame — a guest whose IndexedDB read beats the network got "No participants
   * yet" under a heading, then the whole grid — which is the shift the
   * placeholders exist to remove rather than to relocate.
   *
   * `loading` rather than "the bundle has not arrived", and the difference is
   * the whole out-of-season case: with no active combine the bundle query never
   * runs and never will, so an absent bundle would leave placeholders up for
   * good instead of saying there is nobody on the roster. `loading` is false the
   * moment both queries have settled, however they settled.
   */
  const shelfWaiting = !ready || eventLoading;
  const rosterFailed = failedTables.includes("event_participants");
  const holdings = {
    ready,
    signedOut: wasMember && !member,
    mine,
    roster: { loading: eventLoading, error, hasBundle: Boolean(bundle), failedTables },
  };
  const rosterRead = rosterKnown(holdings.roster);
  const held = rosterHeld(holdings);
  const prints = printsHeld(holdings, { actor, data: secrets.data });

  /**
   * Whether a slot renders face-down — and the only thing the rarity sort is
   * allowed to ask, so a card always sorts as the thing it is drawn as.
   *
   * An unready frame is locked: `useMyCollection` hands out an empty collection
   * until the server reconciles, and locked→unlocked popping in is a reveal
   * while unlocked→locked is a leak. Same argument as the counters at
   * use-my-collection.ts:116.
   */
  const isLocked = useCallback((id: string) => !ready || !collected[id], [ready, collected]);

  const rows = useMemo(() => {
    const list = [...(bundle?.participants ?? [])];
    const byName = (a: (typeof list)[number]) => a.participant.name;
    switch (sort) {
      case "shuffle":
        // Seeded, so a realtime bundle update during the combine doesn't silently
        // reorder the grid under the user's thumb.
        return shuffle(list, seededRng(`${eventId ?? ""}:${shuffleSeed}`));
      case "newest": {
        // The date you FIRST pulled each card, newest first. There is no
        // per-copy timestamp anywhere — the schema records when a card was first
        // pulled and nothing about the second — so this is "recently discovered"
        // and not "recently acquired", which is what §12 wants a server function
        // for and does not have yet.
        //
        // A locked slot has no date at all and sorts last, on the same rule as
        // the rarity sentinel below: a sort that floated the unpulled cards to
        // one end would be telling you which they are.
        const pulled = (p: (typeof list)[number]) =>
          isLocked(p.id) ? -1 : (collected[p.id]?.pulledAt ?? 0);
        return list.sort((a, b) => pulled(b) - pulled(a) || byName(a).localeCompare(byName(b)));
      }
      case "order":
        return list.sort((a, b) => a.running_order - b.running_order);
      case "pick":
        return list.sort(
          (a, b) =>
            (a.selected_draft_position ?? Number.MAX_SAFE_INTEGER) -
            (b.selected_draft_position ?? Number.MAX_SAFE_INTEGER),
        );
      case "rarity": {
        // Straight off `isLocked`, never gated on `mine.ready` from outside it.
        // Gating looked like it protected the settling grid and did the opposite:
        // while the collection reconciles every card is face-down, so a gate made
        // every card sort on its *real* rank and put the champion first under
        // eighteen identical backs — the sort itself becoming the leak the
        // sentinel exists to close, for as long as the round trip took.
        //
        // Asking the render's own question instead means an unready grid is one
        // flat bucket in name order. It still settles once when the answer lands,
        // and that is the honest cost: the alternative is holding the whole grid
        // back until then, and a card you already own is not a spoiler.
        const rank = (p: (typeof list)[number]) =>
          isLocked(p.id) ? LOCKED_RARITY_RANK : (rarities.get(p.id)?.rank ?? 9);
        // The finish breaks ties *inside* a tier and never above it: a platinum
        // DNF must not outrank a base champion. The tier is what somebody did on
        // the course; the finish is only how lucky the copy is.
        //
        // Nothing leaks. A locked card sorts as standard alongside the sentinel
        // rank above, and you only know the finish of cards you already hold.
        const finish = (p: (typeof list)[number]) =>
          isLocked(p.id) ? editionRank(LOCKED_EDITION) : editionRank(collected[p.id]?.edition);
        return list.sort(
          (a, b) =>
            rank(a) - rank(b) || finish(a) - finish(b) || byName(a).localeCompare(byName(b)),
        );
      }
      default:
        return list.sort((a, b) => byName(a).localeCompare(byName(b)));
    }
  }, [bundle, eventId, sort, shuffleSeed, rarities, isLocked, collected]);

  /**
   * Whether a roster card answers to the filter and the search, both at once.
   *
   * One question for every shelf (`passesFilter`), Favorites included. "Spares only" used to
   * mean the roster's spares while every other shelf went on showing its singles under it,
   * and a chip that says "only" has to mean it.
   */
  const rosterAnswers = useCallback(
    (p: (typeof rows)[number]) =>
      matches(p.participant.name, [...playerKnownAs(p.participant), "Roster"]) &&
      passesFilter(filter, isLocked(p.id) ? 0 : (collected[p.id]?.count ?? 1)),
    [filter, matches, isLocked, collected],
  );
  const secretAnswers = useCallback(
    (card: OwnedSecret) =>
      matches(card.name, secretKnownAs(card, setName(card.collection))) &&
      passesFilter(filter, card.count),
    [filter, matches, setName],
  );

  // The ticket turns this into an "Offer waiting" slip, and only above zero. The
  // Trade tab carries the same news permanently, but its dot is easy to miss
  // under a thumb on the screen you are already looking at.
  const tradeUnread = useTradeBadge();
  const packWaiting = packStillSealed(packStatus);

  /**
   * What arrived since this device last looked (§12).
   *
   * ONE STABLE QUESTION TO THE SERVER — the last day — and the "since you looked"
   * part is a filter over the answer. See `acquisitionWindow` for why the narrower
   * question was the wrong one to ask; the short version is that tapping the strip
   * is what moves the last-visit instant, and the card page you land on needs the
   * same rows a moment later.
   *
   * The window is PINNED for the visit rather than recomputed off
   * `packProgress.now`: that clock ticks every second, and a window that moved with
   * it would mint a new query key every minute for an answer that cannot have
   * changed. `lastSeen` is null until the store has been read, and null again on a
   * device that has never stored one — which is the silent first visit, because
   * `isNewSince` answers false for everything against a null.
   */
  const lastSeen = useVaultLastSeen();
  const [since] = useState(() => acquisitionWindow(Date.now()));
  const acquisitions = useRecentAcquisitions(eventId, since);

  const ownedSecrets = useMemo(
    () => orderSecrets(secrets.data?.cards ?? [], sort, `${eventId ?? ""}:${shuffleSeed}`),
    [secrets.data, sort, eventId, shuffleSeed],
  );
  const { ids: favouriteIds, isFavourite, toggle: toggleFavourite } = useVaultFavourites();

  // The Undo outlives the render that made it, so it must read the pins as they
  // are when it is tapped, not as they were when the toast went up.
  const favouriteIdsRef = useRef(favouriteIds);
  favouriteIdsRef.current = favouriteIds;

  /**
   * Pin or unpin from a tile's star, telling you where a pinned card went.
   *
   * Pinning lifts the card off its shelf to Favorites at the top of the page, so
   * without a word the card you were looking at just vanishes. Unpinning sends it
   * home to a shelf you can see, so it stays silent.
   *
   * Copy is generic on purpose: no name, count or set, which would leak how many
   * secrets exist. A fixed toast id means pinning several in a row replaces the
   * toast instead of stacking a column of them; Undo then refers to the latest pin.
   */
  const togglePin = useCallback(
    (favourite: string) => {
      if (isFavourite(favourite)) {
        toggleFavourite(favourite);
        cue("cardPut");
        return;
      }
      toggleFavourite(favourite);
      cue("cardPick");
      toast("Added to favorites", {
        id: "vault-pinned",
        action: {
          label: "Undo",
          onClick: () => {
            // Only ever unpins: if it was already unpinned by hand, toggling would
            // pin it again.
            const now = favouriteIdsRef.current;
            if (now.includes(favourite)) setVaultFavourites(now.filter((x) => x !== favourite));
          },
        },
      });
    },
    [isFavourite, toggleFavourite],
  );

  /**
   * The pinned shelf, in the order things were pinned.
   *
   * Walks the stored ids rather than filtering the grids, because the grids are
   * in whatever order the sort put them and the shelf is meant to read in the
   * order you built it. An id that resolves to neither a roster row nor an owned
   * secret is skipped in silence: the card was traded away, or this device pinned
   * it against a different combine, and neither is worth an error state.
   *
   * Locked cards can never match — the star is only drawn on cards you own — so a
   * favourite you trade away simply stops appearing rather than pinning a
   * face-down slot to the top of the page.
   */
  type Pinned =
    | { kind: "roster"; key: string; row: (typeof rows)[number] }
    | { kind: "secret"; key: string; card: OwnedSecret };

  const favourites = useMemo(() => {
    const byRoster = new Map(
      rows.filter((p) => !isLocked(p.id)).map((p) => [rosterFavouriteId(p.id), p]),
    );
    const bySecret = new Map(ownedSecrets.map((s) => [secretFavouriteId(s.id), s]));
    const out: Pinned[] = [];
    for (const id of favouriteIds) {
      const row = byRoster.get(id);
      if (row) {
        out.push({ kind: "roster", key: id, row });
        continue;
      }
      const card = bySecret.get(id);
      if (card) out.push({ kind: "secret", key: id, card });
    }
    return out;
  }, [favouriteIds, rows, isLocked, ownedSecrets]);

  // A pinned card moves rather than appearing twice, so the shelves below are
  // what is left over.
  const pinnedIds = useMemo(() => new Set(favourites.map((f) => f.key)), [favourites]);
  const unpinnedRows = useMemo(
    () => rows.filter((p) => !pinnedIds.has(rosterFavouriteId(p.id))),
    [rows, pinnedIds],
  );
  const rosterRows = useMemo(() => {
    const answering = unpinnedRows.filter(rosterAnswers);
    if (wanted === "") return answering;
    // What they have before what they have not, and otherwise as it was sorted.
    return [
      ...answering.filter((p) => !isLocked(p.id)),
      ...answering.filter((p) => isLocked(p.id)),
    ];
  }, [unpinnedRows, rosterAnswers, wanted, isLocked]);
  const shownFavourites = useMemo(
    () =>
      favourites.filter((f) =>
        f.kind === "roster" ? rosterAnswers(f.row) : secretAnswers(f.card),
      ),
    [favourites, rosterAnswers, secretAnswers],
  );

  // Only sets this person owns something from ever become a shelf. An empty
  // "Pets" header leaks the shape of the set they have not pulled yet, which is
  // the one thing the whole feature withholds — and a set whose every card is
  // pinned upstairs drops out here by exactly the same rule.
  //
  // Grouped as they came and only then sorted, shelf by shelf. A set that is not on the list of
  // sets stands where its first card does, and a sort must not move a whole shelf.
  const secretGroups = useMemo(() => {
    const place = new Map(ownedSecrets.map((s, i) => [s.id, i]));
    return groupBySecretCollection(
      (secrets.data?.cards ?? []).filter(
        (s) => !pinnedIds.has(secretFavouriteId(s.id)) && secretAnswers(s),
      ),
      collections,
    ).map((group) => ({
      ...group,
      items: group.items.sort((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0)),
    }));
  }, [secrets.data, ownedSecrets, pinnedIds, collections, secretAnswers]);

  const sections = useMemo(
    () => [
      // First in this array is top of the page by default: orderSections seeds
      // from the order sections are presented in. It stays movable like any other.
      ...(shownFavourites.length > 0
        ? [
            {
              kind: "favourites" as const,
              id: FAVOURITES_SECTION,
              title: "Favorites",
              meta: shownFavourites.length,
              items: shownFavourites,
            },
          ]
        : []),
      // Above the sets themselves: the finished ones are the answer to what the
      // shelves below are asking.
      ...(myTrophies.length > 0 && whole
        ? [
            {
              kind: "trophies" as const,
              id: TROPHIES_SECTION,
              title: "Complete sets",
              meta: myTrophies.length,
            },
          ]
        : []),
      ...secretGroups.map((g) => ({
        kind: "secrets" as const,
        id: secretSectionId(g.id),
        title: g.id === null ? VAULT_UNSORTED_LABEL : g.label,
        // How many of this set you hold. Never a denominator — see the shelf below.
        meta: shelfCount(g.items.length, filter, wanted !== ""),
        // The set's own colour when an admin has given it one, else the shared
        // secret green — which is what every shelf wore before sets had themes.
        accent: g.accent ?? SECRET_RARITY.accent,
        items: g.items,
        // Whether the shelf ends in the mystery slot: see where it is drawn.
        more: g.id !== null && whole && !!member?.participantId && !myCompleted.has(g.id),
      })),
      // Last by default: the roster is the one shelf you already know by heart,
      // so the sets you are collecting lead the page. Gone when nobody on it answers, so
      // what is left is what was asked for, but never while its own answer is still coming.
      ...(!whole && !shelfWaiting && !rosterFailed && rosterRows.length === 0
        ? []
        : [
            {
              kind: "roster" as const,
              id: ROSTER_SECTION,
              title: "Roster",
              // Held over all of them, which is the one denominator this app has always
              // been allowed: who is on the roster is public. "3 of 13" while a filter is
              // on, so a shelf showing a subset never reads as a shelf that has lost
              // cards. Off the FILTER and not off the two lengths: "Owned" while you own
              // everything matches every card, and the plain count there would read as the
              // whole shelf while a filter was quietly on.
              meta:
                rosterFailed || shelfWaiting || rows.length === 0
                  ? undefined
                  : whole
                    ? held === null
                      ? undefined
                      : `${held} / ${rows.length}`
                    : `${rosterRows.length} of ${unpinnedRows.length}`,
            },
          ]),
    ],
    [
      shownFavourites,
      myTrophies,
      myCompleted,
      member?.participantId,
      rosterRows.length,
      unpinnedRows.length,
      rows.length,
      held,
      filter,
      wanted,
      whole,
      secretGroups,
      rosterFailed,
      shelfWaiting,
    ],
  );

  const presentIds = useMemo(() => sections.map((x) => x.id), [sections]);
  const { order: arranged, first, collapsed, toggle, move } = useVaultLayout(presentIds);
  /**
   * The shelves as they stand on the screen. A search puts the roster last, wherever its owner
   * keeps it: it is the one shelf that can answer with a card they do not have, and that never
   * stands over one they do. Not stored, and gone with the search.
   */
  const order = useMemo(
    () =>
      wanted === ""
        ? arranged
        : [...arranged].sort((a, b) => Number(a === ROSTER_SECTION) - Number(b === ROSTER_SECTION)),
    [arranged, wanted],
  );
  const sectionsById = useMemo(() => new Map(sections.map((x) => [x.id, x])), [sections]);
  /**
   * Whether a shelf is open on the screen. A search opens all of them, and everything that
   * follows from a shelf being open has to ask here. A match drawn on a shelf the viewer
   * still counted as shut was a tap that did nothing, and then opened the card minutes later
   * when the shelf was.
   */
  const shelfOpen = useCallback(
    (id: string) => wanted !== "" || !collapsed.has(id),
    [wanted, collapsed],
  );

  /** Take a finished set to the shelf its cards are on. */
  const shelfRefs = useRef(new Map<string, HTMLDivElement | null>());
  const [flashed, setFlashed] = useTransientId(1600);
  const reducedMotion = usePrefersReducedMotion();
  const shelfForTrophy = useCallback(
    (collection: string) => {
      const id = secretSectionId(collection);
      // No shelf when every card of the set is pinned upstairs, or the cards have
      // been traded away: the plaque stays a plain badge rather than a dead tap.
      return sectionsById.has(id) ? id : null;
    },
    [sectionsById],
  );
  const openShelf = useCallback(
    (id: string) => {
      if (collapsed.has(id)) toggle(id);
      setFlashed(id);
      // Across a frame, so an expanding shelf has laid out before we scroll to it.
      requestAnimationFrame(() => {
        const shelf = shelfRefs.current.get(id);
        // The focus goes too, or the next Tab of somebody on a keyboard is back up there.
        shelf?.querySelector("button")?.focus({ preventScroll: true });
        shelf?.scrollIntoView({
          behavior: reducedMotion ? "auto" : "smooth",
          block: "start",
        });
      });
    },
    [collapsed, toggle, reducedMotion, setFlashed],
  );

  // The sheet swipes what is on screen, in the order it is on screen. It used to
  // swipe the flat newest-pull-first list while the grid was already grouped, so
  // the next card of a swipe was rarely the one to the right of the last — and
  // once the shelves can be rearranged, and secrets can be pinned out of them,
  // that gap only widens.
  const visibleSecrets = useMemo(
    () =>
      order.flatMap((id) => {
        // A rolled-up shelf is not on screen. Walking the whole order meant
        // swiping past the end of an open shelf landed on a card from a
        // closed one — which is the opposite of what the comment above
        // promises and what the gesture looks like it is doing.
        if (!shelfOpen(id)) return [];
        const section = sectionsById.get(id);
        if (section?.kind === "secrets") return section.items;
        if (section?.kind === "favourites")
          return section.items.flatMap((f) => (f.kind === "secret" ? [f.card] : []));
        return [];
      }),
    [order, sectionsById, shelfOpen],
  );
  /** And the roster the same way, for the card's own page to go on from. */
  const visibleRoster = useMemo(
    () =>
      order.flatMap((id) => {
        if (!shelfOpen(id)) return [];
        const section = sectionsById.get(id);
        if (section?.kind === "roster") return rosterRows.map((p) => p.id);
        if (section?.kind === "favourites")
          return section.items.flatMap((f) => (f.kind === "roster" ? [f.row.id] : []));
        return [];
      }),
    [order, sectionsById, shelfOpen, rosterRows],
  );
  /**
   * Prints of the sets and of the roster stand here together because something was asked for. Each
   * kind is turned through on its own, so its count says which of the two it is a count of.
   */
  const bothKinds = !whole && visibleSecrets.length > 0 && visibleRoster.length > 0;
  /**
   * What the search found, both kinds of card together: theirs as they stand here with how many
   * copies that is, and a count of the rest.
   */
  const answers = useMemo(() => {
    const player = (p: (typeof rows)[number]) => ({
      id: rosterFavouriteId(p.id),
      copies: collected[p.id]?.count ?? 1,
      set: null,
    });
    const special = (s: OwnedSecret) => {
      const name = setName(s.collection);
      return {
        id: secretFavouriteId(s.id),
        copies: s.count,
        set: s.collection && name ? { id: s.collection, name } : null,
      };
    };
    const mine = order.flatMap((id) => {
      const section = sectionsById.get(id);
      if (section?.kind === "favourites")
        return section.items.map((f) => (f.kind === "roster" ? player(f.row) : special(f.card)));
      if (section?.kind === "secrets") return section.items.map(special);
      return section?.kind === "roster"
        ? rosterRows.filter((p) => !isLocked(p.id)).map(player)
        : [];
    });
    return {
      mine: mine.map(({ id }) => id),
      copies: mine.reduce((sum, { copies }) => sum + copies, 0),
      sets: mine.map(({ set }) => set),
      missing: rosterRows.filter((p) => isLocked(p.id)).length,
    };
  }, [order, sectionsById, rosterRows, isLocked, collected, setName]);
  // Only once both halves are in. "1 still to find" over a read that is still out, or never came, is
  // a claim about a card that may well be theirs.
  const answered = wanted !== "" && held !== null && !rosterFailed && (!actor || !!secrets.data);

  const [editingStage, setEditingStage] = useState(false);
  const faceUp = useMemo(() => rows.filter((p) => !isLocked(p.id)), [rows, isLocked]);
  const showcase = useStage({
    actor,
    eventId,
    waiting: shelfWaiting,
    rosterUnread: !mine.countKnown || !rosterRead,
    roster: faceUp,
    faces: cards.data,
    collected,
    secrets,
    // Nobody has chosen yet: their favourites first, then whatever came last.
    suggested: favouriteIds,
  });
  const {
    held: heldCards,
    staged,
    ids: stagedNow,
    editor: stageEditor,
    missing: stageMissing,
    coming: stageComing,
  } = showcase;
  const display = useDisplayPin(showcase);
  const displayEdit = useDisplayEdit(showcase);
  const quiet = useQuietStage(actor, eventId);
  /** The Showcase has a way in on the fan as well, and that one keeps its own place. */
  const [shownFromView, setShownFromView] = useState(false);
  const viewButton = useFocusBack(
    viewSheetOpen || (shownFromView && quiet.open?.showcase === true),
  );
  const sortButton = useFocusBack(sortSheetOpen);
  // Where a line-up began, also when it was left for a player's page on the way: this vault is
  // a new one by then, and no longer knows which button it was.
  const showButton = useFocusBack(quiet.open?.still === true && !quiet.open.showcase);
  const onShowcase = quiet.open?.showcase ?? false;
  const onDisplay = (ids: readonly string[]) =>
    displayCards(ids, {
      roster: faceUp,
      secrets: ownedSecrets,
      bundle,
      art: cards.data,
      eventBack: universalBack(cardBack.data?.urls),
      rarities,
      collected,
      completed: myCompleted,
    });
  /** Whether what stands on either stage is all of it. */
  const stageRead =
    shelfWaiting || secrets.isLoading ? "waiting" : prints === null ? "failed" : "known";
  const lineUp = quiet.open ? onDisplay(quiet.open.ids) : [];
  const cannotSay = (secrets.isError && !secrets.data) || (filter !== "all" && !mine.countKnown);
  const rereadCards = () => {
    if (!secrets.data) void secrets.refetch();
    if (!mine.countKnown) mine.recount();
    if (!rosterRead) void refetch();
  };
  const visit = {
    roster: !shelfWaiting && !rosterFailed && rows.length > 0,
    online: !offline,
    offers: tradeUnread,
    linking: sync.status === "syncing" || sync.status === "error",
    account: { signedIn: !!account.user, loading: account.loading },
    wasMember,
    member: !!member,
    actor,
    pack: packProgress.state,
    dealt: packWaiting,
    prints,
    packsOpened: mine.statsKnown ? mine.packsOpened : null,
  };
  const invited = isFirstVisit(visit);
  /** Nothing to draw the roster as yet: what they hold, or whether this is a first visit. */
  const rosterWaiting = shelfWaiting || mayBeFirstVisit(visit);
  /**
   * The sets are still being read. The roster is there first and stands under them, so without a
   * place held for them it is the whole binder for a moment, and then gone off the screen.
   */
  const setsComing = secrets.isLoading && whole && first !== ROSTER_SECTION;
  // For somebody who has not opened a pack, and is deciding by who is in it. There is no search
  // of the binder yet, because there is nothing in the binder.
  const someone = invited ? query.trim() : "";
  const looking = vaultSearch(someone);
  const found = looking ? rosterRows.filter((p) => looking(p.participant.name)) : rosterRows;

  // Back from a card's page: name its sleeve before the browser takes its second picture,
  // so the card goes home rather than away. See card-flight.ts. And the focus with it, for
  // whoever went out with a keyboard and would otherwise be back at the top of the page.
  useLayoutEffect(() => {
    if (rosterWaiting) return;
    comeHome()?.closest("a")?.focus({ preventScroll: true });
  }, [rosterWaiting]);

  /**
   * The open shelf, or the strip's snapshot, as the viewer draws it.
   *
   * Empty while nothing is open, rather than kept warm: every entry carries a
   * built SecretBackPanel element, and there is no reason to build thirteen of
   * them on every render of a page whose viewer is shut.
   *
   * Secrets wear the same deck back as every other card — these are universal
   * backs, so the per-card `back_path` is deliberately not read here.
   */
  const openSecretCards: ViewerCard[] = useMemo(() => {
    if (!openSecret) return [];
    const eventBack = universalBack(cardBack.data?.urls);
    return (openSecret.cards ?? visibleSecrets).map((c) =>
      secretViewerCard(c, {
        eventBack,
        completed: !!c.collection && myCompleted.has(c.collection),
      }),
    );
  }, [openSecret, visibleSecrets, cardBack.data?.urls, myCompleted]);

  /**
   * The open secret, once it is known to still be there.
   *
   * Follows the card by id, not by the index it was opened at. The shelves' list
   * is live and reorders under the viewer: pinning from its own menu lifts the
   * card out of its shelf, and an index kept across that points at a neighbour,
   * so the sheet swapped to a different card the moment you pinned this one. Null
   * only when the card is truly gone from the list — traded away, or its shelf
   * rolled up — and both the viewer and the chrome below read this rather than
   * `openSecret`: a viewer that renders nothing while presentation mode still
   * holds the nav inert is a screen with no way off it.
   */
  const openSecretIndex = (() => {
    if (!openSecret) return null;
    // The same card can be in there twice, once at each of its levels.
    if (openSecretCards[openSecret.index]?.id === openSecret.id) return openSecret.index;
    const at = openSecretCards.findIndex((c) => c.id === openSecret.id);
    return at >= 0 ? at : null;
  })();
  // Gone from the list is closed, and not merely out of sight: a card left open here would
  // come back up by itself the next time its shelf did.
  const secretGone = openSecret !== null && openSecretIndex === null;
  const { back: closeSecret } = cardStep;
  useEffect(() => {
    if (secretGone) closeSecret();
  }, [secretGone, closeSecret]);
  /**
   * The secrets the "new since" strip is showing, in the order it shows them.
   *
   * Its own list because the strip is not a shelf: `visibleSecrets` walks open
   * shelves, and a secret that arrived this morning is very often filed in one
   * that is rolled up. Resolved against `ownedSecrets` rather than built from the
   * acquisitions response, because the sheet wants a full OwnedSecret — the level,
   * the count, the people count — and every one of those numbers is already in
   * hand here. None of them comes from the new server function, which is what
   * keeps a counting number off that wire entirely.
   */
  const stripSecrets = useMemo(() => {
    const byId = new Map(ownedSecrets.map((c) => [c.id, c]));
    const seen = new Set<string>();
    const out: OwnedSecret[] = [];
    for (const a of acquisitions.data?.secrets ?? []) {
      if (!isNewSince(a.acquiredAt, lastSeen)) continue;
      // One tile per CARD. Two pulls of the same secret inside the window are one
      // arrival wearing a ×2, not two tiles of the same picture.
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      const owned = byId.get(a.id);
      // A pull whose card has not landed in getMySecrets yet — the two queries
      // settle independently — is skipped rather than half-drawn.
      if (owned) out.push(owned);
    }
    return out;
  }, [acquisitions.data, lastSeen, ownedSecrets]);

  /**
   * The strip itself, shaped for drawing.
   *
   * EVERY COUNT IS TAKEN HERE, from the collection this page has already
   * reconciled: `collected[id].count` for a roster card and
   * `OwnedSecret.count` for a secret. The server sends neither, and it must not —
   * a count on that response is one careless addition away from being a count of
   * the set. §12 asks for exactly these two predicates.
   */
  const newCards = useMemo<NewSinceItem[]>(() => {
    const data = acquisitions.data;
    // `ready` as well as the data: every roster label is a COPY COUNT off the
    // reconciled collection, and before that lands `collected` is empty. Drawing
    // then would label a card you hold three of as NEW, which is worse than
    // drawing the strip a beat later — and it is the label, not the tile, that
    // this whole row is for.
    if (!data || !ready) return [];

    // Both kinds in one list, ordered by when they landed. Concatenating them
    // instead put every roster tile ahead of every secret however they actually
    // interleaved, so a secret pulled after a trade still read as older.
    const entries: { at: string; item: NewSinceItem }[] = [];

    // Several copies of one player inside the window are one arrival, at its newest.
    const landed = new Map<string, RosterAcquisition[]>();
    for (const a of data.roster) {
      // The "since you looked" half, applied here rather than in the query: it is
      // what makes dismissing the strip instant and free, and what stops the open
      // secret sheet losing the card underneath it when somebody does.
      if (!isNewSince(a.acquiredAt, lastSeen)) continue;
      landed.set(a.eventParticipantId, [...(landed.get(a.eventParticipantId) ?? []), a]);
    }
    for (const [id, arrivals] of landed) {
      const p = bundle?.participants.find((x) => x.id === id);
      if (!p) continue;
      const copies = collected[id]?.count ?? 1;
      entries.push({
        at: arrivals[0]!.acquiredAt,
        item: {
          kind: "roster",
          id,
          name: p.participant.name,
          url: cards.data?.[id]?.front ?? null,
          copies,
          // What the older copies wear is only known if there are none.
          known: arrivals.length >= copies ? "all" : "new",
          looks: finishesOf(arrivals, rarities.get(id) ?? rarityStyle("base")),
        },
      });
    }

    // FIRST match wins, not last. The rows arrive newest-first and a Map built
    // from entries keeps the LAST value for a repeated key — so a secret pulled
    // twice inside the window would be sorted by its older arrival while
    // `stripSecrets`, which dedupes by keeping the first, drew the newer one.
    const arrivedAt = new Map<string, string>();
    for (const a of data.secrets) {
      if (!arrivedAt.has(a.id)) arrivedAt.set(a.id, a.acquiredAt);
    }
    for (const c of stripSecrets) {
      entries.push({ at: arrivedAt.get(c.id) ?? "", item: secretArrival(c) });
    }

    return entries.sort((a, b) => b.at.localeCompare(a.at)).map((e) => e.item);
  }, [acquisitions.data, bundle, cards.data, collected, lastSeen, rarities, ready, stripSecrets]);

  /** Acted on, so there is nothing new any more. A look alone never does this. */
  const dismissNew = useCallback(() => markVaultSeen(), []);

  const takeCardStep = cardStep.take;
  const openNewCard = useCallback(
    (item: NewSinceItem) => {
      // Before opening, not after: a roster tap navigates away, and a write that
      // waited for the next render would never happen.
      const index = stripSecrets.findIndex((c) => c.id === item.id);
      // Snapshot before the mark, because the mark is what empties `stripSecrets`.
      const card = stripSecrets[index];
      if (card) {
        // "View both" is that card at both of its levels, the better one up first.
        const both = manyLooks(item);
        setOpenSecret({
          cards: both ? atEachLevel(card).reverse() : stripSecrets,
          index: both ? 0 : index,
          id: item.id,
        });
        takeCardStep();
      }
      markVaultSeen();
    },
    [stripSecrets, takeCardStep],
  );

  const setsDone = {
    sets: myTrophies,
    emblem: (set: CollectionTrophy) => (
      <SetEmblem
        collection={set.collection}
        name={set.label}
        cards={ownedSecrets}
        sets={collections}
      />
    ),
    shelfOf: shelfForTrophy,
    onOpen: openShelf,
  };

  // Beside its text instead of on the art, the star goes to the bottom corner: the name is the
  // line that needs the whole width, the ones under it do not.
  const starCorner = (lone: boolean) =>
    cn("absolute right-0 z-[1]", lone && view !== "gallery" ? "bottom-0" : "top-0");

  // Three across there is no room beside a name for the number of copies: it cost the name its
  // second line's worth. It stands with the level instead.
  const secretTile = (s: OwnedSecret, onOwnShelf: boolean, lone: boolean) => {
    const tight = view === "compact" && !lone;
    const rarity = secretFoil(s.foil, s.borderFx, s.tier);
    const favourite = secretFavouriteId(s.id);
    const caption = secretTierLabel(s.tier);
    const copies = s.count > 1 ? `${s.count} copies` : null;
    const count = copies && <span className="nf-tile-count">×{s.count}</span>;
    const held = heldByLabel(s.ownerCount);
    const people = peopleLine(s.people);
    // The reason it is here, when what was typed is neither its name nor anybody on it.
    const foundBy = namesFoundBy(asking, {
      name: s.name,
      people: s.people ?? [],
      aliases: s.aliases ?? [],
      set: setName(s.collection),
    }).join(", ");
    return (
      <div key={s.id} className="nf-tile relative">
        {/* The caption and what is left over open the card as well as the art does. Beside a
            name that answers on every roster tile, one that does nothing reads as broken. */}
        <button
          type="button"
          className="nf-tile-link group"
          onClick={(e) => {
            // Safari leaves a tapped button without it, and the viewer hands it back on closing.
            e.currentTarget.focus({ preventScroll: true });
            // Together, as the browser may hold the change of screens back for a frame or two. A
            // Back in between would take the step away from a card that then opens without one.
            flyCard(favourite, "open", () => {
              setOpenSecret({ cards: null, index: visibleSecrets.indexOf(s), id: s.id });
              cardStep.take();
            });
          }}
          // One sentence again: the art and the caption both say the name.
          aria-label={[s.name, people, foundBy, wanted && IN_VAULT, caption, copies, held]
            .filter(Boolean)
            .join(", ")}
        >
          <div className="nf-sleeve" data-flight={favourite}>
            <HoloCard
              frontUrl={s.artUrl}
              backUrl={null}
              name={s.name}
              rarity={rarity}
              intensity="subtle"
              interactive={false}
            />
          </div>
          <div className="nf-tile-cap">
            <span className="nf-tile-name group-hover:text-primary">{s.name}</span>
            {!tight && count}
          </div>
          {/* In every view once somebody searches: it can be the whole reason this card is here. */}
          {((people && (!tight || wanted)) || foundBy) && (
            <div className="nf-tile-people">
              {people}
              {foundBy && <div>{foundBy}</div>}
            </div>
          )}
          {/* The level of your copy, in its own colour. The pips are the thing that is actually
              read at this size, and the word stands beside them and not under: two lines for one
              fact pushed the word behind the pack on the dock. */}
          {tight && !wanted ? (
            <div className="nf-tile-level">
              <LevelPips tier={s.tier} />
              {count}
            </div>
          ) : (
            <div className="nf-tile-meta">
              {wanted && <div className="text-mint">{IN_VAULT}</div>}
              {/* Wraps outright rather than clamping like the name above it: this line is
                  one of five fixed captions, so a second line is the worst it can cost. */}
              <div
                className="flex flex-wrap items-center gap-x-1.5"
                style={{ color: secretTierStyle(s.tier).accent }}
              >
                <LevelPips tier={s.tier} />
                {caption}
                {tight && count}
              </div>
              {held && <div>{held}</div>}
              {/* Only off its own shelf: a favourite leaves its set's shelf for the pinned
                  one and would otherwise arrive with nothing left saying where it is from. */}
              {!onOwnShelf && <SetChip collection={s.collection} className="mt-1" />}
            </div>
          )}
        </button>
        {/* A sibling, never a child, for the reason the roster tile below gives. */}
        <FavouriteButton
          name={s.name}
          on={isFavourite(favourite)}
          onToggle={() => togglePin(favourite)}
          className={starCorner(lone)}
        />
      </div>
    );
  };

  // eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it
  const rosterTile = (p: (typeof rows)[number], lone: boolean) => {
    const urls = cards.data?.[p.id];
    const rarity = rarities.get(p.id) ?? rarityStyle("base");
    const name = p.participant.name;
    const locked = isLocked(p.id);
    const copies = collected[p.id]?.count ?? 0;
    const favourite = rosterFavouriteId(p.id);
    const collectors = heldByLabel(pullCounts.data?.[p.id]);
    // The reason it is here, when what was typed is their nickname or their team.
    const foundBy = namesFoundBy(asking, {
      name,
      people: [],
      aliases: playerKnownAs(p.participant),
      set: "Roster",
    }).join(", ");
    const tileBadge = cardBadge(
      { label: rarity.label, reason: "", accent: rarity.accent },
      locked ? "standard" : toEdition(collected[p.id]?.edition),
    );
    const finishColor = tileBadge.isEdition
      ? tileBadge.color
      : rarity.tier === "base"
        ? undefined
        : rarity.border;
    return (
      <div key={p.id} className="nf-tile relative">
        {/* `?view=1` is what makes a tap show the CARD (§6) rather than the
            stats page it used to land on. Still a real Link: it is a shareable
            address, it right-clicks, and Back off the viewer returns to this
            shelf scrolled where it was left. */}
        <Link
          to="/players/$id"
          params={{ id: p.id }}
          search={{ view: 1 }}
          state={{ binder: visibleRoster, amongSets: bothKinds }}
          onClick={() => takeOff(favourite)}
          className="nf-tile-link group"
          // One sentence, and the parts of it out of the way. Read piece by piece, a card back
          // with its caption under it says the name twice and that it is missing twice.
          aria-label={
            locked
              ? [name, foundBy, held !== null && "missing from your Vault", collectors]
                  .filter(Boolean)
                  .join(", ")
              : undefined
          }
        >
          {/* The link survives the lock: the detail page is gated too, and
              it is where someone finds out what they are missing. */}
          <div className="nf-sleeve" data-flight={favourite}>
            {locked ? (
              <LockedCard
                back={cardBack.data?.urls ?? null}
                name={name}
                inGrid
                className="opacity-45 grayscale transition-opacity group-hover:opacity-80"
              />
            ) : (
              <HoloCard
                frontUrl={urls?.front ?? null}
                backUrl={null}
                name={name}
                rarity={rarity}
                // The finish belongs to your copy, so it comes from the
                // collection, not the roster row. Same expression the label
                // below uses — the two must never disagree. It is already the
                // best copy you hold: resync_card_pull writes card_pulls.edition
                // as the top-ranked edition across every row in card_copies.
                edition={toEdition(collected[p.id]?.edition)}
                intensity="subtle"
              />
            )}
          </div>
          <div className="nf-tile-cap" aria-hidden={locked || undefined}>
            <span className="nf-tile-name group-hover:text-primary">{name}</span>
            {/* The one number that makes a card TRADEABLE (§5). Never on a locked slot:
                there is no copy to count, and a number there would say the slot is yours. */}
            {!locked && copies > 1 ? (
              <span className="nf-tile-count" aria-label={`${copies} copies`}>
                ×{copies}
              </span>
            ) : (
              !locked && (
                <Check
                  className="h-3.5 w-3.5 shrink-0 self-center text-mint"
                  aria-label="Collected"
                />
              )
            )}
          </div>
          {foundBy && (
            <div className="nf-tile-people" aria-hidden={locked || undefined}>
              {foundBy}
            </div>
          )}
          {(lone || view !== "compact" || wanted) && (
            <div className="nf-tile-meta" aria-hidden={locked || undefined}>
              {wanted && !locked && <div className="text-mint">{IN_VAULT}</div>}
              {/* On a special finish this is the metal, in its own colour — see cardBadge.
                  Wraps rather than truncates: "Missing from your Vault" is the line that says
                  the tile is a card you have not got. Whose vault is in the words, because
                  the line under it counts everybody's. And only once it is known: a read that
                  failed shuts every sleeve, and is no news about any of them. */}
              <div style={{ color: locked || !urls?.front ? undefined : finishColor }}>
                {locked
                  ? held !== null && "Missing from your Vault"
                  : urls?.front
                    ? tileBadge.headline
                    : "No card yet"}
              </div>
              {/* The league's number, not yours: its own line, so it never reads as one
                  statement with the tick above it. */}
              {collectors && <div>{collectors}</div>}
            </div>
          )}
        </Link>
        {/* A sibling of the Link, never a child: nested, every tap to pin a card
            would navigate to that card's page as well. Same lesson as the move
            buttons in vault-section.tsx. Not drawn on a locked slot — you cannot
            pin a card you have not seen, and there would be no copy to show. */}
        {!locked && (
          <FavouriteButton
            name={name}
            on={isFavourite(favourite)}
            onToggle={() => togglePin(favourite)}
            className={starCorner(lone)}
          />
        )}
      </div>
    );
  };

  /**
   * Every shelf in the one view. Not a shelf's own choice: it is how big you like cards,
   * and a binder whose pages were different sizes would be a strange binder.
   *
   * `lone` is a shelf with one card on it and nothing beside it, which is what most shelves
   * are in somebody's first week: the card on the left and its caption in the room that would
   * be empty. A second card, or the mystery slot, and it is a page like any other.
   */
  const cardGrid = (tiles: React.ReactNode, lone = false) => (
    <div className="nf-grid" data-view={view} data-lone={lone ? "" : undefined}>
      {tiles}
    </div>
  );

  const renderRosterBody = () => (
    <>
      {/* A failed roster read is not an empty roster. Placeholders otherwise
          cover the wait `shelfWaiting` describes above — every slot face-down
          because the answer is not in yet rather than because the card is
          unpulled; drawing the backs through it and popping the owned ones open
          is a reveal in the wrong place (see card-skeleton.tsx). After that, an
          empty roster and a roster whose every card is pinned upstairs look
          identical in the markup and mean different things, so they stay separate
          states. A filter nobody answers to never gets here: the shelf is gone. */}
      {rosterFailed ? (
        <div className="flex flex-col items-center gap-2 p-10 text-center text-sm text-muted-foreground">
          <p>Couldn&apos;t read the roster just now.</p>
          <button
            type="button"
            className="nf-btn nf-btn-alt nf-btn-sm"
            onClick={() => {
              refetch();
            }}
          >
            Try again
          </button>
        </div>
      ) : rosterWaiting ? (
        <>
          <p role="status" className="sr-only">
            Counting your collection…
          </p>
          {/* Where no pack was ever opened, the names are what is coming. */}
          {mayBeFirstVisit(visit) || (actor === null && !member) ? (
            <RosterNamesWaiting count={rows.length || SKELETON_TILES} />
          ) : (
            cardGrid(
              Array.from({ length: rows.length || SKELETON_TILES }, (_, i) => (
                <CardSkeleton key={i} />
              )),
            )
          )}
        </>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 p-8 text-center text-muted-foreground">
          <MascotPose pose="shrug" />
          No participants yet.
        </div>
      ) : rosterRows.length === 0 ? (
        <p className="p-6 text-center text-muted-foreground">Everybody is in your favorites.</p>
      ) : invited ? (
        <RosterNames
          query={query}
          onQuery={setQuery}
          players={found.map((p) => ({
            id: p.id,
            name: p.participant.name,
            heldBy: heldByLabel(pullCounts.data?.[p.id]),
            flight: rosterFavouriteId(p.id),
          }))}
          back={cardBack.data?.urls ?? null}
          onOpen={takeOff}
        />
      ) : (
        cardGrid(
          rosterRows.map((p) => rosterTile(p, rosterRows.length === 1)),
          rosterRows.length === 1,
        )
      )}
    </>
  );

  // A claim's reveal takes the whole screen the way the pack's ceremony does, so
  // it claims the chrome the same way. The card viewer is the same kind of
  // takeover but is NOT counted here: it mounts its own PresentationMode and its
  // own stage, and a second stage behind it would dim the room twice.
  const presenting = milestone.milestoneReveal !== null;

  // Under the set ticket, or first under "My Vault" when there is none or it was put further down.
  // It arrives late, so everything somebody may be reaching for stands above it: what it moves is
  // cards. Gone while searching, where the next thing under the field is what was found.
  const news = searching ? null : (
    <NewSinceStrip items={newCards} onOpen={openNewCard} onDismiss={dismissNew} className="mt-4" />
  );
  const newsUnderSets = order[0] === TROPHIES_SECTION && !rearranging;

  return (
    <div className="card-bg min-h-[var(--page-min-h)]">
      {/* The same viewer a roster card opens into, and deliberately WITHOUT a
          URL: players.$id.tsx is keyed on an event_participant id and could never
          address one of these, and an address is shareable — the one thing a
          secret card must not be. Somebody can still show you their phone; that
          is the intended and only channel.

          A sibling of the column below rather than a child, because that column
          goes `inert` while this is up: every shelf behind a full-screen card is
          still in the tab order and the accessibility tree otherwise. */}
      {openSecretIndex !== null && (
        <HeldCardViewer
          cards={openSecretCards}
          index={openSecretIndex}
          // The list travels with the index, so a swipe out of a card opened from
          // the strip keeps swiping the strip rather than jumping into the shelves
          // halfway through.
          onStep={(index) =>
            setOpenSecret((prev) => ({
              cards: prev?.cards ?? null,
              index,
              id: openSecretCards[index]?.id ?? prev?.id ?? "",
            }))
          }
          onClose={cardStep.back}
          counts={bothKinds && !openSecret?.cards ? "Sets" : undefined}
          display={display}
          mine={ownedSecrets}
        />
      )}
      <ShowcaseDisplay
        quiet={quiet}
        cards={onShowcase ? onDisplay(stagedNow) : []}
        stage={stageEditor}
        missing={stageMissing}
        edit={displayEdit}
        onRetry={rereadCards}
        read={stageRead}
      />
      <QuietDisplay
        quiet={quiet}
        cards={lineUp}
        read={stageRead}
        onRetry={rereadCards}
        // Here for both kinds, and on the stage's own place in the history: a player's page is
        // one step further, and Back from that one is this card again as well.
        details={(viewer) => (
          <HeldCardViewer
            {...viewer}
            display={display}
            mine={ownedSecrets}
            binder={visibleRoster}
          />
        )}
      />
      <div
        className="mx-auto max-w-[1270px] px-page-x pb-8 pt-3 wide:pt-7"
        inert={openSecretIndex !== null || quiet.open !== null}
      >
        {/* The same banner five other screens show. This one watches the event
          channel too and said nothing at all when it went down — a frozen
          screen with no signal is the exact failure the health states exist
          for. Silent while a reveal has the screen, as on the pack. */}
        {!presenting && (realtimeDegraded || Boolean(error)) && (
          <FeedDegradedBanner className="mb-4" />
        )}
        <PresentationMode active={presenting} />
        {milestone.milestoneReveal && (
          <MilestoneReveal
            milestone={milestone.milestoneReveal.milestone}
            streak={milestone.milestoneReveal.streak}
            card={milestone.milestoneReveal.card}
            tierFloor={milestone.milestoneReveal.tierFloor}
            duplicate={milestone.milestoneReveal.duplicate}
            film={introOf(ownedSecrets, milestone.milestoneReveal.card.id)}
            universalBack={universalBack(cardBack.data?.urls)}
            onDone={milestone.dismiss}
          />
        )}

        {/* Signed in with no player yet: their pulls are filed against this
            handset and nobody can trade with them until they name themselves.
            The vault is where they land, so it is where the prompt belongs. */}
        <CollectorSignupGate className="mb-5" />
        <div className="nf-vault">
          <aside className="nf-rail min-w-0" aria-label="Your display and today's pack">
            {invited ? (
              <FirstPack
                names={rows.map((p) => p.participant.name)}
                guest={!member}
                // All of them, so a name typed into the search under it does not get to
                // decide who that is.
                onSeeAll={() => {
                  setQuery("");
                  openShelf(ROSTER_SECTION);
                }}
              />
            ) : (
              <>
                <TodayCard
                  pack={packProgress}
                  packWaiting={packWaiting}
                  step={step}
                  back={cardBack.data?.urls ?? null}
                  nextPackAt={nextPackAt}
                  now={packProgress.now}
                  streak={streak}
                  streakPending={streakPending}
                  waiting={milestone.waiting}
                  canClaim={streak?.canClaim ?? false}
                  claiming={milestone.claiming}
                  claimError={milestone.claimError}
                  offline={offline}
                  onClaim={() => {
                    if (milestone.claimable) void milestone.claim(milestone.claimable.days);
                  }}
                  tradeUnread={tradeUnread}
                >
                  {/* A search is for finding one card, Compact is for seeing all of them and Gallery
                      for a whole print at a time, so none of them has the cards standing over it:
                      View has the Showcase there. And nobody who holds nothing is asked to arrange
                      it. */}
                  {searching || view !== "binder" ? null : stageComing ? (
                    <div className="nf-stage-waiting" />
                  ) : (
                    heldCards.length > 0 && (
                      <ShowcaseStage
                        cards={staged}
                        line={stageEditor.line}
                        late={stageMissing}
                        onOpen={(id) => quiet.show(stagedNow, id, stageEditor.line)}
                        onShow={() => {
                          setShownFromView(false);
                          quiet.present();
                        }}
                        onEdit={stageEditor.start ? () => setEditingStage(true) : undefined}
                        editing={editingStage}
                        edited={<DisplayEdited edit={displayEdit} />}
                      />
                    )
                  )}
                </TodayCard>
                <VaultNotices
                  isMember={!!member}
                  signedIn={!!account.user}
                  known={identityKnown(member, account, sync)}
                  wasMember={wasMember}
                  syncError={sync.status === "error" ? sync.message : null}
                />
              </>
            )}
          </aside>

          <div className="min-w-0">
            {!invited && (
              <VaultHero
                summary={ownedLine(prints)}
                actions={
                  <>
                    <button
                      type="button"
                      className="nf-tool"
                      aria-label={searching ? "Close the search" : "Find in your vault"}
                      aria-expanded={searching}
                      onClick={() => {
                        setAsked(true);
                        setSearching((on) => !on);
                        if (!searching) setSearchId(newSeed());
                        setQuery("");
                      }}
                    >
                      {searching ? "Close" : "Find"}
                    </button>
                    <button
                      ref={viewButton}
                      type="button"
                      className="nf-tool"
                      aria-haspopup="dialog"
                      onClick={() => setViewSheetOpen(true)}
                    >
                      {/* Which of them it is now, without opening the list to find out. Not on the
                          narrowest phones: there it pushed all three onto a line of their own. */}
                      <ViewSign aria-hidden className="h-4 w-4 shrink-0 max-[23.4rem]:hidden" />
                      View
                    </button>
                    <VaultSortTool
                      ref={sortButton}
                      onOpen={() => setSortSheetOpen(true)}
                      active={sort !== "name" || filter !== "all"}
                    />
                  </>
                }
              >
                {searching && (
                  <>
                    <input
                      type="search"
                      autoFocus={asked}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      aria-label="Find a card or a person"
                      placeholder="Find a card or a person"
                      className="nf-field mt-3"
                    />
                    <VaultResults
                      showRef={showButton}
                      mine={answered ? answers.mine.length : 0}
                      copies={answers.copies}
                      sets={answered ? answers.sets : []}
                      missing={answered ? answers.missing : 0}
                      onShow={() => quiet.lineUp(answers.mine)}
                    />
                  </>
                )}
                {filter !== "all" && (
                  <button
                    type="button"
                    className="nf-chip nf-chip-on mt-3"
                    onClick={() => setFilter("all")}
                  >
                    {VAULT_FILTERS.find((f) => f.key === filter)?.label} only
                    <X aria-hidden className="h-4 w-4" />
                    <span className="sr-only">Show every card</span>
                  </button>
                )}
              </VaultHero>
            )}
            {/* A failed secrets read renders no shelves, which reads as "my secrets
            are gone". Say it failed instead. Deliberately silent on how many
            cards or sets exist: that count is withheld. Only when there is
            nothing to show: a background refetch that fails keeps the last good
            data on screen, and a "couldn't read" banner over visible shelves
            would contradict them. */}
            {secrets.isError && !secrets.data && (
              <ReadFailed
                says="Couldn't read your secrets just now."
                onRetry={() => void secrets.refetch()}
              />
            )}
            {/* The other half, and only a member's: with that read failed the sleeves below are
                shut because nobody could say, and not because anything is missing. */}
            {ready && !mine.countKnown && (
              <ReadFailed
                says="Couldn't check your roster cards just now."
                onRetry={mine.recount}
              />
            )}

            {/* Secrets keep shelves of their own rather than being interleaved into
            the roster: half the sorts read a field a secret does not have,
            and editorially a secret is not a roster card. Now that the shelves
            sit as peers, the accent on their headers is what says so. Nothing is
            rendered at zero — no header, no slots, no silhouettes. An unpulled
            secret is not "missing", it is unknown. */}
            {!newsUnderSets && news}
            {order.map((id, i) => {
              const section = sectionsById.get(id);
              if (!section) return null;
              return (
                <Fragment key={id}>
                  {section.kind === "roster" && setsComing && (
                    <ShelfWaiting>
                      {cardGrid(
                        Array.from({ length: WAITING_TILES }, (_, tile) => (
                          <CardSkeleton key={tile} />
                        )),
                      )}
                    </ShelfWaiting>
                  )}
                  {/* Scroll target for the finished sets, plus a brief ring so it is
                    obvious which shelf you just landed on. */}
                  <div
                    ref={(el) => {
                      shelfRefs.current.set(id, el);
                    }}
                    className={cn(
                      // Clears the sticky site header (4rem + its safe-area inset) plus
                      // a little air: scrollIntoView({block:"start"}) otherwise lands the
                      // shelf's title underneath it.
                      "scroll-mt-[calc(4rem+env(safe-area-inset-top)+1rem)] rounded-xl transition-shadow wide:scroll-mt-24",
                      flashed === id && "ring-2 ring-primary/60",
                    )}
                  >
                    {section.kind === "trophies" && !rearranging ? (
                      <SetIndex {...setsDone} />
                    ) : (
                      <VaultSection
                        title={section.title}
                        meta={section.meta}
                        accent={section.kind === "secrets" ? section.accent : undefined}
                        open={shelfOpen(id)}
                        onOpenChange={() => toggle(id)}
                        canMoveUp={i > 0}
                        canMoveDown={i < order.length - 1}
                        onMove={(delta) => move(id, delta)}
                        // The order of two shelves out of five says nothing about the other three.
                        rearranging={rearranging && whole}
                        heldOpen={wanted !== ""}
                      >
                        {section.kind === "roster" ? (
                          renderRosterBody()
                        ) : section.kind === "trophies" ? (
                          <SetList {...setsDone} />
                        ) : section.kind === "favourites" ? (
                          // Both kinds of card land on one shelf, each drawn by the
                          // renderer it would have had downstairs, so a pinned card
                          // looks like itself rather than like a third thing.
                          cardGrid(
                            section.items.map((f) =>
                              f.kind === "roster"
                                ? rosterTile(f.row, section.items.length === 1)
                                : secretTile(f.card, false, section.items.length === 1),
                            ),
                            section.items.length === 1,
                          )
                        ) : (
                          cardGrid(
                            <>
                              {section.items.map((card) =>
                                secretTile(card, true, section.items.length === 1 && !section.more),
                              )}
                              {/* The one exception to this feature's silence, and only
                                in this exact shape: ONE tile at the end of an open
                                set, whether one card is left in it or twenty.

                                That is what keeps it from leaking. A slot per
                                missing card would be the set size written out in
                                silhouettes; a number on this tile would be the set
                                size written out in digits. One tile says only "this
                                set is not finished", which the shelf's own absence
                                from the Complete shelf already says out loud.

                                Not the unsorted pile, which is not a set and has
                                nothing more to come — and not a set you have
                                finished, where the trophy has already given you the
                                size and there is no horizon left to point at.

                                And not for a guest at all, which is the awkward
                                one. A completion trophy is the ONLY thing that can
                                tell a client a set is finished — the size is never
                                sent, deliberately — and a guest has no trophies by
                                design; claim_guest_secrets banks them the moment
                                they put a name to the phone. So a guest who really
                                had finished a set would be promised another card
                                that does not exist. There is no client-side way to
                                know, and a horizon that might be a lie is worse
                                than no horizon. */}
                              {section.more && <MysterySlot back={cardBack.data?.urls ?? null} />}
                            </>,
                            section.items.length === 1 && !section.more,
                          )
                        )}
                      </VaultSection>
                    )}
                  </div>
                  {i === 0 && newsUnderSets && news}
                </Fragment>
              );
            })}
            {/* Silent over a read that failed: that has its own words above, and "none" would
                be a claim about cards nobody could count. Except about a name: the roster is
                public, so whether anybody on it is called that is known either way. */}
            {!whole && order.length === 0 && !cannotSay && (
              <VaultEmpty
                filter={filter}
                query={searching ? query : ""}
                searchId={searchId}
                counting={Boolean(actor) && !secrets.data}
                onClearSearch={() => setQuery("")}
                onShowAll={() => setFilter("all")}
              />
            )}
          </div>
        </div>
        {/* Gone with the Showcase up, and not on its way out under it: until it is, everything
            but the sheet is hidden from a screen reader, and that would be the Showcase. */}
        {!quiet.open && (
          <VaultViewSheet
            open={viewSheetOpen}
            onOpenChange={setViewSheetOpen}
            view={view}
            onView={setView}
            onShowcase={() => {
              setShownFromView(true);
              quiet.present();
            }}
          />
        )}
        <VaultSortSheet
          open={sortSheetOpen}
          onOpenChange={setSortSheetOpen}
          sort={sort}
          onSort={(next: VaultSort) => {
            setSort(next);
            // Pressing Shuffle again is a NEW order, not a no-op — which is the
            // one way this control differs from the other five.
            if (next === "shuffle") setShuffleSeed(newSeed());
          }}
          filter={filter}
          onFilter={setFilter}
          rearranging={rearranging && whole}
          onRearranging={setRearranging}
          someHidden={!whole}
        />

        <ShowcaseSheet
          open={editingStage}
          onOpenChange={setEditingStage}
          stage={stageEditor}
          onSave={displayEdit.onSave}
          onRetry={rereadCards}
        />
      </div>
    </div>
  );
}

export default PlayersPage;
