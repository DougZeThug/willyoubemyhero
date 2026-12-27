import type { SecretTurn } from "@/components/secret-reveal-turn";
import { cn } from "@/lib/utils";

/**
 * The one button under a card that turns itself over.
 *
 * Until the card has turned it goes straight to it, and only then does it put the card away.
 * It used to put it away at any time, and a tap on the way in closed the room on a card that
 * nobody had shown them: theirs, and unseen.
 *
 * In between it is there and does nothing. The second half of a double tap lands in that gap, or
 * on the skip of a film that has come up over it, which is deaf for as long (secret-reveal-turn).
 */
export function RevealDone({
  turn: { hurry, landed, seen, film },
  duplicate,
  onHurry = hurry,
  onDone,
  testId,
}: {
  turn: Pick<SecretTurn, "hurry" | "landed" | "seen" | "film">;
  duplicate: boolean;
  /** Where more than the climb is in the way. */
  onHurry?: (() => void) | null;
  onDone: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      onClick={hurry ? (onHurry ?? undefined) : seen ? onDone : undefined}
      aria-disabled={!hurry && !seen}
      className={cn(
        "nf-btn nf-btn-lg w-full",
        !hurry && !seen && "opacity-55",
        // Out once a film is on its way: it has the whole screen, and a skip of its own.
        !hurry && film.expected && "invisible",
      )}
      data-testid={testId}
    >
      {hurry ? "Show my card" : landed && duplicate ? "Another one for the pile" : "Nice"}
    </button>
  );
}
