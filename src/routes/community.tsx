import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { RefreshCw, SlidersHorizontal } from "lucide-react";
import {
  CommunityLine,
  CommunitySharing,
  CommunityTicket,
  ReactionPicker,
  RemoveHighlight,
  StoryActions,
} from "@/components/community";
import { MascotPose } from "@/components/brand/brand-art";
import { PageHead } from "@/components/page-head";
import { ReadFailed } from "@/components/read-failed";
import { useBackStep } from "@/hooks/use-back-step";
import { useCommunity, takeCommunityTarget } from "@/hooks/use-community";
import { useHighlights, type CommunityRequest } from "@/hooks/use-highlights";
import { usePackProgress } from "@/hooks/use-pack-progress";
import { usePackStatus } from "@/hooks/use-pack-status";
import { useSecretActor } from "@/hooks/use-daily-secret";
import { useNavShape } from "@/lib/nav-shape";
import { useActiveEvent } from "@/hooks/use-active-event";
import { packStep, packWaiting } from "@/lib/pack";
import { plainClick } from "@/lib/plain-click";
import type { Story } from "@/lib/community";

export const Route = createFileRoute("/community")({
  head: () => ({
    meta: [
      { title: "What’s Happening — Nobody Famous" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: CommunityPage,
});

function Heading({ settings }: { settings?: () => void }) {
  const router = useRouter();
  return (
    <PageHead
      title="What’s Happening"
      back={{
        to: "/you",
        label: "Back",
        replace: true,
        onClick: (e) => {
          if (!plainClick(e) || !router.history.canGoBack()) return;
          e.preventDefault();
          router.history.back();
        },
      }}
    >
      {settings && (
        <button
          className="nf-round"
          type="button"
          aria-label="Community sharing"
          onClick={settings}
        >
          <SlidersHorizontal aria-hidden size={20} />
        </button>
      )}
    </PageHead>
  );
}

function Loading() {
  return (
    <div role="status">
      <span className="sr-only">Loading highlights…</span>
      <div aria-hidden className="h-44 bg-surface" />
      <div aria-hidden className="mt-6 h-16 border-y border-line" />
    </div>
  );
}

function QuietWeek({ trades, today }: { trades: boolean; today: string }) {
  const status = usePackStatus(useSecretActor());
  const progress = usePackProgress();
  const shape = useNavShape(useActiveEvent().data);
  const open =
    !shape.hidden.includes("pack") &&
    status.data?.day === today &&
    !status.isError &&
    packWaiting(status.data) &&
    packStep({ progress, status: status.data, today, asking: status.isFetching }).kind === "open";
  return (
    <section className="mx-auto max-w-sm py-7 text-center">
      <MascotPose pose="read" className="mx-auto w-[108px]" />
      <h2 className="nf-title my-3">Quiet week</h2>
      <p className="text-body text-muted-foreground">
        {trades
          ? "Standout pulls, finished sets and shared trades appear here."
          : "Standout pulls and finished sets appear here."}
      </p>
      <Link className="nf-btn nf-btn-alt mt-6 w-full" to={open ? "/players/pack" : "/players"}>
        {open ? "Open today’s pack" : "Back to my Vault"}
      </Link>
    </section>
  );
}

// Already league dates. Compare calendar midnights, independent of device time and DST.
function dayLabel(day: string, today: string) {
  if (day === today) return "Today";
  if (Date.parse(today) - Date.parse(day) === 86_400_000) return "Yesterday";
  return new Date(day).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });
}

function Stories({
  stories,
  today,
  select,
}: {
  stories: Story[];
  today: string;
  select: (key: string) => void;
}) {
  const [lead, ...rest] = stories;
  const target = useRef<HTMLElement | null>(null);
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current) return;
    arrived.current = true;
    const key = takeCommunityTarget();
    if (!key || !target.current) return;
    const index = stories.findIndex((s) => s.key === key);
    if (index <= 0) return;
    target.current.querySelectorAll("li")[index - 1]?.scrollIntoView({ block: "center" });
  }, [stories]);
  if (!lead) return null;
  const days = new Map<string, Story[]>();
  for (const item of rest) {
    const rows = days.get(item.day) ?? [];
    rows.push(item);
    days.set(item.day, rows);
  }
  return (
    <section aria-label="This week’s highlights" ref={target}>
      <CommunityTicket story={lead} day={dayLabel(lead.day, today)}>
        <StoryActions lead story={lead} select={() => select(lead.key)} />
      </CommunityTicket>
      {Array.from(days, ([day, items]) => (
        <section key={day}>
          <h2 className="nf-mark mt-6 text-mint">{dayLabel(day, today)}</h2>
          <ul>
            {items.map((item) => (
              <CommunityLine key={item.key} story={item}>
                <StoryActions story={item} lead={false} select={() => select(item.key)} />
              </CommunityLine>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}

type Feed = ReturnType<typeof useHighlights>;

function Week({
  feed,
  trades,
  select,
}: {
  feed: Feed;
  trades: boolean;
  select: (key: string) => void;
}) {
  const { page, restart, query, stories } = feed;
  if (!page) {
    if (query.isFetching || query.isPending) return <Loading />;
    return <ReadFailed says="Couldn’t load highlights" onRetry={restart} />;
  }
  function newest() {
    restart();
    window.scrollTo({ top: 0 });
  }
  return (
    <>
      {page.newer && (
        <button
          type="button"
          className="nf-btn nf-btn-alt fixed top-[calc(env(safe-area-inset-top)+82px)] left-1/2 z-20 max-w-[90vw] -translate-x-1/2"
          onClick={newest}
        >
          New highlights
        </button>
      )}
      {stories.length ? (
        <>
          <Stories stories={stories} today={page.today} select={select} />
          {query.isFetchNextPageError ? (
            <ReadFailed
              says="Couldn’t load earlier highlights."
              onRetry={() => void query.fetchNextPage()}
            />
          ) : query.hasNextPage ? (
            <button
              type="button"
              className="nf-btn nf-btn-alt mt-5 w-full"
              disabled={query.isFetching}
              onClick={() => void query.fetchNextPage()}
            >
              {query.isFetchingNextPage ? "Loading…" : "Show earlier"}
            </button>
          ) : (
            <p className="mt-6 text-center text-label text-muted-foreground">That’s the week.</p>
          )}
        </>
      ) : (
        <QuietWeek trades={trades} today={page.today} />
      )}
      <button
        type="button"
        className="nf-btn nf-btn-ghost mx-auto mt-3 flex text-label"
        disabled={query.isFetching}
        onClick={() => void query.refetch()}
      >
        <RefreshCw aria-hidden size={15} />
        Refresh
      </button>
    </>
  );
}

type Selection = { story: string } | { settings: true };

function Highlights({
  scope,
  reactions,
  trades,
  request,
}: {
  scope: string;
  reactions: boolean;
  trades: boolean;
  request: CommunityRequest;
}) {
  const feed = useHighlights(scope, request);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [message, setMessage] = useState("");
  const step = useBackStep("communitySheet", () => setSelection(null));
  const selected = selection && "story" in selection ? selection.story : null;
  const story = feed.stories.find((s) => s.key === selected);
  const { back, up } = step;
  const missing = selected && (!story || (!story.mine && !story.reaction));
  function open(item: Selection) {
    setMessage("");
    setSelection(item);
    step.take();
  }
  const refresh = () => void feed.query.refetch();
  function finish(message: string) {
    setMessage(message);
    back();
    document.querySelector<HTMLElement>("#main")?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!up || !missing) return;
    const timer = window.setTimeout(() => {
      setMessage("This highlight is no longer available.");
      back();
      document.querySelector<HTMLElement>("#main")?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [missing, up, back]);

  function reconcile(current: Story, replacement: Story | null, removed = false) {
    if (!replacement)
      finish(removed ? "Highlight removed." : "This highlight is no longer available.");
    void feed.reconcile(current.key, replacement);
  }
  return (
    <>
      <Heading settings={() => open({ settings: true })} />
      <p role="status" className="text-body text-mint">
        {message}
      </p>
      <Week feed={feed} trades={trades} select={(key) => open({ story: key })} />
      {up && selection && "settings" in selection && (
        <CommunitySharing
          scope={scope}
          reactions={reactions}
          request={request}
          close={back}
          changed={refresh}
        />
      )}
      {up &&
        story &&
        (story.mine ? (
          <RemoveHighlight
            story={story}
            request={request}
            close={back}
            refresh={refresh}
            removed={(ok) => reconcile(story, null, ok)}
          />
        ) : (
          <ReactionPicker
            story={story}
            request={request}
            close={back}
            refresh={refresh}
            settle={(result) => reconcile(story, result)}
          />
        ))}
    </>
  );
}

function Gate({ children }: { children: ReactNode }) {
  return (
    <>
      <Heading />
      {children}
    </>
  );
}

export default function CommunityPage() {
  const { scope, summary, request, pending, failed, retry, offline } = useCommunity();
  return (
    <div className="card-bg min-h-[var(--page-min-h)]">
      <div className="nf-page nf-community" data-narrow="">
        {offline ? (
          <Gate>
            <p role="status">Connect to see this week’s highlights.</p>
          </Gate>
        ) : pending ? (
          <Gate>
            <Loading />
          </Gate>
        ) : failed ? (
          <Gate>
            <ReadFailed says="Couldn’t load highlights" onRetry={retry} />
          </Gate>
        ) : scope && summary?.enabled ? (
          <Highlights
            key={scope}
            scope={scope}
            reactions={summary.reactions}
            trades={summary.trades}
            request={request}
          />
        ) : (
          <Gate>
            <p>What’s Happening is available to verified members when sharing is open.</p>
            <Link to="/you" replace className="nf-btn nf-btn-alt mt-5">
              Back to You
            </Link>
          </Gate>
        )}
      </div>
    </div>
  );
}
