import { SlowSignal } from "@/components/pack-dealing-slot";

/**
 * A pack that was finished before, while its prints are fetched again.
 *
 * It used to be the back of a card under "Dealing…", which is what a new pack looks like, and
 * somebody who only wanted their recap could think that they had just used up another one. So
 * it is the receipt with nothing on it yet, and the shape of the prints over it, each where the
 * real one will be. Nothing in it moves.
 */
export function PackRecapWaiting({
  prints,
  failed,
  onRetry,
}: {
  /** How many are on it, which the phone does remember. */
  prints: number;
  failed: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="flex w-full flex-col items-center py-2">
      {/* As tall as the headline over a recap, with the mascot beside it. */}
      <div role="status" className="flex min-h-[74px] flex-col justify-center text-center">
        <h1 className="nf-title nf-recap-title">{failed ? "No signal" : "Loading your recap…"}</h1>
        {failed && (
          <p className="mt-1.5 text-sm text-muted-foreground">
            Your cards are in your Vault. Only the recap is missing.
          </p>
        )}
      </div>
      {failed && (
        <button
          type="button"
          onClick={onRetry}
          data-testid="pack-retry"
          className="nf-btn nf-btn-lg mt-5 w-full max-w-[390px]"
        >
          Try again
        </button>
      )}
      <div aria-hidden className="nf-roll pointer-events-none" data-count={prints}>
        {Array.from({ length: prints }, (_, i) => (
          <span key={i} className="nf-roll-card rounded-[5%/3.6%] border border-paper/25" />
        ))}
      </div>
      <div
        aria-hidden
        className="nf-receipt"
        data-waiting
        data-testid={failed ? undefined : "recap-waiting"}
      >
        <div className="nf-receipt-head">
          <span>Pack record</span>
          <span>{prints} cards</span>
        </div>
        <ul>
          {Array.from({ length: prints }, (_, i) => (
            <li key={i}>
              <span className="nf-receipt-what">
                <span className="nf-receipt-blank w-2/5" />
                <span className="nf-receipt-blank mt-2 w-3/5" />
              </span>
            </li>
          ))}
        </ul>
      </div>
      {!failed && <SlowSignal says="Slow signal. Your cards are in your Vault already." />}
    </div>
  );
}
