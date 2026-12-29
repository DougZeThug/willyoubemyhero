import { useState } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { offlineReason } from "@/hooks/use-online";
import { cue } from "@/lib/card-sfx";
import { NOW_SAYS, type CopyAs, type CopyNow } from "@/lib/pack-now";
import { finishesOf } from "@/lib/spare-titles";

/** What the question says, and the one thing besides leaving it that can be done about it. */
type Terms = { warning?: string; says: string; next: "sell" | "wait" | "recheck" | null };

/** "You’ll keep your Rare.": what is left of the card, from the copies that stay. */
function keeps(finish: string, others: readonly CopyAs[]) {
  const [only, ...more] = others;
  if (!only || more.length > 0) return `You’ll keep ${finishesOf(others)}.`;
  return `You’ll keep your ${only.finish === finish ? "other " : ""}${finishesOf(others)}.`;
}

function termsOf(now: CopyNow | null, finish: string, others: readonly CopyAs[] | null): Terms {
  switch (now) {
    case "held":
    case "confirming": {
      const next = now === "held" ? "sell" : "wait";
      // Of a secret any copy can go, the last one too, and nobody can say it is not the last.
      if (!others) break;
      if (others.length > 0) return { says: `${keeps(finish, others)} This sale is final.`, next };
      return {
        warning: "This is your last copy.",
        says: "The card leaves your Vault, and this sale is final.",
        next,
      };
    }
    case "checking":
      return { says: "Checking which copies you would keep…", next: "wait" };
    case "unread":
    case null:
      break;
    default:
      return { says: `${NOW_SAYS[now]}.`, next: null };
  }
  return {
    says: "Couldn’t check which copies you would keep, so it can’t be sold right now.",
    next: "recheck",
  };
}

/**
 * The one question between a tap on "Sell for N" and a card leaving the vault.
 *
 * A sale cannot be undone — the copy is deleted and the dust is in the ledger —
 * and the thing being tapped is a line of text under a card somebody is
 * scrolling past with a beer in the other hand. So it asks, names the very print
 * and the price, and says which copies stay. While nobody can say that, there is
 * nothing to agree to and no way to sell.
 *
 * The Sell button is a plain Button rather than AlertDialogAction, because
 * Action closes the dialog on click: a refusal has to be read where it
 * happened, beside the button that caused it, and a pending sale must not be
 * dismissed into a state nobody can see.
 */
export function SellSpareDialog({
  open,
  onOpenChange,
  name,
  set,
  finish,
  value,
  now,
  others,
  offline,
  onConfirm,
  onRecheck,
  onClosed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  /** The set it is printed in, if it is filed in one. */
  set: string | null;
  finish: string;
  value: number;
  /** Where that copy is today. It can change while the question is up. */
  now: CopyNow | null;
  /** The copies of the card that stay, or null while nobody can say. */
  others: readonly CopyAs[] | null;
  offline: boolean;
  /** Resolves to null on success, or the line to show on a refusal. */
  onConfirm: () => Promise<string | null>;
  onRecheck?: () => void;
  /** Once it is off the screen: it has no trigger of its own to hand the focus back to. */
  onClosed: () => void;
}) {
  // What was agreed to, for as long as the sale is in the air: what it did is the answer to come,
  // and the vault may already be counting without it.
  const [agreed, setAgreed] = useState<Terms | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = agreed !== null;
  const { warning, says, next } = agreed ?? termsOf(now, finish, others);

  async function confirm() {
    if (pending) return;
    setAgreed({ warning, says, next });
    setError(null);
    const failure = await onConfirm();
    setAgreed(null);
    if (failure) return setError(failure);
    cue("stamp");
    onOpenChange(false);
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        // Not while the sale is in the air: closing then would hide whether it
        // went through.
        if (pending) return;
        if (!next) setError(null);
        onOpenChange(next);
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Sell {name}?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-1">
              <p className="font-semibold text-foreground">
                {[set, finish].filter(Boolean).join(" · ")}
              </p>
              <p aria-live="polite">
                {warning && <strong className="text-foreground">{warning} </strong>}
                {/* Not after a try that failed: its answer may be all that was lost. */}
                {!next && !error && "Nothing was sold. "}
                {says}
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && next && (
          <p role="alert" className="text-meta font-semibold text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{next ? "Keep it" : "Close"}</AlertDialogCancel>
          {next === "recheck" ? (
            <Button onClick={onRecheck} disabled={offline} {...offlineReason(offline)}>
              Try again
            </Button>
          ) : (
            next && (
              <Button
                onClick={() => void confirm()}
                disabled={pending || offline || next === "wait"}
                {...offlineReason(offline)}
              >
                {pending ? "Selling…" : `Sell for ${value} dust`}
              </Button>
            )
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
