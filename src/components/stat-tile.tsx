/**
 * The bezelled number tile used across a card page.
 *
 * Lifted out of players.$id.tsx when the pack stats section needed the same
 * thing. The border deliberately mixes `--tier` rather than taking a colour prop:
 * the card page sets that variable once on its root, so a tile picks up the
 * player's rarity wherever it is dropped.
 */
import { cn } from "@/lib/utils";

export function StatTile({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div
      className="min-w-0 rounded-[10px] border bg-surface px-1.5 py-2.5 text-center"
      style={{ borderColor: "color-mix(in oklab, var(--tier) 26%, var(--line))" }}
    >
      <div className="text-meta font-semibold text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-0.5 whitespace-nowrap font-display font-black leading-tight",
          // A time is twice as long as a rank, in a tile of the same width.
          mono ? "timer-digits tabular text-[clamp(0.875rem,4vw,1.125rem)]" : "text-xl",
        )}
        style={{ color: "var(--tier)" }}
      >
        {value}
      </div>
    </div>
  );
}
