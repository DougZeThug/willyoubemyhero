// What a guest is told before they put a name to their cards: which of the things they made here
// are not coming along. The copy they are offered afterwards is left-behind.tsx.
import { useSecretActor } from "@/hooks/use-daily-secret";
import { useNotesOf } from "@/lib/edition-notes";
import { listed, plural } from "@/lib/format";
import { claimsSaved, useStillTheirs } from "@/lib/left-behind";
import { useHasDisplay } from "@/lib/showcase";
import { cn } from "@/lib/utils";

/** Said with the welcome, which is the last thing anybody reads before the vault. */
export const leftBehindSays = () =>
  claimsSaved()
    ? "What you set up as a guest here can be copied from You."
    : "What you set up as a guest here can be copied from You. Do it before you reload the app: this phone's browser is full, or blocks storage, and forgets whose it was.";

/**
 * Before a name is put to the cards: what is not coming with them.
 *
 * Only for a guest who has any of it. Everybody else is about to lose nothing, and a warning about
 * a note they never wrote is one more thing to read before the button.
 */
export function StaysOnPhone({ className }: { className?: string }) {
  const actor = useSecretActor();
  const notes = Object.keys(useNotesOf(actor)).length;
  const { display, line } = useHasDisplay(actor);
  const theirs = useStillTheirs(actor);
  if (!actor?.startsWith("g:") || (!display && notes === 0)) return null;
  const parts = [
    ...(display ? ["your Showcase"] : []),
    ...(display && line ? ["its title"] : []),
    ...(notes > 0 ? [plural(notes, "edition note")] : []),
  ];
  const what = listed(parts);
  return (
    <div
      className={cn("surface-panel rounded-xl border border-line px-4 py-3 text-meta", className)}
    >
      <p className="font-bold">
        {what.charAt(0).toUpperCase() + what.slice(1)}{" "}
        {parts.length === 1 && notes < 2 ? "stays" : "stay"} in this browser.
      </p>
      <p className="mt-1 text-muted-foreground">
        {theirs
          ? "Your cards move to your name. These don't. Make a new name or use your player code here, and You then offers to copy them. Sign in to an account you already have, and they stay with the guest, maybe for good."
          : "Your cards move to your name. These don't. They stay with the guest, maybe for good."}
      </p>
    </div>
  );
}
