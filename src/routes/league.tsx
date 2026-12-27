import { createFileRoute, Link } from "@tanstack/react-router";
import { Settings } from "lucide-react";
import { LineLink } from "@/components/line-row";
import { CombineTabs, PageHead } from "@/components/page-head";
import { LEAGUE_LINKS } from "@/lib/league";

export const Route = createFileRoute("/league")({
  head: () => ({
    meta: [
      { title: "The League — Nobody Famous" },
      {
        name: "description",
        content: "Race-day timing, running order, draft picks, superlatives and the stat archive.",
      },
      { property: "og:title", content: "Nobody Famous — The League" },
      { property: "og:description", content: "Everything the combine leaves behind." },
    ],
  }),
  component: LeaguePage,
});

/**
 * Deliberately fetches nothing.
 *
 * Every screen behind these rows loads its own data, the board is one tab away,
 * and a hub that spinners on the way to a screen nobody visits between combines
 * is a loading state bought with nothing.
 */
function LeaguePage() {
  return (
    <div className="card-bg min-h-[var(--page-min-h)]">
      <div className="nf-page" data-narrow="">
        <PageHead title="Draft Combine" back={{ to: "/you", label: "Back to your pass" }} />
        <CombineTabs />
        <div className="nf-score mb-3">
          <p className="nf-mark text-mint">The League</p>
          <p className="nf-heading mt-1.5 text-[1.375rem] leading-tight">
            The combine sleeps until next summer. The cards don&apos;t.
          </p>
        </div>
        <ul>
          {LEAGUE_LINKS.map((l) => (
            <li key={l.to}>
              <LineLink to={l.to} icon={<l.icon />} title={l.label} detail={l.blurb} />
            </li>
          ))}
        </ul>

        {/* Styled down to utility rather than given a tile: the commissioner
            knows where this is, and everybody else tapping it hits the PIN. */}
        <Link
          to="/admin"
          className="mt-4 inline-flex min-h-11 items-center gap-1.5 text-label font-semibold text-muted-foreground transition-colors hover:text-primary"
        >
          <Settings className="h-3.5 w-3.5" />
          Admin
          <span className="opacity-70">— commissioner tools</span>
        </Link>
      </div>
    </div>
  );
}
