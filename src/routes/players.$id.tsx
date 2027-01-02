import { cardUrlsKey } from "@/lib/query-keys";
import {
  createFileRoute,
  Link,
  notFound,
  useCanGoBack,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowLeftRight,
  Expand,
  GitCompareArrows,
  Link as LinkIcon,
  Medal,
  MoreHorizontal,
  QrCode,
  Rotate3d,
  Share2,
  Smartphone,
  Star,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEventBundle } from "@/hooks/use-event-bundle";
import { useEventCardBack, useEventPhotoUrls, useEventCardUrls } from "@/hooks/use-photo-urls";
import { HoloCard, NO_FLICK, type HoloGestures } from "@/components/holo-card";
import { IntroductionChip, IntroductionReplay } from "@/components/introduction-replay";
import { TierScope } from "@/components/tier-scope";
import { LockedCard, LOCKED_RARITY, LOCKED_EDITION } from "@/components/locked-card";
import { cardBadge, editionRank, editionStyle, toEdition } from "@/lib/card-edition";
import { ZoomPanFrame } from "@/components/zoom-pan-frame";
import { useCardGyro } from "@/hooks/use-card-gyro";
import { useIntroductionReplay } from "@/hooks/use-introduction-replay";
import { ShareCard, type ShareCardData } from "@/components/share-card-graphic";
import { CardBackPanel } from "@/components/card-back-panel";
import { CardSocial } from "@/components/card-social";
import { FieldComparison } from "@/components/field-comparison";
import { RosterFilmstrip } from "@/components/roster-filmstrip";
import { badgeFor } from "@/components/card-badge";
import { CardLine } from "@/components/card-line";
import { PrintDetails, rosterPrintFacts } from "@/components/print-details";
import { ShowcaseSpot } from "@/components/showcase-spot";
import { CardStage } from "@/components/card-stage";
import { LineFact } from "@/components/line-row";
import { useCardPullCounts } from "@/hooks/use-card-pulls";
import { rosterFavouriteId, useVaultFavourites } from "@/lib/vault-favourites";
import { heldByLabel } from "@/lib/card-pulls";
import { backToBinder } from "@/lib/binder-place";
import { MissingCard } from "@/components/missing-card";
import { usePackToday } from "@/hooks/use-pack-today";
import { CardCompare } from "@/components/card-compare";
import { useAlsoHeld } from "@/components/also-held";
import { useCardLooks } from "@/components/card-looks";
import { CardViewer, type ViewerCard } from "@/components/card-viewer";
import { rosterViewerCard } from "@/components/viewer-cards";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMySecrets, useSecretActor } from "@/hooks/use-daily-secret";
import { useDisplayPin } from "@/hooks/use-display-pin";
import { FLIGHT_NAME, nowShowing } from "@/lib/card-flight";
import { useStage } from "@/hooks/use-stage";
import { useMyCollection } from "@/hooks/use-my-collection";
import { useMemberSession } from "@/lib/member-token";
import { PackStats } from "@/components/pack-stats";
import { StatTile } from "@/components/stat-tile";
import { useEventSocial, useEventAwards } from "@/hooks/use-event-social";
import { useCollectionTrophies } from "@/hooks/use-collection-trophies";
import { trophiesFor, trophySizeLabel, TROPHY_RARITY } from "@/lib/collection-trophies";
import { useCountUp } from "@/hooks/use-count-up";
import { awardCategory } from "@/lib/awards";
import { rarityMap, rarityStyle, type Rarity } from "@/lib/card-rarity";
import { cardStats } from "@/lib/card-stats";
import { playFlip, useCardSfx } from "@/lib/card-sfx";
import { useCardExport } from "@/hooks/use-card-export";
import { formatTime } from "@/lib/format";
import { FeedDegradedBanner } from "@/components/feed-state";
import { acquisitionWindow } from "@/lib/vault-last-seen";
import { useRecentAcquisitions } from "@/hooks/use-recent-acquisitions";
import { useRevealCue } from "@/hooks/use-reveal-cue";
import { tradeAsk } from "@/lib/trade-ask";
import { setTradeIntent } from "@/lib/trade-intent";

// The card sits on a page that still has to scroll under a thumb.
const PAGE_CARD: HoloGestures = { ...NO_FLICK, pageScroll: true };
const PAGE_CARD_GYRO: HoloGestures = { ...PAGE_CARD, gyro: true };

const WHAT_A_LINK_SHOWS =
  "The card stays face down until you find it. Open a free pack and see who you get.";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The roster cards on the binder somebody tapped this one in, in the order they stood. */
    binder?: readonly string[];
    /** That binder was searched or filtered, and showed prints of the sets beside these. */
    amongSets?: boolean;
  }
}

