import { Layers, Users, SlidersHorizontal, Timer, Settings2 } from "lucide-react";
import { cn } from "@/lib/utils";

const areas = [
  { name: "Timing", icon: Timer },
  { name: "Cards", icon: Layers },
  { name: "People", icon: Users },
  { name: "Event", icon: Settings2 },
  { name: "Features", icon: SlidersHorizontal },
] as const;
export type Area = (typeof areas)[number]["name"];

export function ConsoleNav({ area, choose }: { area: Area; choose: (next: Area) => void }) {
  return (
    <nav
      aria-label="Admin tools"
      className="flex flex-wrap gap-1 rounded-2xl border border-line bg-card p-1"
    >
      {areas.map(({ name, icon: Icon }) => (
        <button
          key={name}
          type="button"
          aria-pressed={area === name}
          onClick={() => choose(name)}
          className={cn(
            "flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-2 text-xs font-bold sm:min-h-12 sm:flex-row sm:gap-2 sm:text-sm",
            area === name
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-white/5 hover:text-foreground",
          )}
        >
          <Icon aria-hidden className="size-5" />
          {name}
        </button>
      ))}
    </nav>
  );
}
