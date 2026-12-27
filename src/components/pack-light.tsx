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
  return (
    <div
      aria-hidden
      className="nf-pack-light"
      style={tint ? ({ "--pk-light": tint } as React.CSSProperties) : undefined}
    >
      <div className="nf-pack-halo" />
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
