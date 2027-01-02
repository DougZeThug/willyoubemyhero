import { PausedWishlist } from "@/components/wish-line";
import { CommunityEntry, PausedSharing } from "@/components/community-entry";
import { useCommunity } from "@/hooks/use-community";
import type { Summary } from "@/lib/community";
import { streakHistoryKey } from "@/lib/query-keys";
import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Award, Gem, Settings, Ticket, UserRound } from "lucide-react";
import { PullEntry, PullSettingsEntry, PullSheet } from "@/components/pull-activity";
import { usePullActivity } from "@/hooks/use-pull-activity";
import { usePullLayers } from "@/hooks/use-pull-layers";
import { AccountPanel } from "@/components/account-panel";
import { MascotPose } from "@/components/brand/brand-art";
import { CollectorPass } from "@/components/collector-pass";
import { DeviceSettings } from "@/components/device-settings";
import { FrontDoor } from "@/components/front-door";
import { LineLink } from "@/components/line-row";
import { Medals, type Medal } from "@/components/medals";
import { DisplayEdited } from "@/components/display-saved";
import { HeldCardViewer } from "@/components/held-card-viewer";
import { QuietDisplay } from "@/components/quiet-stage";
import { ReadFailed } from "@/components/read-failed";
import { SetEmblem } from "@/components/set-emblem";
import { ShowcaseSheet } from "@/components/showcase-sheet";
import { LeftBehind } from "@/components/left-behind";
import { ShowcaseStage } from "@/components/showcase-stage";
import { StreakLadder } from "@/components/streak-ladder";
import { StreakRibbon } from "@/components/streak-ribbon";
import { displayCards } from "@/components/viewer-cards";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useAuthUser } from "@/hooks/use-account";
import { useCollectionTrophies } from "@/hooks/use-collection-trophies";
import { useDustBalance } from "@/hooks/use-dust";
import { useEventBundle } from "@/hooks/use-event-bundle";
import { useMyCollection } from "@/hooks/use-my-collection";
import { useMySecrets, useSecretActor } from "@/hooks/use-daily-secret";
import { useEventCardBack, useEventCardUrls } from "@/hooks/use-photo-urls";
import { useDisplayEdit } from "@/hooks/use-display-change";
import { useDisplayPin } from "@/hooks/use-display-pin";
import { useQuietStage } from "@/hooks/use-quiet-stage";
import { useSecretCollections, useSetName } from "@/hooks/use-secret-collections";
import { useStage } from "@/hooks/use-stage";
import { useStreakStatus } from "@/hooks/use-streak";
import { useWasMember } from "@/hooks/use-was-member";
import { useAccountSyncState } from "@/lib/account-sync-state";
import { completedIds, completedWith, trophiesFor } from "@/lib/collection-trophies";
import { rarityMap } from "@/lib/card-rarity";
import { packsSoFar } from "@/lib/card-pulls";
import {
  collectionSettled,
  dustHolder,
  identityKnown,
  idOf,
  printsHeld,
  rosterHeld,
  spareCards,
  universalBack,
} from "@/lib/collection-view";
import { dustLive } from "@/lib/dust";
import { useMemberSession } from "@/lib/member-token";
import { eventTabs, navTabs } from "@/lib/nav";
import { useNavShape } from "@/lib/nav-shape";
import { nextMilestoneLine, streakClaimNeeds } from "@/lib/streaks";
import { getStreakHistory } from "@/lib/streaks.functions";
import { useVaultFavourites } from "@/lib/vault-favourites";
import { rosterKnown } from "@/lib/vault-summary";
import { throughDoor } from "@/lib/way-out";

