import { MascotPose } from "@/components/brand/brand-art";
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

/**
 * The binder, when nothing in it answers to what was asked.
 *
 * One message for the whole binder rather than one under a heading. "No spares yet" used to
 * sit under Roster, with three secrets nobody had asked for still standing above it.
 */
export function VaultEmpty({
  filter,
  searching,
  counting,
  onClearSearch,
  onShowAll,
}: {
  filter: VaultFilter;
  searching: boolean;
  /** A shelf has not answered yet, so "none" would be a guess. */
  counting: boolean;
  onClearSearch: () => void;
  onShowAll: () => void;
}) {
  if (counting) {
    return (
      <p role="status" className="p-6 text-center text-muted-foreground">
        Still counting your cards…
      </p>
    );
  }
  const { title, line } = searching ? NONE.all : NONE[filter];
  return (
    <div className="nf-stage-empty">
      <MascotPose pose="read" />
      <div>
        <h2 className="nf-heading">{title}</h2>
        <p className="mt-1 text-muted-foreground">{line}</p>
        <div className="flex flex-wrap gap-x-5">
          {searching && (
            <button type="button" className="nf-textlink" onClick={onClearSearch}>
              Clear the search
            </button>
          )}
          {filter !== "all" && (
            <button type="button" className="nf-textlink" onClick={onShowAll}>
              Show every card
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
