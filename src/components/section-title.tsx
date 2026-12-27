/**
 * The card register's section heading.
 *
 * The count sits BESIDE the h2 rather than inside it, and that is not a styling
 * preference: the e2e suite reaches these headings by anchored accessible name
 * (`/^the market$/i`), and a count folded into the heading would make that name
 * "The market 3" and fail every one of them.
 */
export function SectionTitle({
  icon,
  label,
  count,
}: {
  icon?: React.ReactNode;
  label: string;
  count?: number;
}) {
  return (
    <div className="nf-rule mb-3">
      {icon}
      <h2 className="nf-heading text-section">{label}</h2>
      {count !== undefined && <span className="nf-mark text-mint">{count}</span>}
    </div>
  );
}