export const Route = createFileRoute("/you")({
  validateSearch: (search: Record<string, unknown>): { view?: "pulls" } =>
    search.view === "pulls" ? { view: "pulls" } : {},
  head: () => ({
    meta: [
      { title: "You — Nobody Famous" },
      {
        name: "description",
        content: "Your player, your account, your streak and what this phone sounds like.",
      },
      // Nothing here is anybody else's business, and half of it is only true for
      // the phone it is read on. Same posture as /claim and /admin.
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Nobody Famous — You" },
      { property: "og:description", content: "Your player, your streak and your settings." },
    ],
  }),
  component: YouPage,
});

function trophiesOf(
  data: { trophies?: Parameters<typeof trophiesFor>[0] } | undefined,
  member: { participantId: string } | null | undefined,
) {
  return trophiesFor(data?.trophies ?? [], member?.participantId ?? null);
}

/**
 * The line about player codes. A friend who saved a name is signed in the same way as a
 * player who claimed a code, so only a name that is on the roster is told about "your code".
 * Null while nobody can say which of the two this is, and then neither is claimed.
 */
function playerLine(member: { onRoster: boolean | null } | null, wasMember: boolean) {
  if (member?.onRoster === null)
    return {
      title: "Player code",
      detail: "Your cards are filed under your name, so they follow you to another phone.",
    };
  if (member?.onRoster)
    return {
      title: "Switch player",
      detail:
        "Your player code is claimed on this phone. Your cards are filed under your name, so they follow you to another one.",
    };
  if (member)
    return {
      title: "Use a player code",
      detail:
        "Your cards are filed under your name, so they follow you to another phone. A code opens the collection of the player it was given to.",
    };
  return {
    title: "I have a player code",
    detail: wasMember
      ? "This phone has been signed in before. Your cards are on your name, not on the handset — put the code back in to see them."
      : "For the people on the roster. The commissioner gives the codes out.",
  };
}

type Member = ReturnType<typeof useMemberSession>;
type Season = ReturnType<typeof useEventBundle>;

function useStreakProgress(actor: string | null) {
  const streakQuery = useStreakStatus(actor);
  const streakPending = Boolean(actor) && streakQuery.isPending && !streakQuery.data;
  const streakFailed = Boolean(actor) && streakQuery.isError && !streakQuery.data;
  const history = useStreakHistory(actor);
  const streak = actor ? streakQuery.data : undefined;
  // A rung reached in any run stays reached: a streak that broke in July still paid.
  const rungs = new Set((history.data ?? []).map((entry) => entry.milestone));
  for (const m of streak?.milestones ?? []) if (m.earned || m.claimed) rungs.add(m.days);
  return {
    actor,
    streak,
    streakPending,
    streakFailed,
    history,
    rungs,
    retry: () => streakQuery.refetch(),
  };
}

type Progress = ReturnType<typeof useStreakProgress>;

