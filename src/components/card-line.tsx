/**
 * "League Heroes / Mythic": where a card is from and what this copy is, under its name.
 *
 * How many are held is not on it. That is with the rest of the print's details, and a second
 * thing to wrap here is how a "/ ×1" once came to stand on a line by itself. Where there is no
 * room for both the copy takes the next line, without the slash that joined them (`.nf-facts`).
 */
export function CardLine({
  from,
  copy,
}: {
  /** The set or the roster. A card out of no set has none. */
  from: string | null;
  /** Its level or finish, in its own colour. */
  copy?: { label: string; color: string } | null;
}) {
  return (
    <div className="nf-mark nf-facts">
      {from && <span>{from}</span>}
      {copy && <span style={{ color: copy.color }}>{copy.label}</span>}
    </div>
  );
}
