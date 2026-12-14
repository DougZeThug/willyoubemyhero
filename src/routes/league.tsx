import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRight, Settings, Trophy } from "lucide-react";
import { LEAGUE_LINKS } from "@/lib/league";

export const Route = createFileRoute("/league")({
  head: () => ({
    meta: [
      { title: "The League — Will YOU Be My Hero?" },
      {
        name: "description",
        content: "Race-day timing, running order, draft picks, superlatives and the stat archive.",
      },
      { property: "og:title", content: "Will YOU Be My Hero? — The League" },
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
    <div className="circuit-bg min-h-[var(--page-min-h)]">
      <div className="mx-auto max-w-6xl px-page-x py-6">
        <div className="mb-5 border-b border-primary/20 pb-4">
          <div className="flex items-center gap-2 text-primary">
            <Trophy className="h-5 w-5" />
            <span className="font-display text-label font-bold uppercase tracking-[0.08em]">
              Combine
            </span>
          </div>
          <h1 className="mt-1 font-display text-3xl font-black uppercase leading-none">
            The League
          </h1>
          <p className="mt-2 text-meta text-muted-foreground">
            The combine sleeps until next summer. The cards don't.
          </p>
        </div>

        {/* One list rather than a grid of equal tiles. Five same-sized boxes,
            each an icon over a title over a line, is the feature-card template
            (unslop audit); a list keeps the icons in one column and lets the
            blurb read as a line beside its name. */}
        <ul className="surface-panel divide-y divide-border overflow-hidden rounded-xl border border-border">
          {LEAGUE_LINKS.map((l) => {
            const Icon = l.icon;
            return (
              <li key={l.to}>
                <Link
                  to={l.to}
                  className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5"
                >
                  <Icon className="h-5 w-5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-sm font-black uppercase tracking-[0.08em]">
                      {l.label}
                    </span>
                    <span className="block text-meta leading-snug text-muted-foreground">
                      {l.blurb}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>

        {/* Styled down to utility rather than given a tile: the commissioner
            knows where this is, and everybody else tapping it hits the PIN. */}
        <Link
          to="/admin"
          className="mt-4 inline-flex min-h-11 items-center gap-1.5 text-label font-bold uppercase tracking-[0.08em] text-muted-foreground transition-colors hover:text-primary"
        >
          <Settings className="h-3.5 w-3.5" />
          Admin
          <span className="font-sans tracking-normal opacity-70">— commissioner tools</span>
        </Link>
      </div>
    </div>
  );
}