function useProfileCollection(member: Member, actor: string | null, season: Season) {
  const { event, bundle, error, loading: eventLoading, failedTables, refetch } = season;
  const secrets = useMySecrets(actor);
  const setName = useSetName();
  const sets = useSecretCollections();
  const allTrophies = useCollectionTrophies();
  const rosterIds = useMemo(() => (bundle?.participants ?? []).map((p) => p.id), [bundle]);
  // Third argument as the vault passes it, and for the same reason: without it
  // a league with no combine on never settles, so `ready` never turns true and
  // this screen counts your cards forever.
  const mine = useMyCollection(idOf(event), rosterIds, !event && !eventLoading);

  const wasMember = useWasMember();

  const myTrophies = trophiesOf(allTrophies.data, member);
  // The vault's second gate, which this screen was written without. A phone with
  // no member token has nothing to adjudicate the local card store against, so
  // `useMyCollection` settles off that store alone — and it is per-device, not
  // per-person, and nothing clears it on the way out. On a handset the league
  // passes around, the number under it is then the LAST person's roster count,
  // stated as this one's. One flag the way the vault folds it, so the line below
  // and the counters under it can never disagree about whether the answer is
  // known — "Counting your cards…" over "No packs opened yet." is the section
  // contradicting itself.
  //
  // Two windows, not one. `syncing` is the account still linking. The other is
  // the longer one: signed out with the breadcrumb still on the phone, which is
  // every moment between one player handing the handset over and the next one
  // claiming. A device that was NEVER a member is not in here on purpose — a
  // guest's store is a guest's own cards, and counting them is the right answer.
  const sync = useAccountSyncState();
  const signedOut = wasMember && !member;
  const settled = collectionSettled(mine.ready, sync);
  //
  // And the roster's own answer, which `settled` does not cover: a bundle still in
  // the air or a failed roster read is an empty roster. All of it asked by the same
  // function the vault asks, so the two screens can never print different numbers.
  const roster = { loading: eventLoading, error, hasBundle: Boolean(bundle), failedTables };
  const holdings = { ready: settled, signedOut, mine, roster };
  const players = rosterHeld(holdings);
  const prints = printsHeld(holdings, { actor, data: secrets.data });
  // Broken off rather than on its way, and with nothing older to show in the meantime.
  const secretsFailed = secrets.isError && !secrets.data;
  const countFailed = settled && !mine.countKnown;
  const rosterFailed = !signedOut && !eventLoading && !rosterKnown(roster);
  const rereadCards = () => {
    if (secretsFailed) secrets.refetch();
    if (countFailed) mine.recount();
    if (rosterFailed) refetch();
  };
  const ownedSecrets = secrets.data?.cards;
  const medals: Medal[] = myTrophies.map((trophy) => {
    const title = setName(trophy.collection) ?? trophy.label;
    return {
      key: trophy.collection,
      icon: (
        <SetEmblem
          collection={trophy.collection}
          name={title}
          cards={ownedSecrets ?? []}
          sets={sets}
        />
      ),
      title,
      note: completedWith(trophy),
    };
  });
  return {
    member,
    actor,
    season,
    mine,
    roster,
    rosterIds,
    wasMember,
    signedOut,
    settled,
    sync,
    players,
    prints,
    secrets,
    ownedSecrets,
    allTrophies,
    medals,
    countFailed,
    rosterFailed,
    secretsFailed,
    rereadCards,
  };
}

type Collection = ReturnType<typeof useProfileCollection>;

function useProfileStage(collection: Collection) {
  const {
    member,
    actor,
    season,
    sync,
    mine,
    settled,
    signedOut,
    countFailed,
    rosterFailed,
    secrets,
    prints,
  } = collection;
  const { event, bundle, loading: eventLoading } = season;
  const cards = useEventCardUrls(idOf(event));
  const cardBack = useEventCardBack(idOf(event));
  const quiet = useQuietStage(actor, idOf(event));
  const account = useAuthUser();
  const { loading: accountLoading } = account;
  /** A pass is made out to somebody. Until it is known to whom, not to a guest. */
  const whoKnown = identityKnown(member, account, sync);
  const faceUp = useMemo(
    () => (bundle?.participants ?? []).filter((p) => mine.collection[p.id]),
    [bundle, mine.collection],
  );
  const { ids: favouriteIds } = useVaultFavourites();
  const stage = useStage({
    actor,
    eventId: idOf(event),
    // Only what is still coming, or has nobody to be about. A read that broke is `rosterUnread`,
    // so the sheet can say so and ask again.
    waiting: !settled || signedOut || eventLoading,
    rosterUnread: countFailed || rosterFailed,
    roster: faceUp,
    faces: cards.data,
    collected: mine.collection,
    secrets,
    suggested: favouriteIds,
  });
  const display = useDisplayPin(stage);
  const displayEdit = useDisplayEdit(stage);
  /** Whether everything that stands on the stage has been read, on the way back from another page. */
  const waiting = !settled || eventLoading || secrets.isLoading;
  const outcome = prints === null ? "failed" : "known";
  const stageRead: "waiting" | "failed" | "known" = waiting ? "waiting" : outcome;
  return {
    cards,
    cardBack,
    quiet,
    accountLoading,
    whoKnown,
    faceUp,
    stage,
    display,
    displayEdit,
    stageRead,
  };
}

