import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { getArchivedRecap } from "@/lib/media.functions";
import { formatTime } from "@/lib/format";
import { jsonLd } from "@/lib/json-ld";
import { standingsRows } from "@/hooks/use-standings-rows";

export const Route = createFileRoute("/recap/$slug")({
  head: ({ params }) => ({
    meta: [
      { title: `Recap · ${params.slug} — Draft Combine` },
      {
        name: "description",
        content: "Archived draft combine recap: final leaderboard and draft order.",
      },
      { property: "og:title", content: `Draft Combine Recap · ${params.slug}` },
      { property: "og:description", content: "Final combine results and draft order." },
      { property: "og:type", content: "article" },
    ],
    scripts: [
      {
        type: "application/ld+json",
        // params.slug is attacker-controlled and this is a raw inline script body.
        children: jsonLd({
          "@context": "https://schema.org",
          "@type": "Article",
          headline: `Draft Combine Recap · ${params.slug}`,
          url: `https://willyoubemyhero.com/recap/${params.slug}`,
        }),
      },
    ],
  }),
  loader: async ({ params }) => {
    const recap = await getArchivedRecap({ data: { slug: params.slug } });
    if (!recap) throw notFound();
    return recap;
  },
  errorComponent: () => (
    <div className="p-8 text-center text-muted-foreground">Recap failed to load.</div>
  ),
  notFoundComponent: () => (
    <div className="p-8 text-center">
      <p className="text-muted-foreground">No recap found.</p>
      <Link to="/analytics" className="mt-4 inline-block text-primary underline">
        Back to archive
      </Link>
    </div>
  ),
  component: RecapPage,
});

type Snapshot = {
  event: { name: string; year: number | null };
  participants: Array<{
    id: string;
    participant_id: string;
    // Optional because an archive written before the column existed has no such
    // key, and standings() reads absent as in contention rather than out.
    participation_status?: string;
    participant?: { name: string; fantasy_team_name?: string | null } | null;
  }>;
  runs: Array<{
    id: string;
    participant_id: string;
    is_official: boolean;
    official_time_ms: number | null;
    /** Optional for the same reason as participation_status above. */
    status?: string;
  }>;
  drafts: Array<{ selection_order: number; participant_id: string; draft_position: number }>;
};

function RecapPage() {
  // The loader throws notFound() when there is no row, so this is always present.
  // Typed off the server function because useLoaderData widens it to include
  // undefined here; the rule's suggested generic form does not compile.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
  const recap = Route.useLoaderData() as NonNullable<Awaited<ReturnType<typeof getArchivedRecap>>>;
  const snap = recap.snapshot as Snapshot;
  // The board's own rules, so an archived leaderboard says what the live one said:
  // one row per athlete, a dead heat sharing its number, anybody out of contention
  // off it. An archive carrying no statuses keeps everybody, which is the old
  // behaviour exactly.
  const results = standingsRows(snap);
  const drafts = [...snap.drafts].sort((a, b) => a.draft_position - b.draft_position);

  return (
    <div className="circuit-bg min-h-[var(--page-min-h)] px-page-x py-6">
      <div className="mx-auto max-w-3xl space-y-6">
        <header>
          <div className="font-display text-label font-black uppercase tracking-[0.08em] text-primary">
            Recap · Archived {new Date(recap.created_at).toLocaleDateString()}
          </div>
          <h1 className="font-display text-3xl font-black uppercase leading-none">
            {snap.event.name} {snap.event.year ?? ""}
          </h1>
        </header>

        <section>
          <h2 className="mb-2 font-display text-label font-black uppercase tracking-[0.08em] text-primary/80">
            Final Leaderboard
          </h2>
          <ol className="space-y-1.5">
            {results.map((r) => (
              <li
                key={r.run.id}
                className="flex items-center gap-3 rounded-md border border-primary/10 bg-panel px-3 py-2"
              >
                <span className="grid h-7 w-7 place-items-center rounded-full bg-primary/15 text-[11px] font-black text-primary">
                  {r.place}
                </span>
                <span className="flex-1 truncate text-sm font-semibold uppercase tracking-wide">
                  {r.ep?.participant?.name ?? "?"}
                </span>
                <span className="timer-digits text-primary">
                  {formatTime(r.run.official_time_ms)}
                </span>
              </li>
            ))}
          </ol>
        </section>

        {drafts.length > 0 && (
          <section>
            <h2 className="mb-2 font-display text-label font-black uppercase tracking-[0.08em] text-primary/80">
              Final Draft Order
            </h2>
            <ol className="space-y-1.5">
              {drafts.map((d) => {
                const ep = snap.participants.find((p) => p.participant_id === d.participant_id);
                return (
                  <li
                    key={d.selection_order}
                    className="flex items-center gap-3 rounded-md border border-primary/10 bg-panel px-3 py-2"
                  >
                    <span className="grid h-7 w-7 place-items-center rounded-full bg-primary text-primary-foreground text-[11px] font-black">
                      {d.draft_position}
                    </span>
                    <span className="flex-1 truncate text-sm font-semibold uppercase tracking-wide">
                      {ep?.participant?.name ?? "?"}
                    </span>
                  </li>
                );
              })}
            </ol>
          </section>
        )}
      </div>
    </div>
  );
}
