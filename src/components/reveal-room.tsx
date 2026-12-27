import type { ReactNode, Ref } from "react";
import { PackLight } from "@/components/pack-light";

/**
 * The room one card is shown in when it did not come out of today's pack: a bought pull, a
 * streak rung, a finished set.
 *
 * The same room as the pack's, laid over whatever screen it was earned on, so every card in
 * the app is met in the same place. It is solid, so nothing behind it competes.
 *
 * Mounted as a sibling of the screen's own content, never inside something with a filter or a
 * transform on it: either would flatten the card's turn.
 */
export function RevealRoom({
  ref,
  label,
  testId,
  modal = false,
  ambience,
  head,
  tint = null,
  foot,
  children,
}: {
  ref?: Ref<HTMLDivElement>;
  label: string;
  testId: string;
  /** Whether it holds the focus, which is the caller's to arrange. */
  modal?: boolean;
  /** What washes the walls. */
  ambience?: ReactNode;
  head: ReactNode;
  /** The colour of a card that is face up, and of nothing before that. */
  tint?: string | null;
  foot: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="nf-pack"
      data-over
      data-testid={testId}
      role="dialog"
      aria-modal={modal || undefined}
      aria-label={label}
    >
      {ambience}
      <div className="nf-pack-main">
        <div className="nf-pack-scene">
          <div className="nf-pack-head" data-long>
            {head}
          </div>
          <PackLight tint={tint} />
          {/* The box is here before the card is, so nothing moves when it comes. */}
          <div className="nf-pack-here grid aspect-[5/7] w-(--pk-card) items-center">
            {children}
          </div>
          <div className="nf-pack-foot pt-2">{foot}</div>
        </div>
      </div>
    </div>
  );
}
