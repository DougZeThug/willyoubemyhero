import { useEffect, useId, useRef, useState } from "react";
import { LastCopyWarning } from "@/components/last-copy-warning";
import { LevelPips } from "@/components/level-pips";
import { QuotePanel } from "@/components/quote-panel";
import { SetChip } from "@/components/set-chip";
import { offlineReason } from "@/hooks/use-online";
import { secretSellValue } from "@/lib/dust";
import { secretTierStyle } from "@/lib/secret-rarity";
import type { CopyTerms, Listed } from "@/lib/spare-titles";
import type { SecretSpare } from "@/lib/trades";

/** Why the house won't have the copy as things are now, or null where it will. */
function whyNot(terms: CopyTerms<Listed> | null, unread: boolean): string | null {
  // The server lets somebody's only secret go without a word, so with nothing to read there is
  // nobody to say that it is the only one.
  if (unread) return "Could not check your copies just now, so nothing is sold.";
  if (!terms) return "This copy is no longer in your vault.";
  const { committed } = terms.copy;
  if (!committed) return null;
  const where = committed === "market" ? "up for sale" : "in a pending offer";
  return `This copy is ${where}, so the house can’t take it.`;
}

/** What the button that sells it says: what it does, or what is still in its way. */
function sellLabel(at: { selling: boolean; news: boolean; worth: number }): string {
  if (at.selling) return "Selling…";
  return at.news ? "See the warning" : `Sell for ${at.worth} dust`;
}

/**
 * The terms of one secret that is sold to the house.
 *
 * What goes and what stays is what the collection says NOW, and not what it said when the copy was
 * tapped: the other copy can go from another phone while this is being read, and a sale to the
 * house cannot be taken back.
 */
export function SellSecretTerms({
  copy,
  terms,
  unread,
  balance,
  selling,
  busy,
  offline,
  onSell,
  onRetry,
  onBack,
}: {
  /** The copy as it was tapped. */
  copy: SecretSpare;
  /** The same copy now, or null when it is not there to go. */
  terms: CopyTerms<Listed> | null;
  /** Whether the collection could not be read. */
  unread: boolean;
  balance: number | undefined;
  /** This sale is in the air. */
  selling: boolean;
  /** That, or anything else that has to be waited for. */
  busy: boolean;
  offline: boolean;
  onSell: () => void;
  onRetry: () => void;
  onBack: () => void;
}) {
  const id = useId();
  const go = useRef<HTMLButtonElement>(null);
  /** Whether they know that it is their last copy: picked as that, or told so since. */
  const [warned, setWarned] = useState(copy.lastCopy);
  const last = terms?.last ?? false;
  // A copy that is no longer the last one is read about as one that is not, so if it is the last
  // again later that is news again.
  useEffect(() => {
    if (!last) setWarned(false);
  }, [last]);
  // Not while it is being sold: a copy that has just gone is then on its way to its dust.
  const stop = selling ? null : whyNot(terms, unread);
  const open = stop ? null : terms;
  const news = last && !warned;
  const warns = stop !== null || last;
  const worth = secretSellValue(copy.tier);
  const level = secretTierStyle(copy.tier);
  return (
    <QuotePanel
      card={{
        name: copy.name,
        url: copy.artUrl,
        detail: (
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-meta text-muted-foreground">
            <LevelPips tier={copy.tier} />
            <span style={{ color: level.accent }}>{level.label}</span>
            {open?.last && <span>Last copy</span>}
            <SetChip collection={copy.collection} />
          </span>
        ),
      }}
      balance={balance}
      change={worth}
      held={open && { now: open.held, after: open.held - 1 }}
      warning={
        warns && (
          <LastCopyWarning
            id={id}
            name={copy.name}
            then="If you sell it, it leaves your vault."
            stop={stop}
            news={news}
            onRead={() => {
              setWarned(true);
              // The button that was pressed goes with what it answered. On to the one it was in
              // the way of.
              setTimeout(() => go.current?.focus());
            }}
          />
        )
      }
      note={!stop && "A sale cannot be taken back."}
    >
      {!stop && (
        <button
          ref={go}
          type="button"
          className="nf-btn w-full"
          disabled={news || busy || offline}
          // Not over the word on why it is off: of the two, only one is read.
          aria-describedby={warns && !offline ? id : undefined}
          {...offlineReason(offline)}
          onClick={onSell}
        >
          {sellLabel({ selling, news, worth })}
        </button>
      )}
      {stop && unread && (
        <button type="button" className="nf-btn w-full" disabled={busy} onClick={onRetry}>
          {busy ? "…" : "Try again"}
        </button>
      )}
      <button
        type="button"
        className="nf-btn nf-btn-ghost w-full"
        disabled={selling}
        onClick={onBack}
      >
        Pick another
      </button>
    </QuotePanel>
  );
}