type Showcase = ReturnType<typeof useProfileStage>;

function ProfileDisplay({ collection, showcase }: { collection: Collection; showcase: Showcase }) {
  const {
    member,
    mine,
    season: { bundle },
    ownedSecrets,
    allTrophies,
    rereadCards,
  } = collection;
  const { cards, cardBack, quiet, faceUp, display, stageRead } = showcase;
  return (
    <QuietDisplay
      quiet={quiet}
      read={stageRead}
      onRetry={rereadCards}
      // Over the stage and not in the Vault: Back is the card they were showing somebody.
      details={(viewer) => (
        <HeldCardViewer {...viewer} display={display} mine={ownedSecrets ?? []} />
      )}
      cards={
        quiet.open
          ? displayCards(quiet.open.ids, {
              roster: faceUp,
              secrets: ownedSecrets ?? [],
              bundle,
              art: cards.data,
              eventBack: universalBack(cardBack.data?.urls),
              rarities: rarityMap(bundle),
              collected: mine.collection,
              completed: completedIds(
                allTrophies.data?.trophies ?? [],
                member?.participantId ?? null,
              ),
            })
          : []
      }
    />
  );
}

function PassCounts({ collection }: { collection: Collection }) {
  const { prints, mine, signedOut, secretsFailed, countFailed, rosterFailed, rereadCards } =
    collection;
  // The packs behind the prints. Said to be none only once the stats have answered: a read
  // that failed settles too, and its zero is a number nobody counted. And nothing under the
  // pass of a signed-out phone, where nobody is counting: the way back in is right below it.
  const pending = signedOut ? null : "Counting your cards…";
  const empty = mine.statsKnown ? "No packs opened yet." : null;
  const packs =
    prints === null ? pending : (packsSoFar(mine.packsOpened, mine.firstPackOn) ?? empty);
  if (secretsFailed || countFailed || rosterFailed)
    return (
      <div className="mt-2.5 flex justify-center">
        <ReadFailed says="Couldn't count your cards just now." onRetry={rereadCards} />
      </div>
    );
  return packs ? (
    <p className="mt-2.5 text-center text-meta text-muted-foreground">{packs}</p>
  ) : null;
}

function ProfilePass({
  collection,
  showcase,
  progress,
}: {
  collection: Collection;
  showcase: Showcase;
  progress: Progress;
}) {
  const { member, prints, rosterIds, mine, ownedSecrets } = collection;
  const { whoKnown } = showcase;
  const { actor, streak } = progress;
  const guestStreak = whoKnown ? 0 : null;
  // The cards the vault's own "Spares only" shows, so the number here and the cards there are
  // one count, and known exactly when the prints are. A guest's are the ones on this phone.
  const spares =
    prints === null ? null : spareCards(rosterIds, mine.collection, ownedSecrets ?? []);
  /** One number on the pass, or a dash while nobody can say. */
  const known = (value: number | undefined | null) => (value == null ? "–" : `${value}`);
  return (
    <>
      <CollectorPass
        name={whoKnown ? (member?.name ?? "Guest") : null}
        kind={member || !whoKnown ? "Collector pass" : "Guest pass"}
        facts={[
          {
            label: "Prints",
            value: known(prints),
          },
          {
            label: "Spares",
            value: known(spares),
          },
          {
            label: "Day streak",
            value: known(actor ? streak?.current : guestStreak),
          },
        ]}
      />
      <PassCounts collection={collection} />
    </>
  );
}

function streakTitle({ streakPending, streakFailed, streak }: Progress) {
  if (streakPending) return "Reading your streak…";
  if (streakFailed) return "Could not read it";
  return streak && streak.current > 0 ? `Day ${streak.current}` : "Start a streak";
}

