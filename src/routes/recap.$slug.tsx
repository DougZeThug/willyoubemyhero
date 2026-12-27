import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { PageHead } from "@/components/page-head";
import { getArchivedRecap } from "@/lib/media.functions";
import { formatTime } from "@/lib/format";
import { jsonLd } from "@/lib/json-ld";
import { standingsRows } from "@/hooks/use-standings-rows";

export const Route = createFileRoute("/recap/$slug")({
  head: ({ params }) => ({
    meta: [
      { title: `Recap · ${params.slug} — Nobody Famous` },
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
    <div className="card-bg min-h-[var(--page-min-h)]">
      <div className="nf-page" data-narrow="">
        <PageHead
          title={`${snap.event.name} ${snap.event.year ?? ""}`.trim()}
          back={{ to: "/analytics", label: "Back to splits and records" }}
        />
        <p className="mb-7 mt-2 text-sm text-muted-foreground">
          Archived {new Date(recap.created_at).toLocaleDateString()}
        </p>

        <section className="mb-10">
          <h2 className="nf-heading border-b border-line pb-2 text-section">Final leaderboard</h2>
          <ol>
            {results.map((r) => (
              <li key={r.run.id} className="nf-run" data-podium={r.place <= 3 ? "" : undefined}>
                <span className="nf-place">{String(r.place).padStart(2, "0")}</span>
                <span className="min-w-0 flex-1 truncate font-bold">
                  {r.ep?.participant?.name ?? "?"}
                </span>
                <span className="nf-time text-base">{formatTime(r.run.official_time_ms)}</span>
              </li>
            ))}
          </ol>
        </section>

        {drafts.length > 0 && (
          <section className="mb-10">
            <h2 className="nf-heading border-b border-line pb-2 text-section">Final draft order</h2>
            <ol>
              {drafts.map((d) => {
                const ep = snap.participants.find((p) => p.participant_id === d.participant_id);
                return (
                  <li key={d.selection_order} className="nf-run">
                    <span className="nf-place">{String(d.draft_position).padStart(2, "0")}</span>
                    <span className="min-w-0 flex-1 truncate font-bold">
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
