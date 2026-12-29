import { useState, type CSSProperties } from "react";

/** Where the sparks stand round a pack, in percent, and how big. Fixed, so they never jump. */
const SPARKS = [
  { x: 10, y: 27, size: 20, tone: "paper" },
  { x: 15, y: 75, size: 15, tone: "paper" },
  { x: 86, y: 68, size: 22, tone: "gold" },
  { x: 6, y: 59, size: 9, tone: "gold" },
  { x: 85, y: 19, size: 11, tone: "mint" },
  { x: 92, y: 31, size: 10, tone: "mint" },
] as const;

/**
 * The light a pack and its cards lie in: a pool, a dial and a few sparks.
 *
 * Violet, whatever is in the pack. `tint` is for a card that is face up, and only then: the
 * room must never know something its owner does not.
 */
export function PackLight({ tint = null }: { tint?: string | null }) {
  // The tint stays on its own pool while that goes dark, so the room changes colour by one light
  // fading over the other and not from one frame to the next.
  const [last, setLast] = useState(tint);
  if (tint && tint !== last) setLast(tint);
  return (
    <div aria-hidden className="nf-pack-light">
      <div className="nf-pack-halo" data-out={tint ? "" : undefined} />
      {last && (
        <div
          className="nf-pack-halo"
          data-out={tint ? undefined : ""}
          style={{ "--pk-light": last } as CSSProperties}
        />
      )}
      <div className="nf-pack-dial" />
      {SPARKS.map(({ x, y, size, tone }) => (
        <i
          key={`${x}-${y}`}
          style={{ left: `${x}%`, top: `${y}%`, width: size, color: `var(--${tone})` }}
        />
      ))}
    </div>
  );
}
