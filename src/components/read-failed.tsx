/** A read that broke, said out loud beside a way to ask again. Never a number, and never a nought. */
export function ReadFailed({ says, onRetry }: { says: string; onRetry: () => void }) {
  return (
    // The button is gone the moment it is pressed, and would take the keyboard's place on the
    // page with it: so the page itself is given it first. See #main in __root.tsx.
    <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <p>{says}</p>
      <button
        type="button"
        className="nf-btn nf-btn-alt nf-btn-sm"
        onClick={(e) => {
          e.currentTarget.closest<HTMLElement>('[tabindex="-1"]')?.focus({ preventScroll: true });
          onRetry();
        }}
      >
        Try again
      </button>
    </div>
  );
}
