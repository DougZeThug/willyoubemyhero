import { errorMessage } from "@/lib/errors";
import { myAwardVotesKey } from "@/lib/query-keys";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Lock, Vote } from "lucide-react";
import { useEventBundle } from "@/hooks/use-event-bundle";
import { useEventPhotoUrls, useEventCardUrls } from "@/hooks/use-photo-urls";
import { useEventAwards } from "@/hooks/use-event-social";
import { useMemberSession } from "@/lib/member-token";
import { castAwardVote, getMyAwardVotes } from "@/lib/social.functions";
import { AWARD_CATEGORIES } from "@/lib/awards";
import { PageHead } from "@/components/page-head";
import { ParticipantAvatar } from "@/components/participant-avatar";
import { cn } from "@/lib/utils";
import { FeedDegradedBanner, FeedError, FeedLoading } from "@/components/feed-state";
import { readFailedMessage } from "@/lib/feed-read";
import { cue } from "@/lib/card-sfx";
import { throughDoor } from "@/lib/way-out";

export const Route = createFileRoute("/awards")({
  head: () => ({
    meta: [
      { title: "League Awards — Nobody Famous" },
      {
        name: "description",
        content: "Vote on the league superlatives. One vote per member per category.",
      },
      { property: "og:title", content: "Nobody Famous — League Awards" },
      { property: "og:description", content: "Vote on the superlatives that actually matter." },
    ],
  }),
  component: AwardsPage,
});

// eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it
function AwardsPage() {
  const { event, bundle, loading, error, realtimeDegraded, refetch } = useEventBundle();
  const photos = useEventPhotoUrls(event?.id ?? null);
  const cards = useEventCardUrls(event?.id ?? null);
  const me = useMemberSession();
  const qc = useQueryClient();
  const awards = useEventAwards(event?.id ?? null);
  const myVotesFn = useServerFn(getMyAwardVotes);
  const voteFn = useServerFn(castAwardVote);
  const [pending, setPending] = useState<string | null>(null);

  const locked = !!event?.awards_locked;

  // The reveal's third state, and the lock itself is what creates it.
  //
  // `locked` comes off the event row, which /awards reads from the bundle on a
  // timer of its own, while the winners ride a query of their own -- so `locked`
  // flips on whichever answers first, regularly with the tally still in flight.
  // An empty tally at that moment says nothing about the result, and asserting
  // "No votes cast." over it announced the wrong answer to the whole garden.
  //
  // So the tally says whether it was read under the lock, rather than this screen
  // guessing from isFetching and an empty array -- which cannot tell the flip race
  // apart from its own aftermath, and had a closed combine where nobody voted
  // flashing "Counting the votes…" on every 15s poll, forever, about a count that
  // finished hours ago. getAwards reads awards_locked before the rows and
  // close_award_voting publishes them before it sets the flag, so lockedAtRead
  // true means this list is the final one.
  const countingVotes = !awards.lockedAtRead;

  const myVotes = useQuery({
    queryKey: myAwardVotesKey(event?.id, me?.participantId),
    queryFn: () => myVotesFn({ data: { eventId: event!.id } }),
    enabled: !!event?.id && !!me,
    staleTime: 30_000,
  });

  const voteByCategory = useMemo(() => {
    const map = new Map<string, string>();
    for (const v of myVotes.data ?? []) map.set(v.category, v.target_participant_id);
    return map;
  }, [myVotes.data]);

  const roster = useMemo(
    () =>
      [...(bundle?.participants ?? [])].sort((a, b) =>
        a.participant.name.localeCompare(b.participant.name),
      ),
    [bundle],
  );

  const winnersByCategory = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const a of awards.winners) {
      if (!a.award_type || !a.participant_id) continue;
      const list = map.get(a.award_type) ?? [];
      list.push(a.participant_id);
      map.set(a.award_type, list);
    }
    return map;
  }, [awards.winners]);

  async function vote(category: string, targetParticipantId: string) {
    if (!event?.id || !me || locked) return;
    setPending(`${category}:${targetParticipantId}`);
    try {
      await voteFn({ data: { eventId: event.id, category, targetParticipantId } });
      await qc.invalidateQueries({ queryKey: myAwardVotesKey(event.id, me.participantId) });
      cue("stamp");
      toast.success("Vote recorded");
    } catch (e) {
      toast.error(errorMessage(e, "Could not vote"));
    } finally {
      setPending(null);
    }
  }

  const nameOf = (participantId: string) =>
    roster.find((p) => p.participant_id === participantId)?.participant.name ?? "Someone";

  if (loading && !bundle) {
    return (
      <div className="card-bg min-h-[var(--page-min-h)]">
        <div className="nf-page" data-narrow="">
          <FeedLoading label="Reading the awards…" />
        </div>
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <div className="card-bg min-h-[var(--page-min-h)]">
        <div className="nf-page" data-narrow="">
          <FeedError message={error.message} onRetry={() => void refetch()} />
        </div>
      </div>
    );
  }

  return (
    <div className="card-bg min-h-[var(--page-min-h)]">
      <div className="nf-page" data-narrow="">
        <PageHead title="Awards" back={{ to: "/league", label: "Back to the League" }} />
        <p className="mt-2 text-meta text-muted-foreground">
          {locked
            ? "Voting is closed. Here's how it landed."
            : "One vote per category. You can change your mind until the commissioner closes voting — nobody sees the tally before then."}
        </p>
        {(realtimeDegraded || !!error) && <FeedDegradedBanner className="mt-4" />}

        {!me && !locked && (
          <div className="nf-slip mt-5">
            <Link
              to="/claim"
              state={throughDoor}
              search={{ next: "/awards" }}
              className="inline-flex min-h-11 items-center font-bold text-primary underline active:opacity-70"
            >
              Claim your player
            </Link>{" "}
            <span className="text-muted-foreground">to vote.</span>
          </div>
        )}

        <div className="mt-7 space-y-9">
          {AWARD_CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const myVote = voteByCategory.get(cat.id);
            const winners = winnersByCategory.get(cat.id) ?? [];
            return (
              <section key={cat.id}>
                <div className="mb-1 flex items-center gap-2">
                  <Icon className="h-5 w-5 text-violet" aria-hidden />
                  <h2 className="nf-heading text-section">{cat.label}</h2>
                  {locked && <Lock className="h-3.5 w-3.5 text-muted-foreground" />}
                </div>
                <p className="mb-3 text-meta text-muted-foreground">{cat.blurb}</p>

                {locked ? (
                  winners.length ? (
                    <div className="flex flex-wrap gap-2">
                      {winners.map((pid) => (
                        <Link
                          key={pid}
                          to="/players/$id"
                          params={{
                            id: roster.find((p) => p.participant_id === pid)?.id ?? "",
                          }}
                          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-gold px-4 text-sm font-bold text-ink hover:bg-paper"
                        >
                          <Icon className="h-4 w-4" aria-hidden />
                          {nameOf(pid)}
                        </Link>
                      ))}
                      {winners.length > 1 && (
                        <span className="self-center text-label text-muted-foreground">tied</span>
                      )}
                    </div>
                  ) : (
                    // The AWARDS query, not the event bundle. Reading the
                    // bundle's failure list here meant a failed splits or
                    // penalties read claimed the votes were unreadable.
                    <p className="text-meta text-muted-foreground">
                      {awards.isError
                        ? readFailedMessage("votes")
                        : countingVotes
                          ? "Counting the votes…"
                          : "No votes cast."}
                    </p>
                  )
                ) : (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {roster.map((p) => {
                      const pid = p.participant_id;
                      const chosen = myVote === pid;
                      const key = `${cat.id}:${pid}`;
                      return (
                        <button
                          key={p.id}
                          onClick={() => vote(cat.id, pid)}
                          disabled={!me || pending === key}
                          className={cn(
                            "flex min-h-12 cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-1.5 text-left transition-[color,background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] enabled:active:scale-[0.97] disabled:opacity-50",
                            chosen
                              ? "border-gold bg-gold/10"
                              : "border-line bg-card hover:border-violet",
                          )}
                        >
                          <ParticipantAvatar
                            name={p.participant.name}
                            cardUrl={cards.data?.[p.id]?.front ?? null}
                            photoUrl={
                              photos.data?.[p.id] ?? p.participant.profile_image_url ?? null
                            }
                            size={24}
                          />
                          <span
                            className={cn(
                              "min-w-0 flex-1 line-clamp-2 text-label font-semibold",
                              chosen ? "text-primary" : "text-foreground",
                            )}
                          >
                            {p.participant.name}
                          </span>
                          {chosen && <Vote className="h-3.5 w-3.5 shrink-0 text-primary" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>

        {!locked && me && (
          <p className="mt-5 text-center text-meta text-muted-foreground">
            Voted in {voteByCategory.size} of {AWARD_CATEGORIES.length} categories.
          </p>
        )}
      </div>
    </div>
  );
}

export default AwardsPage;
