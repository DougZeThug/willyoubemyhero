/**
 * "League Heroes / Mythic / ×2": where a card is from, what this copy is, and how many are held.
 *
 * What it is and how many go together. Where there is no room the shelf's name has a line of
 * its own and the two of them the next, and no line begins with the slash that joined them
 * (`.nf-facts`).
 */
export function CardLine({
  from,
  copy,
  copies,
}: {
  /** The set or the roster. A card out of no set has none. */
  from: string | null;
  /** Its level or finish, in its own colour. */
  copy?: { label: string; color: string } | null;
  /** Null for a card that is not held. */
  copies: number | null;
}) {
  return (
    <div className="nf-mark nf-facts">
      {from && <span>{from}</span>}
      {(copy || copies !== null) && (
        <span className="nf-facts-copy">
          {copy && <span style={{ color: copy.color }}>{copy.label}</span>}
          {copies !== null && <span aria-label={`${copies} held`}>×{copies}</span>}
        </span>
      )}
    </div>
  );
}