function DailyStreak({ progress, onOpen }: { progress: Progress; onOpen: () => void }) {
  const { streak } = progress;
  return (
    <button type="button" className="nf-feature" onClick={onOpen}>
      <span className="min-w-0 flex-1">
        <span className="nf-mark block">Daily streak</span>
        <span className="nf-heading mt-1 block text-[1.6875rem] leading-tight">
          {streakTitle(progress)}
        </span>
        {streak && streak.current > 0 && (
          <span className="mt-0.5 block text-meta">
            {nextMilestoneLine(streak, streakClaimNeeds(streak))}
          </span>
        )}
      </span>
      <MascotPose pose="cheer" />
      <ArrowRight aria-hidden className="h-5 w-5 shrink-0" />
    </button>
  );
}

function Milestones({
  medals,
  progress,
  onOpen,
}: {
  medals: Medal[];
  progress: Progress;
  onOpen: () => void;
}) {
  const { streak, rungs } = progress;
  return (
    <section aria-label="Milestones">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="nf-heading text-section">Milestones</h2>
        <span className="nf-mark text-mint">{medals.length + rungs.size} earned</span>
      </div>
      {medals.length > 0 && (
        <>
          <h3 className="mt-3 text-label font-semibold text-primary">Complete sets</h3>
          <Medals medals={medals} />
        </>
      )}
      <h3 className="mt-5 text-label font-semibold text-primary">Days in a row</h3>
      <StreakRibbon streak={streak} won={rungs} onOpen={onOpen} />
    </section>
  );
}

function Clubhouse({
  community,
  balance,
  gameDay,
}: {
  balance: number | null | undefined;
  gameDay: ReturnType<typeof eventTabs>;
  community: Summary | null;
}) {
  // Between seasons a guest is allowed none of the rows, and a heading over none of them reads
  // as a list that did not load.
  if (!community?.enabled && balance == null && gameDay.length === 0) return null;
  return (
    <section className="mt-9" aria-label="Clubhouse">
      <h2 className="nf-heading text-section">Clubhouse</h2>
      <div className="mt-1">
        {community?.enabled && <CommunityEntry summary={community} />}
        {balance != null && (
          <LineLink
            to="/players/shop"
            icon={<Gem />}
            title={`${balance.toLocaleString()} dust`}
            detail="Buy a card, sell a spare or take a bonus pull"
          />
        )}
        {gameDay.map((row) => (
          <LineLink
            key={row.id}
            to={row.to as "/leaderboard" | "/league"}
            icon={<row.icon />}
            title={row.id === "board" ? "Draft Combine" : row.label}
            detail={
              row.id === "board" ? "Every time on the board" : "Race day, draft, votes and archive"
            }
          />
        ))}
        {gameDay.some((row) => row.id === "league") && (
          <LineLink
            to="/awards"
            icon={<Award />}
            title="Awards"
            detail="Vote, and see who won what"
          />
        )}
      </div>
    </section>
  );
}

function Personal({
  privacy,
  collection,
  openSettings,
}: {
  collection: Collection;
  openSettings?: () => void;
  privacy: boolean;
}) {
  const {
    member,
    wasMember,
    roster,
    season: { bundle },
  } = collection;
  const onRoster = rosterKnown(roster)
    ? (bundle?.participants.some((p) => p.participant_id === member?.participantId) ?? false)
    : null;
  return (
    <section className="mt-9" aria-label="Personal">
      <h2 className="nf-heading text-section">Personal</h2>
      <div className="mt-1">
        <LineLink
          to="/claim"
          state={throughDoor}
          search={{ with: "code", next: "/you" }}
          icon={<UserRound />}
          {...playerLine(member && { onRoster }, wasMember)}
        />
        <LineLink
          to="/party"
          icon={<Ticket />}
          title="Party code"
          detail="Were you there? Get on the list"
        />
        {openSettings && <PullSettingsEntry open={openSettings} />}
        {privacy && <PausedSharing />}
        <PausedWishlist />
        <AccountPanel />
      </div>
    </section>
  );
}