export const Route = createFileRoute("/players/$id")({
  head: () => ({
    meta: [
      { title: "Player Card — Nobody Famous" },
      // Said to whoever the link is sent to. It used to promise them a card to flip, and
      // without that card in their own collection what opens is its back.
      { name: "description", content: WHAT_A_LINK_SHOWS },
      { property: "og:title", content: "Nobody Famous — Player Card" },
      { property: "og:description", content: WHAT_A_LINK_SHOWS },
    ],
  }),
  // `?vs=` makes a head-to-head a link you can drop in the group chat, rather
  // than something only reachable by tapping through the drawer. `?view=1` is
  // how the vault opens this route straight into the full-screen viewer (§6), so
  // the phone's back gesture closes it rather than leaving the shelf entirely.
  //
  // Annotate both as optional: an inferred `{ vs: string | undefined }` makes
  // router-core treat the key as required at every Link/navigate call site.
  //
  // `1` rather than a boolean, because a boolean serialises to `?view=true` and
  // the URL people will see and paste is the one the audit specifies.
  validateSearch: (search: Record<string, unknown>): { vs?: string; view?: 1 } => ({
    vs: typeof search.vs === "string" && search.vs ? search.vs : undefined,
    view: search.view === 1 || search.view === "1" ? 1 : undefined,
  }),
  component: PlayerCardPage,
  notFoundComponent: () => (
    <div className="p-10 text-center text-muted-foreground">
      Player not found.{" "}
      <Link to="/players" className="text-primary underline">
        Back to the vault
      </Link>
    </div>
  ),
});

// eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it. skipcq: JS-R1005
function PlayerCardPage() {
  const { id } = Route.useParams();
  const { vs: rawVs, view } = Route.useSearch();
  // The picker filters the current player out; a hand-edited URL did not,
  // which gave a comparison of somebody against themselves with every row a
  // tie. validateSearch cannot do this — it never sees the path params.
  const vs = rawVs === id ? undefined : rawVs;
  const viewing = view === 1;
  const navigate = useNavigate();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const qc = useQueryClient();
  const { event, bundle, loading, error, realtimeDegraded } = useEventBundle();
  const photos = useEventPhotoUrls(event?.id ?? null);
  const cards = useEventCardUrls(event?.id ?? null);
  // The event's back, never this player's own — see the note on useEventCardBack.
  const cardBack = useEventCardBack(event?.id ?? null);
  const social = useEventSocial(event?.id ?? null);
  const awards = useEventAwards(event?.id ?? null);
  const trophies = useCollectionTrophies();
  const pullCounts = useCardPullCounts(event?.id ?? null);
  const member = useMemberSession();

  const sfx = useCardSfx();
  const favourites = useVaultFavourites();
  // Whether the viewer was opened from here, for where its way back says it goes.
  const [enlarged, setEnlarged] = useState(false);

  const [flipped, setFlipped] = useState(false);
  const replay = useIntroductionReplay(id, viewing);
  /** Which card leaves the Showcase for this one is being asked. */
  const [asking, setAsking] = useState(false);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  // Seeded from the search parameter, which is the whole reason it exists:
  // `?vs=` is a link you drop in the group chat, and the recipient used to
  // land on the left card with the chip lit and have to tap it themselves.
  // The seed alone is not enough — see the lock effect below.
  const [comparing, setComparing] = useState(!!vs);
  const { ref: shareRef, busy: sharing, exportCard } = useCardExport();

  const roster = useMemo(
    () => [...(bundle?.participants ?? [])].sort((a, b) => a.running_order - b.running_order),
    [bundle],
  );
  /**
   * Which card is next to this one.
   *
   * From the vault it is the next one on the shelf, sorted, filtered and searched as it was
   * left: the card to the right of the one somebody tapped is the one a swipe should bring.
   * Everybody else, a link in the group chat above all, walks the roster in running order,
   * and so does anyone who has got to a card the shelf did not have on it.
   */
  const binder = useRouterState({ select: (s) => s.location.state.binder });
  const amongSets = useRouterState({ select: (s) => s.location.state.amongSets });
  const walk = useMemo(() => {
    if (!binder?.includes(id)) return roster;
    const byId = new Map(roster.map((p) => [p.id, p]));
    return binder.flatMap((shelved) => byId.get(shelved) ?? []);
  }, [binder, id, roster]);
  const index = walk.findIndex((p) => p.id === id);
  const prev = index > 0 ? walk[index - 1] : walk[walk.length - 1];
  const next = index >= 0 && index < walk.length - 1 ? walk[index + 1] : walk[0];

  const go = useCallback(
    (targetId: string | undefined) => {
      // The share export reads shareRef after an async refetch + settle delay,
      // so navigating mid-export would hand it the next card's DOM while the
      // filename still says this one. Freeze navigation until it finishes.
      if (!targetId || targetId === id || sharing) return;
      setFlipped(false);
      navigate({ to: "/players/$id", params: { id: targetId }, state: true });
    },
    [id, navigate, sharing],
  );

  const rarities = useMemo(() => rarityMap(bundle), [bundle]);

  // Read-only. Opening a pack is the only thing that collects a card — this page
  // used to collect on sight, which made walking the vault a one-tap way to
  // "collect" the whole set without ever ripping a pack, and left every device
  // that did so claiming the full roster until the hook below started pruning it.
  const rosterIds = useMemo(() => roster.map((p) => p.id), [roster]);
  const mine = useMyCollection(event?.id ?? null, rosterIds);
  const collection = mine.collection;

  // What is on display, worked out just as the vault does it: "put on display" adds to the
  // three cards somebody would see there, not to whatever ids happen to be stored.
  const actor = useSecretActor();
  const secrets = useMySecrets(actor);
  const stage = useStage({
    actor,
    eventId: event?.id ?? null,
    waiting: !mine.ready,
    rosterUnread: !mine.countKnown,
    roster: useMemo(() => roster.filter((p) => collection[p.id]), [roster, collection]),
    faces: cards.data,
    collected: collection,
    secrets,
    suggested: favourites.ids,
  });
  const display = useDisplayPin(stage);
  const pack = usePackToday(actor);

  // Rarest card you hold. `rank` runs rarest-first, so the lowest wins.
  const bestPull = useMemo(() => {
    let best: Rarity | null = null;
    let bestFinish = editionRank(undefined);
    for (const cardId of Object.keys(collection)) {
      const r = rarities.get(cardId);
      if (!r) continue;
      // Tier first, finish only to break a tie inside it — the same ordering the
      // vault sorts by, and for the same reason.
      const finish = editionRank(collection[cardId]?.edition);
      if (!best || r.rank < best.rank || (r.rank === best.rank && finish < bestFinish)) {
        best = r;
        bestFinish = finish;
      }
    }
    return best;
  }, [collection, rarities]);

  // Resolved before the loading guard below so the reveal and the stat hooks
  // can be plain unconditional hooks. `ep` stays null until the bundle lands.
  const ep = bundle?.participants.find((p) => p.id === id) ?? null;
  const rarity = (ep && rarities.get(ep.id)) ?? rarityStyle("base");
  // Off the collection, because a finish belongs to your copy and not to the
  // player. A card you do not hold has none at all — see LOCKED_EDITION.
  const edition = ep ? toEdition(collection[ep.id]?.edition) : "standard";
  const stats = useMemo(() => cardStats(bundle, ep?.participant_id), [bundle, ep?.participant_id]);

  // The art is the thing a pack buys, so the card stays face-down until this
  // device has actually pulled it. Everything else on the page — the tier, the
  // time, the rank, the trash talk — is already public on /leaderboard and stays.
  //
  // An unready frame counts as locked: `useMyCollection` hands out an empty
  // collection until the server has reconciled, and locked→unlocked popping in is
  // a reveal, while unlocked→locked is a leak.
  const locked = !mine.ready || !ep || !collection[ep.id];

  /** A card of the walk as the viewer draws it. */
  const drawn = (p: (typeof roster)[number]) =>
    rosterViewerCard({
      ep: p,
      bundle,
      art: cards.data?.[p.id],
      eventBack: cardBack.data?.urls ?? null,
      rarity: rarities.get(p.id) ?? rarityStyle("base"),
      held: mine.ready ? (collection[p.id] ?? null) : null,
    });
  const inHand = ep && !locked ? drawn(ep) : undefined;
  const looks = useCardLooks(inHand, {});
  const also = useAlsoHeld(inHand, secrets.data?.cards ?? []);
  // What is up over the card's details, whichever of the two it was opened from.
  const overIt = looks.over || also.over;
  // The viewer, the introduction, or one of those.
  const covered = replay.covered || Boolean(overIt);
  // Off while something is over this page: the card up there is the one in the
  // hand, and this one would be leaning behind it for nobody.
  const { gyro, toggle: toggleGyro } = useCardGyro(!covered);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (sharing) return;
      // The viewer keeps its own keyboard: `go` drops `?view=1`, so an arrow key
      // pressed over the full-screen card would step to the next player and shut
      // the viewer on the same keystroke. The introduction likewise.
      if (covered || asking) return;
      if (e.key === "ArrowLeft") go(prev?.id);
      if (e.key === "ArrowRight") go(next?.id);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, prev?.id, next?.id, sharing, covered, asking]);

  // Whichever card was swiped to is the one that goes back to the shelf.
  const showingId = ep?.id;
  useEffect(() => {
    if (showingId) nowShowing(rosterFavouriteId(showingId));
  }, [showingId]);

  // The chevrons and the arrow keys move between cards without unmounting this
  // page — which is why `go` has to reset `flipped` by hand — so a compare sheet
  // opened on a card you hold stayed open when the next card along was one you
  // have not packed, over a Compare chip greyed out underneath it. The surface
  // and the affordance have to agree, so the sheet goes with the chip.
  //
  // Re-opened from `vs` rather than left to the seed above, because `locked` is
  // true on the first frame of EVERY load — useMyCollection reports nothing
  // ready until its IndexedDB reads settle — so this effect always ran once
  // with the card locked and threw the seed away before it could reach a
  // usable frame. The share link then landed the recipient on an unlit chip,
  // the one thing `?vs=` exists to prevent.
  useEffect(() => {
    if (locked) setComparing(false);
    else if (vs) setComparing(true);
  }, [locked, vs]);

  /**
   * When this copy arrived, if anybody knows.
   *
   * The plain day rather than "since your last visit", and that is the whole
   * reason `acquisitionWindow` exists: this page is reached BY TAPPING THE STRIP,
   * which marks the strip seen — so a window anchored on that instant would
   * already be empty by the time this read it, and the cue §6 asks for would be
   * back to firing off the per-session guard on every reload.
   *
   * Pinned at mount, so it is the same key the vault mounts and this is served out
   * of that query's cache rather than costing a second round trip. Null for a card
   * acquired outside the day — which is most of them, most of the time.
   */
  const [since] = useState(() => acquisitionWindow(Date.now()));
  const acquisitions = useRecentAcquisitions(event?.id ?? null, since);
  // Genuinely waiting for an answer, rather than holding a query that is disabled
  // and will never have one — `isPending` alone is true forever for the second.
  const acquisitionsPending = acquisitions.isPending && acquisitions.fetchStatus === "fetching";
  const acquiredAt = useMemo(() => {
    if (!ep) return null;
    // Newest first off the server, so the first match is the latest copy — which
    // is the one that makes this an event.
    return (
      acquisitions.data?.roster.find((a) => a.eventParticipantId === ep.id)?.acquiredAt ?? null
    );
  }, [acquisitions.data, ep]);

  // Landing on a card is an event — and since §7 "landing on a card" means the
  // viewer, not the stats page underneath it. The gates live in the hook.
  useRevealCue({
    active: viewing && !locked && !!ep,
    id: ep?.id ?? null,
    rarity,
    edition,
    acquiredAt,
    pending: acquisitionsPending,
  });

  // Rolled rather than snapped into place. Both return the target verbatim under
  // reduced motion, and null for a player with no official run.
  const countedTime = useCountUp(stats.bestRun?.official_time_ms ?? null);
  const countedRank = useCountUp(stats.rank);

  // The same walk as prev/next, so the strip and the chevrons agree.
  const filmstrip = useMemo(
    () =>
      walk.map((p) => {
        // A card you have not packed is a name on the strip, not its art — and
        // not its tier colour either. `RosterFilmstrip` already draws an
        // initials chip for an entry with no art, so no art is all it needs.
        const own = mine.ready && !!collection[p.id];
        return {
          id: p.id,
          name: p.participant.name,
          frontUrl: own ? (cards.data?.[p.id]?.front ?? null) : null,
          rarity: own ? (rarities.get(p.id) ?? LOCKED_RARITY) : LOCKED_RARITY,
          // Same withholding as the rarity beside it, and a stronger case for
          // it: a tier can be reasoned about from the leaderboard, a finish
          // cannot be known from anywhere but the pack that produced it.
          edition: own ? toEdition(collection[p.id]?.edition) : LOCKED_EDITION,
        };
      }),
    [walk, cards.data, rarities, mine.ready, collection],
  );

  const comparePool = useMemo(
    () =>
      roster.map((p) => ({
        id: p.id,
        participantId: p.participant_id,
        name: p.participant.name,
        rarity: rarities.get(p.id) ?? rarityStyle("base"),
      })),
    [roster, rarities],
  );

  // QR points at this card so a printed card can link to its digital twin.
  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    const target = `${window.location.origin}/players/${id}`;
    import("qrcode").then(({ default: QR }) =>
      QR.toDataURL(target, {
        margin: 1,
        width: 220,
        // Dark on light, which every phone camera reads.
        color: { dark: "#0a0b1b", light: "#fff0c9" },
      }).then((d) => {
        if (!cancelled) setQrUrl(d);
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading) {
    return <div className="p-10 text-center text-sm text-muted-foreground">Loading…</div>;
  }

  if (!ep) throw notFound();

  const urls = cards.data?.[ep.id];
  const name = ep.participant.name;

  /**
   * The walk as the viewer swipes it: every card on it, locked ones included.
   *
   * Built here rather than in the viewer because every one of these values is
   * already resolved on this page — and because a viewer that fetched for itself
   * would mount a second copy of four queries the moment it opened.
   *
   * Built only while the viewer is up. Each entry carries a CardBackPanel
   * element, and there is no reason to build thirteen of those on every render of
   * a details page that is not showing any of them.
   *
   * Not memoised beyond that: it is thirteen objects, built on a render that only
   * happens when something it reads has already changed.
   */
  const viewerCards: ViewerCard[] = viewing ? walk.map(drawn) : [];

  /**
   * Out of the viewer.
   *
   * Back rather than a navigate, because the viewer is almost always reached by
   * tapping a tile: back returns to the shelf, scrolled where it was left, which
   * a fresh navigate to /players cannot do. A deep link has nothing behind it in
   * this tab, and lands in the vault instead.
   */
  const closeViewer = () => {
    if (canGoBack) router.history.back();
    else void navigate({ to: "/players" });
  };

  /** Down to the stats, in place — the viewer is the page you came for. */
  const showDetails = () =>
    void navigate({
      to: ".",
      search: (old) => ({ ...old, view: undefined }),
      state: true,
      replace: true,
    });

  /**
   * Back up to the card, and PUSHED rather than replaced.
   *
   * `showDetails` replaces, because dropping to the stats is staying on the same
   * card. Coming back up is not the mirror of that: replacing here would spend
   * the details entry, and then Close — which is `history.back()` — would skip
   * straight past the page you opened the viewer from and land in the vault.
   * Pushed, Close returns to exactly what was underneath.
   */
  const openViewer = () => {
    setEnlarged(true);
    void navigate({ to: ".", search: (old) => ({ ...old, view: 1 as const }), state: true });
  };

  /**
   * A swipe inside the viewer.
   *
   * `replace`, because a swipe through a stack of cards is browsing one surface
   * rather than visiting thirteen pages: pushing an entry each time would make
   * Back mean "the card before this one" and strand the vault thirteen taps away
   * from a thumb that has walked the roster.
   */
  const stepViewer = (next: number) => {
    const target = viewerCards[next];
    if (!target || target.id === id) return;
    setFlipped(false);
    void navigate({
      to: "/players/$id",
      params: { id: target.id },
      search: { view: 1 as const },
      state: true,
      replace: true,
    });
  };

  /** Off to the Trading Post with this card already in mind — §6. */
  const goTrade = (side: "give" | "want") => {
    // With no name yet, Trade sends them on to get one, and the ask has to outlast that trip.
    if (side === "want" && !member) {
      const { id: eventParticipantId, participant } = ep;
      tradeAsk.set({
        eventId: ep.event_id,
        eventParticipantId,
        name: participant.name,
        at: Date.now(),
      });
      void navigate({ to: "/players/trade", state: { ask: eventParticipantId } });
      return;
    }
    setTradeIntent({ side, kind: "roster", eventParticipantId: ep.id });
    void navigate({ to: "/players/trade" });
  };

  const missing = (
    <MissingCard
      roster={member ? ep.id : undefined}
      held={!mine.ready ? "checking" : mine.countKnown ? "missing" : "unread"}
      onRecheck={mine.recount}
      step={pack.step}
      nextPackAt={pack.nextPackAt}
      now={pack.progress.now}
      // Only where somebody could actually answer. A card nobody has packed
      // is not a card with no spares — it is one nobody can hand over, and
      // "Ask for this card" over it would be a dead end dressed as an offer.
      ask={
        pullCounts.isLoading
          ? "checking"
          : (pullCounts.data?.[ep.id] ?? 0) > 0
            ? { go: () => goTrade("want"), canTrade: !!member }
            : null
      }
    />
  );
  const photoUrl = photos.data?.[ep.id] ?? ep.participant.profile_image_url ?? null;
  const { bestRun, rank } = stats;

  // Reactions and comments store participant_id; the roster is the only place
  // that maps those back to names.
  const nameOf = (participantId: string) =>
    bundle?.participants.find((p) => p.participant_id === participantId)?.participant.name ??
    "Someone";

  const cardReactions = (social.data?.reactions ?? []).filter(
    (r) => r.event_participant_id === ep.id,
  );
  const cardComments = (social.data?.comments ?? []).filter(
    (c) => c.event_participant_id === ep.id,
  );
  const myAwards = ep.participant_id ? (awards.byParticipant.get(ep.participant_id) ?? []) : [];
  // Somebody else's finished sets, on somebody else's page. The public half of
  // the trophy table earning its posture: a secret set's SIZE is readable here,
  // by anyone, and only ever for a set that is already done.
  const myTrophies = trophiesFor(trophies.data?.trophies ?? [], ep.participant_id);

  const shareBadge = cardBadge(
    { label: rarity.label, reason: "", accent: rarity.accent },
    locked ? "standard" : edition,
  );

  const shareData: ShareCardData = {
    eventName: event?.name ?? "Draft Combine",
    eventYear: event?.year ?? null,
    name,
    fantasyTeam: ep.participant.fantasy_team_name ?? null,
    quote: ep.participant.trash_talk_quote ?? null,
    // Same rule as the ribbon: a special finish is the headline, the tier drops
    // to the second badge. accent rather than border, so the exported PNG carries
    // a visible colour — base and dnf set border to a near-transparent white,
    // which rasterised as an invisible rule.
    //
    // Never on a locked card: sharing a locked slot's finish would leak the one
    // thing about it that cannot be guessed.
    rarityLabel: shareBadge.headline,
    rarityColor: shareBadge.color,
    frameColor: shareBadge.isEdition ? editionStyle(edition).accent : null,
    cardUrl: urls?.front ?? null,
    photoUrl,
    runningOrder: ep.running_order,
    draftPick: ep.selected_draft_position ?? null,
    timeMs: bestRun?.official_time_ms ?? null,
    rank,
  };

  function onShare() {
    return exportCard(`${name.replace(/\s+/g, "-").toLowerCase()}-card.png`, {
      fallback: "Could not export card",
      // Signed storage URLs expire after an hour; a stale one rasterises blank.
      prepare: () => qc.refetchQueries({ queryKey: cardUrlsKey(event?.id) }),
    });
  }

  async function onCopyLink() {
    const url = `${window.location.origin}/players/${id}${vs ? `?vs=${vs}` : ""}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied");
    } catch {
      // Clipboard access needs a secure context and, on some browsers, an
      // explicit permission. Showing the URL still lets someone copy it by hand.
      toast.message(url);
    }
  }

  const favouriteId = rosterFavouriteId(ep.id);
  const pinned = favourites.isFavourite(favouriteId);

  const copies = locked ? 0 : (collection[ep.id]?.count ?? 0);
  // Withheld with the card: a finish is unknown, and would be the biggest spoiler here.
  const badge = locked ? null : badgeFor(rarity, edition);
  const ownerCount = pullCounts.data?.[ep.id];
  const league = heldByLabel(ownerCount);

  const flip = () => {
    playFlip();
    setFlipped((f) => !f);
  };

  // What is not worth a button of its own. The switches change how the card behaves,
  // and none of them is the reason anyone opened the page.
  const more: {
    key: string;
    label: string;
    icon: React.ReactNode;
    /** Set on a switch, so that "Tilt is on" can be heard as well as seen. */
    checked?: boolean;
    disabled?: boolean;
    onClick: () => void;
  }[] = [
    {
      key: "compare",
      label: "Compare",
      icon: <GitCompareArrows className="h-4 w-4" />,
      disabled: locked || roster.length < 2,
      onClick: () => setComparing(true),
    },
    {
      key: "copy",
      label: "Copy link",
      icon: <LinkIcon className="h-4 w-4" />,
      onClick: () => void onCopyLink(),
    },
    {
      key: "tilt",
      label: "Tilt",
      icon: <Smartphone className="h-4 w-4" />,
      checked: gyro,
      onClick: () => {
        toggleGyro().catch(() => undefined);
      },
    },
    {
      key: "sound",
      label: sfx.muted ? "Muted" : "Sound",
      icon: sfx.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />,
      checked: !sfx.muted,
      onClick: sfx.toggle,
    },
  ];

  const step = (to: (typeof roster)[number] | undefined, word: string) =>
    walk.length > 1 && to
      ? { label: `${word}: ${to.participant.name}`, go: () => go(to.id) }
      : undefined;

  return (
    <>
      {/* Every tier-coloured thing below reads its colour off this scope rather
          than taking a prop, so one variable retints the whole page. */}
      <TierScope
        // Neutral while it is shut: what a card earned is on its front, and a gold room
        // round a face-down one has already told you.
        accent={locked ? LOCKED_RARITY.accent : rarity.accent}
        edition={locked ? LOCKED_EDITION : edition}
        className="card-bg relative min-h-[var(--page-min-h)]"
        // The details page is covered by the viewer, not gone: without this its
        // controls stay in the tab order and in the accessibility tree behind it,
        // which among other things puts a second "More actions" on the screen.
        // `inert` rather than unmounting — a page that unmounts and remounts on
        // every Details tap loses its scroll position and refires its queries.
        // Same tool site-nav.tsx reaches for while a ceremony has the screen.
        inert={covered}
      >
        <div className="relative mx-auto max-w-[1130px] px-page-x pb-10 pt-2 wide:pt-5">
          {/* The same banner five other screens show. This one watches the event
          channel too and said nothing when it went down — a frozen screen
          with no signal is the exact failure the health states exist for. */}
          {(realtimeDegraded || !!error) && <FeedDegradedBanner className="mb-4" />}
          <div className="nf-inspect-top">
            <Link
              to="/players"
              activeOptions={{ exact: true }}
              onClick={backToBinder}
              className="nf-backlink"
            >
              <ArrowLeft aria-hidden className="h-[18px] w-[18px]" /> Vault
            </Link>
            {/* Where this is in the walk, as the viewer counts it. The number printed on
                the card is a different thing and stands with the card's other facts. */}
            <span className="nf-mark text-muted-foreground">
              <span className="sr-only">Card </span>
              {index + 1} / {walk.length}
            </span>
            <div>
              {/* Only on a card you own: there is nothing to pin about a slot you have
                  not opened. */}
              {!locked && (
                <button
                  type="button"
                  aria-pressed={pinned}
                  aria-label={
                    pinned ? `Remove ${name} from your favorites` : `Add ${name} to your favorites`
                  }
                  onClick={() => favourites.toggle(favouriteId)}
                  className="nf-icon-btn nf-star-btn"
                >
                  <Star aria-hidden className="h-5 w-5" />
                </button>
              )}
              {/* The way back up. §6 makes the viewer the default for a tap, but a
                  /players/$id link dropped in the group chat lands here, and the card
                  is still the thing somebody opened it for. */}
              <button
                type="button"
                onClick={openViewer}
                aria-label="View full screen"
                className="nf-icon-btn"
              >
                <Expand aria-hidden className="h-5 w-5" />
              </button>
              {/* Not modal, because Compare opens a sheet from it: a modal menu and the
                  sheet each switch the page's pointer events off and put back what they
                  found, and the sheet found them off. The page stayed dead after it. */}
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label="More actions" className="nf-icon-btn">
                    <MoreHorizontal aria-hidden className="h-5 w-5" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-[11rem]">
                  {more.map((a) => (
                    <DropdownMenuItem
                      key={a.key}
                      onSelect={a.onClick}
                      disabled={a.disabled}
                      role={a.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                      aria-checked={a.checked}
                      className="min-h-11 gap-2 text-label font-semibold"
                    >
                      {a.icon}
                      {a.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          <div className="nf-duo mt-3" data-sticky>
            <CardStage prev={step(prev, "Previous")} next={step(next, "Next")}>
              {/* No ZoomPanFrame around a locked one: there is nothing to pinch, and
                  nothing under the swipe worth reaching. */}
              {locked ? (
                <LockedCard back={cardBack.data?.urls ?? null} name={name} />
              ) : (
                <ZoomPanFrame
                  subject={ep.id}
                  onSwipe={(dir) => go(dir === 1 ? next?.id : prev?.id)}
                  // The zoom frame swallows the click, so HoloCard's own toggle — and
                  // the sound that rides on it — never fires on either full-size surface.
                  onTap={flip}
                  // This card is on a page with a stat block under it, not in a viewer,
                  // so the page has to stay scrollable through it.
                  allowPageScroll
                  tools={
                    <>
                      <button
                        type="button"
                        onClick={flip}
                        aria-pressed={flipped}
                        className="nf-turn"
                      >
                        <Rotate3d aria-hidden className="h-[18px] w-[18px]" />
                        {flipped ? "Front" : urls?.back ? "Flip" : "Stats"}
                      </button>
                      <IntroductionChip replay={replay} locked={locked} card={urls} />
                    </>
                  }
                >
                  {({ zoomed }) => (
                    // Under the viewer the card in the air is the viewer's, never this one.
                    <div style={covered ? undefined : { viewTransitionName: FLIGHT_NAME }}>
                      <HoloCard
                        frontUrl={urls?.front ?? null}
                        backUrl={urls?.back ?? null}
                        name={name}
                        rarity={rarity}
                        edition={edition}
                        flipped={flipped}
                        onFlippedChange={setFlipped}
                        tilt="hero"
                        whole
                        gestures={gyro ? PAGE_CARD_GYRO : PAGE_CARD}
                        // While magnified the frame owns the pointer; a card leaning
                        // under a pan would make the thing you are reading move.
                        // And while the viewer is up, this card is behind it.
                        interactive={!zoomed && !covered}
                        backContent={
                          <CardBackPanel
                            ep={ep}
                            bundle={bundle}
                            rarity={rarity}
                            edition={edition}
                          />
                        }
                      />
                    </div>
                  )}
                </ZoomPanFrame>
              )}
            </CardStage>

            <section className="nf-curator" aria-label="About the player">
              <h1 className="nf-title text-[clamp(2.25rem,10.6vw,3.875rem)] text-balance [overflow-wrap:anywhere]">
                {name}
              </h1>
              <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3.5">
                <CardLine
                  from={`Roster No. ${ep.running_order}`}
                  copy={
                    badge && {
                      label: badge.headline,
                      color: badge.isEdition ? "var(--edn)" : "var(--tier)",
                    }
                  }
                />
                {badge?.sub && <p className="text-meta text-muted-foreground">{badge.sub}</p>}
              </div>
              {ep.participant.fantasy_team_name && (
                <p className="mt-1.5 text-muted-foreground">{ep.participant.fantasy_team_name}</p>
              )}
              {ep.participant.trash_talk_quote && (
                <blockquote className="nf-story">“{ep.participant.trash_talk_quote}”</blockquote>
              )}

              {/* Under a word for what they are: seven names with a number each said nothing to
                  anybody who did not already know. */}
              {myTrophies.length > 0 && (
                <section aria-labelledby="sets-finished" className="mt-4">
                  <h2 id="sets-finished" className="nf-mark text-muted-foreground">
                    Sets finished
                  </h2>
                  <ul className="mt-1.5 flex flex-wrap gap-2">
                    {/* The pills after these link to /awards; these link nowhere, because a set's
                        contents are still nobody's business. The trophy says it was finished and
                        how big it was, and that is the whole story. */}
                    {myTrophies.map((t) => (
                      <li
                        key={t.collection}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-label font-semibold"
                        style={{ borderColor: TROPHY_RARITY.border, color: TROPHY_RARITY.accent }}
                      >
                        <Medal aria-hidden className="h-3.5 w-3.5 shrink-0" />
                        {t.label} · {trophySizeLabel(t.size)}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {myAwards.length > 0 && (
                <section aria-labelledby="awards-won" className="mt-4">
                  <h2 id="awards-won" className="nf-mark text-muted-foreground">
                    Awards
                  </h2>
                  <ul className="mt-1.5 flex flex-wrap gap-2">
                    {myAwards.map((a) => {
                      const Icon =
                        (a.award_type ? awardCategory(a.award_type)?.icon : undefined) ?? Medal;
                      return (
                        <li key={`${a.award_type}-${a.award_name}`}>
                          <Link
                            to="/awards"
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-warn/50 px-3.5 text-label font-semibold text-warn hover:bg-warn/10"
                          >
                            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
                            {a.award_name}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {locked ? (
                missing
              ) : (
                <div className="mt-4 flex min-h-12 flex-wrap gap-2">
                  <ShowcaseSpot
                    key={ep.id}
                    display={display}
                    id={favouriteId}
                    name={name}
                    asking={asking}
                    onAsking={setAsking}
                  />
                  {copies > 1 && (
                    <button
                      type="button"
                      onClick={() => goTrade("give")}
                      aria-label={`Trade a spare ${name}`}
                      className="nf-btn nf-btn-alt"
                    >
                      <ArrowLeftRight aria-hidden className="h-4 w-4" />
                      Trade
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void onShare()}
                    disabled={sharing}
                    className="nf-btn nf-btn-alt"
                  >
                    <Share2 aria-hidden className="h-4 w-4" />
                    {sharing ? "Rendering…" : "Share"}
                  </button>
                </div>
              )}

              {locked ? (
                league && (
                  <LineFact
                    className="mt-2"
                    icon={<Users />}
                    title={league}
                    detail={slabTitle(event?.name ?? "Draft Combine", event?.year ?? null)}
                  />
                )
              ) : (
                <div className="mt-2">
                  {/* The viewer over this page has the same lines, and there is one way back to each. */}
                  {!viewing && also.line}
                  {!viewing && looks.line}
                  <PrintDetails
                    facts={rosterPrintFacts({ edition, copies, ownerCount }, !!looks.line)}
                  />
                </div>
              )}

              <div className="mt-6 grid grid-cols-4 gap-2">
                <StatTile label="Order" value={`#${ep.running_order}`} />
                <StatTile
                  label="Pick"
                  value={
                    ep.selected_draft_position != null ? `#${ep.selected_draft_position}` : "—"
                  }
                />
                <StatTile
                  label="Time"
                  value={countedTime != null ? formatTime(countedTime) : "—"}
                  mono
                />
                <StatTile
                  label="Rank"
                  value={countedRank != null ? `#${Math.max(1, Math.round(countedRank))}` : "—"}
                />
              </div>

              <FieldComparison ladder={stats.ladder} rank={rank} fieldSize={stats.fieldSize} />

              <RosterFilmstrip entries={filmstrip} currentId={ep.id} onSelect={go} />

              {event?.id && (
                <CardSocial
                  eventId={event.id}
                  eventParticipantId={ep.id}
                  reactions={cardReactions}
                  comments={cardComments}
                  nameOf={nameOf}
                />
              )}

              {/* Your own numbers, on your own card only. `ready` keeps the inflated
            pre-prune count from ever reaching the screen. */}
              {mine.ready && member?.participantId === ep.participant_id && (
                <PackStats
                  packsOpened={mine.packsOpened}
                  collectedCount={mine.collectedCount}
                  rosterSize={roster.length}
                  dupes={mine.dupes}
                  firstPackOn={mine.firstPackOn}
                  best={bestPull}
                />
              )}

              {qrUrl && (
                <div className="mt-8 flex flex-col items-center gap-2">
                  <div className="flex items-center gap-1.5 text-label font-semibold text-muted-foreground">
                    <QrCode className="h-3.5 w-3.5" /> Scan on the printed card
                  </div>
                  <img
                    src={qrUrl}
                    alt={`QR code linking to ${name}'s card`}
                    className="rounded-lg border border-line"
                    width={140}
                    height={140}
                  />
                </div>
              )}
            </section>
          </div>
        </div>

        <CardCompare
          open={comparing}
          onOpenChange={setComparing}
          bundle={bundle}
          left={{
            id: ep.id,
            participantId: ep.participant_id,
            name,
            rarity,
          }}
          right={comparePool.find((p) => p.id === vs) ?? null}
          roster={comparePool}
          onPick={(targetId) =>
            navigate({
              to: "/players/$id",
              params: { id },
              search: { vs: targetId ?? undefined },
              state: true,
              replace: true,
            })
          }
        />

        {/* Offscreen 1080x1350 composite that html-to-image rasterises. Never
          mounted for a locked card: it is an export of the very art being
          withheld, and Share is disabled anyway. */}
        {!locked && (
          // aria-hidden, like the pack summary's equivalent. Mounted for the
          // whole visit, it put a second copy of every name, time and split on
          // the page for anybody reading it linearly.
          <div
            aria-hidden
            style={{ position: "fixed", top: -10000, left: -10000, pointerEvents: "none" }}
          >
            <ShareCard ref={shareRef} data={shareData} />
          </div>
        )}
      </TierScope>

      {/* Over everything, and a SIBLING of the page rather than a child of it:
          the page is `inert` while this is up, and a viewer inside it would be
          inert too. §6: tapping a card shows the card before anything else, and
          the page behind is the second step. */}
      {viewing && (
        <CardViewer
          cards={viewerCards}
          index={index}
          onStep={stepViewer}
          onClose={closeViewer}
          onDetails={showDetails}
          display={display}
          backLabel={enlarged ? "Back" : "Vault"}
          counts={amongSets ? "Roster" : undefined}
          onShare={onShare}
          sharing={sharing}
          // Comparing is a details activity: a vaul drawer over a dialog is two
          // dismissal gestures deep, and the sheet needs the page's own roster
          // picker under it either way.
          onCompare={
            roster.length < 2
              ? undefined
              : () => {
                  showDetails();
                  setComparing(true);
                }
          }
          onOffer={() => goTrade("give")}
          missing={missing}
          also={also.line}
          copies={looks.line}
          over={overIt}
        />
      )}
      {!viewing && overIt}
      <IntroductionReplay
        replay={replay}
        name={name}
        card={urls}
        rarity={rarity}
        edition={edition}
        backContent={<CardBackPanel ep={ep} bundle={bundle} rarity={rarity} edition={edition} />}
      />
    </>
  );
}

/**
 * Which event printed this card.
 *
 * Events are usually named with the year already in them ("… Draft Combine 2026"), and
 * appending `event.year` on top of that printed "2026 2026".
 */
function slabTitle(eventName: string, eventYear: number | null): string {
  const year = eventYear ? String(eventYear) : "";
  if (!year || eventName.includes(year)) return eventName;
  return `${eventName} ${year}`;
}
