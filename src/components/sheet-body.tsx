import { memo, type ReactNode } from "react";

/** Draws what it was last given while its sheet was open, and nothing newer once it closes. */
const Held = memo(
  function Held({ children }: { open: boolean; children: ReactNode }) {
    return <>{children}</>;
  },
  (_, next) => !next.open,
);

/**
 * What a sheet holds, still there while the sheet slides away.
 *
 * The deal behind it is gone from the state the moment it closes, so without this the card
 * and its numbers vanish first and an empty sheet does the leaving. Out of reach on the way,
 * too: a Buy button that is already going must not take a second tap for a second purchase.
 */
export function SheetBody({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div inert={!open} className="flex min-h-0 flex-1 flex-col">
      <Held open={open}>{children}</Held>
    </div>
  );
}