function DeviceSection() {
  return (
    <>
      <section className="mt-9" aria-label="This device">
        <h2 className="nf-heading text-section">This device</h2>
        <DeviceSettings className="border-b border-line" />
        {/* These settings survive sign-out and stay on the handset. */}
        <p className="mt-3 text-meta text-muted-foreground">Kept on this device only.</p>
      </section>

      {/* The commissioner knows where this is. Everybody else hits the PIN. */}
      <Link
        to="/admin"
        className="mt-4 inline-flex min-h-11 items-center gap-1.5 text-label font-semibold text-muted-foreground transition-colors hover:text-primary"
      >
        <Settings aria-hidden className="h-3.5 w-3.5" />
        Admin
        <span className="opacity-70">— commissioner tools</span>
      </Link>
    </>
  );
}

function StreakDetails({ progress }: { progress: Progress }) {
  const { streakPending, streakFailed, streak, history, actor, retry } = progress;
  if (streakPending) return <p className="text-sm text-muted-foreground">Reading your streak…</p>;
  if (streakFailed)
    return (
      <div role="alert">
        <p className="text-sm text-muted-foreground">Could not read your streak.</p>
        <button type="button" className="nf-btn nf-btn-alt nf-btn-sm mt-3" onClick={retry}>
          Try again
        </button>
      </div>
    );
  return (
    <StreakLadder
      streak={streak}
      history={history.data ?? []}
      historyLoading={history.isPending && Boolean(actor)}
    />
  );
}

