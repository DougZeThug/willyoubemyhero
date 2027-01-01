import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { isOnlineNow, useIsOnline } from "@/hooks/use-online";
import { useMemberSession } from "@/lib/member-token";
import { useMemberQuery } from "@/hooks/use-member-query";
import { useCollectionTrophies } from "@/hooks/use-collection-trophies";
import { useActiveEvent } from "@/hooks/use-active-event";
import { useMySecrets } from "@/hooks/use-daily-secret";
import { useEventCardBack, useEventCardUrls } from "@/hooks/use-photo-urls";
import { privateRead, stillReading } from "@/hooks/use-pull-activity";
import type { PullSelection } from "@/hooks/use-pull-layers";
import { rarityMap, rarityStyle } from "@/lib/card-rarity";
import { universalBack } from "@/lib/collection-view";
import { completedIds } from "@/lib/collection-trophies";
import { getEventBundle } from "@/lib/event.functions";
import { memberIdentity } from "@/lib/identity";
import type { PullCard } from "@/lib/pull-activity";
import { getPullMoment } from "@/lib/pull-activity.functions";
import { eventBundleKey, pullCardKey } from "@/lib/query-keys";
import { CardViewer, type ViewerCard } from "./card-viewer";
import { ReadFailed } from "./read-failed";
import { rosterViewerCard, secretViewerCard } from "./viewer-cards";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "./ui/drawer";

type Back = { close: () => void };

function Waiting({ close, retry, missing }: Back & { retry?: () => void; missing?: boolean }) {
  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DrawerContent className="max-h-[85dvh]">
        <div className="overflow-y-auto overscroll-contain p-5">
          <DrawerTitle>Your card</DrawerTitle>
          <DrawerDescription className="my-3">
            {missing
              ? "This card isn’t available in your Vault."
              : retry
                ? "Couldn’t verify your copy."
                : "Checking your copy…"}
          </DrawerDescription>
          {retry && <ReadFailed says="Check your connection." onRetry={retry} />}
          <button type="button" className="nf-btn nf-btn-alt w-full" onClick={close}>
            Back to pulls
          </button>
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function OneCard({ card, close }: Back & { card: ViewerCard }) {
  // Look at this print alone. No export, trade, related cards or additional route.
  return (
    <CardViewer
      cards={[card]}
      index={0}
      onStep={() => undefined}
      looking
      onClose={close}
      backLabel="Back to pulls"
    />
  );
}

function RosterCopy({ card, close }: Back & { card: Extract<PullCard, { kind: "roster" }> }) {
  // The matching roster can be from another season. Do not silently substitute this year's.
  const read = useServerFn(getEventBundle);
  const bundle = useQuery({
    queryKey: eventBundleKey(card.eventId),
    queryFn: () => read({ data: { eventId: card.eventId } }),
    staleTime: 3_000,
    retry: false,
  });
  const urls = useEventCardUrls(card.eventId);
  const back = useEventCardBack(card.eventId);
  if (bundle.isError || bundle.data?.failed.includes("event_participants"))
    return <Waiting close={close} retry={() => bundle.refetch()} />;
  if (bundle.isPending) return <Waiting close={close} />;
  const ep = bundle.data.participants.find((row) => row.id === card.id);
  if (!ep) return <Waiting close={close} missing />;
  const copy = rosterViewerCard({
    ep,
    bundle: bundle.data,
    art: urls.data?.[ep.id],
    eventBack: universalBack(back.data?.urls),
    rarity: rarityMap(bundle.data).get(ep.id) ?? rarityStyle("base"),
    held: { count: card.count, edition: card.edition },
  });
  return <OneCard close={close} card={copy} />;
}

function SecretCopy({ member, id, close }: Back & { member: string; id: string }) {
  const mine = useMySecrets(memberIdentity(member));
  const event = useActiveEvent();
  const back = useEventCardBack(event.data?.id);
  const trophies = useCollectionTrophies();
  if (mine.isError) return <Waiting close={close} retry={() => mine.refetch()} />;
  if (mine.isPending) return <Waiting close={close} />;
  const owned = mine.data.cards.find((copy) => copy.id === id && copy.count > 0);
  if (!owned) return <Waiting close={close} missing />;
  const copy = secretViewerCard(owned, {
    eventBack: universalBack(back.data?.urls),
    completed: owned.collection
      ? completedIds(trophies.data?.trophies ?? [], member).has(owned.collection)
      : false,
  });
  return <OneCard close={close} card={copy} />;
}

/** A hint from the sheet is never authority to open a viewer. Read the moment again first. */
export function PullCardViewer({
  member,
  selected,
  close,
}: Back & { member: string; selected: PullSelection & { owner: string | null } }) {
  const check = useServerFn(getPullMoment);
  const online = useIsOnline();
  const session = useMemberSession();
  const active =
    online && isOnlineNow() && session?.participantId === member && selected.owner === member;
  const result = useMemberQuery({
    queryKey: pullCardKey(member, selected.key),
    ...privateRead,
    enabled: active,
    queryFn: async () => {
      if (selected.owner !== member || !stillReading(member)) throw new Error("Cannot verify copy");
      const moment = await check({ data: { key: selected.key } });
      if (!stillReading(member)) throw new Error("Cannot verify copy");
      return moment;
    },
  });
  if (!active || result.isError || result.isPaused)
    return <Waiting close={close} retry={() => result.refetch()} />;
  if (result.isPending) return <Waiting close={close} />;
  const match = result.data?.cards.find(
    (row) => row.kind === selected.card.kind && row.id === selected.card.id,
  );
  if (!match) return <Waiting close={close} missing />;
  // Keep flip state on focus, while withholding the art until the check completes.
  return (
    <div hidden={result.isFetching}>
      {match.kind === "roster" ? (
        <RosterCopy card={match} close={close} />
      ) : (
        <SecretCopy member={member} id={match.id} close={close} />
      )}
    </div>
  );
}
