import type { ComponentProps } from "react";
import { offlineReason } from "@/hooks/use-online";
import { cn } from "@/lib/utils";

const TONE = {
  /** The one answer the screen is asking for. */
  primary: "nf-btn w-full",
  /** Turning an offer down. */
  decline: "nf-btn nf-btn-ghost w-full hover:text-destructive",
  /** Taking back something you put out. */
  retract: "nf-btn nf-btn-alt w-full",
  /** Backing out of a question without answering it. */
  dismiss: "nf-btn nf-btn-ghost w-full",
} as const;

/**
 * The answers on the trade screens. An action that needs the network goes
 * quiet and says why when offline, rather than throwing a toast on tap, so
 * `offline` is part of the button instead of something each caller remembers.
 */
export function OfferButton({
  tone,
  offline = false,
  disabled,
  className,
  ...button
}: {
  tone: keyof typeof TONE;
  offline?: boolean;
} & ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...button}
      disabled={disabled || offline}
      {...offlineReason(offline)}
      className={cn(TONE[tone], className)}
    />
  );
}