function StreakDrawer({
  progress,
  reading,
  setReading,
}: {
  progress: Progress;
  reading: boolean;
  setReading: (open: boolean) => void;
}) {
  return (
    <Drawer open={reading} onOpenChange={setReading}>
      <DrawerContent className="max-h-[85dvh]">
        <DrawerHeader>
          <DrawerTitle>Daily streak</DrawerTitle>
          <DrawerDescription>One pack a day keeps it alive.</DrawerDescription>
        </DrawerHeader>
        <div className="overflow-y-auto overscroll-contain px-5 pb-6">
          <StreakDetails progress={progress} />
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function useProfile() {
  const member = useMemberSession();
  const activity = usePullActivity();
  const pulls = usePullLayers(activity.summary ? activity.member : null);
  const actor = useSecretActor();
  const season = useEventBundle();
  const { event } = season;
  const dustOn = dustLive(event);
  // Gated twice, the way the vault gates it: a balance nobody can hold and
  // nowhere to spend it is a round trip for a chip that will not render.
  const dust = useDustBalance(dustHolder(dustOn, member));
  const progress = useStreakProgress(actor);
  const collection = useProfileCollection(member, actor, season);
  const showcase = useProfileStage(collection);
  const [editing, setEditing] = useState(false);
  const [reading, setReading] = useState(false);
  const gameDay = eventTabs(navTabs(useNavShape(event)));
  /** Zero is a balance too, and the row is how somebody with none finds out what earns it. */
  const balance = dustOn ? dust.data?.balance : null;
  return {
    activity,
    pulls,
    progress,
    collection,
    showcase,
    editing,
    setEditing,
    reading,
    setReading,
    gameDay,
    balance,
  };
}

type Profile = ReturnType<typeof useProfile>;

function ProfileOverview({ profile }: { profile: Profile }) {
  const { collection, showcase, progress, activity, pulls, setReading, editing, setEditing } =
    profile;
  const { quiet, stage, displayEdit, accountLoading } = showcase;
  const {
    players,
    member,
    actor,
    season: { event },
  } = collection;
  return (
    <div className="min-w-0">
      <ProfilePass collection={collection} showcase={showcase} progress={progress} />
      {!member && !accountLoading && (
        <FrontDoor title="Save your collection" next="/you" className="mt-6">
          Your cards are only on this phone until there is a name on them.
        </FrontDoor>
      )}

      {/* Not before the cards are read: it says which card each note is on. */}
      {member && stage.editor.late !== "loading" && (
        <LeftBehind
          actor={actor}
          name={member.name ?? "your player"}
          eventId={idOf(event)}
          held={stage.held}
          className="mt-6"
        />
      )}
      <PullEntry activity={activity} open={pulls.show} />
      <DailyStreak progress={progress} onOpen={() => setReading(true)} />
      {/* Nobody who holds nothing is asked to arrange it. */}
      {players !== null && stage.held.length > 0 && !stage.coming && (
        <ShowcaseStage
          cards={stage.staged}
          title="On display"
          line={stage.editor.line}
          late={stage.missing}
          onEdit={stage.editor.start ? () => setEditing(true) : undefined}
          editing={editing}
          onOpen={(id) => quiet.show(stage.ids, id, stage.editor.line)}
          edited={<DisplayEdited edit={displayEdit} />}
          className="mt-6"
        />
      )}
    </div>
  );
}

function ProfileSettings({ profile }: { profile: Profile }) {
  const { summary } = useCommunity();
  const { collection, progress, activity, pulls, setReading, balance, gameDay } = profile;
  return (
    <div className="min-w-0">
      <Milestones medals={collection.medals} progress={progress} onOpen={() => setReading(true)} />
      <Clubhouse community={summary} balance={balance} gameDay={gameDay} />
      <Personal
        privacy={Boolean(summary?.privacy && !summary.enabled)}
        collection={collection}
        openSettings={activity.summary ? pulls.settingsFromHere : undefined}
      />
      <DeviceSection />
    </div>
  );
}

/**
 * Everything about you, in one place: your pass, what you put on show, what your streak has
 * paid, and what this handset does.
 *
 * The audit's §4 complaint was that the profile had no home: the account lived
 * in a header dropdown, the claim code on /claim, sound on the pack screen and
 * again in the player page's overflow, and haptics had no switch at all. Every one of
 * those is a setting you change once and then want to find again, and "wherever you last
 * saw it" is not a place.
 *
 * Read-only about the collection, and about the streak. Nothing here mints a
 * session, opens a pack, or claims a rung — those all have a screen already, and
 * a second button for a once-a-day action is a second way for it to half-happen.
 */
function YouPage() {
  const profile = useProfile();
  const { activity, pulls, collection, showcase, progress } = profile;
  const { quiet, stage, displayEdit } = showcase;
  return (
    <div className="card-bg min-h-[var(--page-min-h)]">
      <ProfileDisplay collection={collection} showcase={showcase} />
      <div className="nf-page" inert={quiet.open !== null}>
        <div className="nf-you">
          <ProfileOverview profile={profile} />
          <ProfileSettings profile={profile} />
        </div>
      </div>

      {activity.member && activity.summary && (pulls.sheet || pulls.settings) && (
        <PullSheet
          key={activity.member}
          member={activity.member}
          summary={activity.summary}
          layers={pulls}
        />
      )}
      <ShowcaseSheet
        open={profile.editing}
        onOpenChange={profile.setEditing}
        stage={stage.editor}
        onRetry={collection.rereadCards}
        onSave={displayEdit.onSave}
      />

      <StreakDrawer progress={progress} reading={profile.reading} setReading={profile.setReading} />
    </div>
  );
}

/**
 * Every rung this actor has ever cashed, and the card it paid.
 *
 * Its own hook rather than one in src/hooks, because exactly one screen asks:
 * this is a history somebody opened deliberately, not a number the chrome needs.
 * Same conventions as useStreakStatus next door — gated on the actor so a phone
 * with no identity never asks, and `retry: false` so an expired token shows an
 * empty list rather than three spinners.
 */
function useStreakHistory(actorId: string | null) {
  const fn = useServerFn(getStreakHistory);
  return useQuery({
    queryKey: streakHistoryKey(actorId),
    queryFn: () => fn(),
    enabled: Boolean(actorId),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export default YouPage;
