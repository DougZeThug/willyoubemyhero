import { LivePose } from "@/components/brand/live-mascot";
import type { VaultFilter } from "@/lib/vault-layout";

/** Why nothing answers to this filter. Each has a different next move, so each has its words. */
const NONE: Record<VaultFilter, { title: string; line: string }> = {
  all: { title: "Nothing here", line: "No card you can see has that name." },
  owned: { title: "Nothing packed yet", line: "Open today's pack and it lands here." },
  // The roster is public, so "everybody" is a fact. A secret nobody has found is unknown
  // rather than missing, and this is not the place to hint at one.
  missing: { title: "Nobody missing", line: "You have packed everybody on the roster." },
  spares: { title: "No spares yet", line: "A second copy of any card turns up here." },
};

const OF = { owned: "cards you own", missing: "missing cards", spares: "spares" } as const;

/**
 * The binder, when nothing in it answers to what was asked.
 *
 * One message for the whole binder rather than one under a heading. "No spares yet" used to
 * sit under Roster, with three secrets nobody had asked for still standing above it.
 */
export function VaultEmpty({
  filter,
  query,
  searchId,
  counting,
  onClearSearch,
  onShowAll,
}: {
  filter: VaultFilter;
  /** What is in the search box, as it was typed. */
  query: string;
  /** He looks up from his paper once in a search, not at every letter that is put right. */
  searchId: string;
  /** A shelf has not answered yet, so "none" would be a guess. */
  counting: boolean;
  onClearSearch: () => void;
  /** Drops the filter and keeps the search. */
  onShowAll: () => void;
}) {
  if (counting) {
    return (
      <p role="status" className="p-6 text-center text-muted-foreground">
        Still counting your cards…
      </p>
    );
  }
  const wanted = query.trim();
  const { title, line } =
    wanted === ""
      ? NONE[filter]
      : filter === "all"
        ? NONE.all
        : // Never "no card has that name" over a part of the binder. They may well hold it.
          { title: `No ${OF[filter]} match “${wanted}”`, line: "It may be with your other cards." };
  return (
    <div className="nf-stage-empty">
      <LivePose pose="read" once={searchId} />
      <div>
        <h2 className="nf-heading [overflow-wrap:anywhere]">{title}</h2>
        <p className="mt-1 text-muted-foreground">{line}</p>
        <div className="flex flex-wrap gap-x-5">
          {filter !== "all" && (
            <button type="button" className="nf-textlink" onClick={onShowAll}>
              {wanted ? "Search all cards" : "Show every card"}
            </button>
          )}
          {wanted && (
            <button type="button" className="nf-textlink" onClick={onClearSearch}>
              Clear the search
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
