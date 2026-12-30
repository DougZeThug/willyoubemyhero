import { useId, useRef, useState } from "react";
import { LastCopyWarning } from "@/components/last-copy-warning";
import { LevelPips } from "@/components/level-pips";
import { QuotePanel } from "@/components/quote-panel";
import { SetChip } from "@/components/set-chip";
import { offlineReason } from "@/hooks/use-online";
import { secretSellValue } from "@/lib/dust";
import { secretTierStyle } from "@/lib/secret-rarity";
import { finishName, sameTerms, type CopyTerms, type Listed } from "@/lib/spare-titles";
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

/** What a sale would come to now that it would not when they read it. Of one that leaves a copy. */
function changeOf(read: CopyTerms<Listed>, now: CopyTerms<Listed>): string {
  const finish = finishName(now.copy.item);
  return [
    "Your copies just changed.",
    finish !== finishName(read.copy.item) && `This one is now ${finish}.`,
    now.keeps !== read.keeps && `You now keep ${now.keeps}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** The terms as they stand, against what somebody has read of them. */
function useReading(terms: CopyTerms<Listed> | null, unread: boolean, selling: boolean) {
  /** What this opened with, or what they said they had seen since. */
  const [read, setRead] = useState(terms);
  if (!read && terms) setRead(terms);
  // While it is being sold there is nothing left to decide about it, and a copy that has just gone
  // is on its way to its dust.
  const stop = selling ? null : whyNot(terms, unread);
  const open = stop ? null : terms;
  const news = !selling && !!open && !!read && !sameTerms(read, open);
  return {
    stop,
    open,
    last: open?.last ?? false,
    news,
    change: news && !open.last ? changeOf(read, open) : null,
    seen: () => setRead(terms),
  };
}

/** The level that copy has in the same read as everything else about it. */
const levelNow = (terms: CopyTerms<Listed> | null) =>
  terms?.copy.item.kind === "secret" ? terms.copy.item.tier : undefined;

/** What the button that sells it says: what it does, or what is still in its way. */
function sellLabel(at: { selling: boolean; news: boolean; last: boolean; worth: number }): string {
  if (at.selling) return "Selling…";
  if (at.news) return at.last ? "See the warning" : "See what changed";
  return `Sell for ${at.worth} dust`;
}

/**
 * The terms of one secret that is sold to the house.
 *
 * What goes and what stays is what the collection says NOW, and not what it said when the copy was
 * tapped: the other copy can go from another phone while this is being read, and a sale to the
 * house cannot be taken back. Whatever of it has changed since is said, and has to be read, before
 * there is a way to sell again.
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
  const { stop, open, last, news, change, seen } = useReading(terms, unread, selling);
  const warns = stop !== null || last || news;
  const keepsId = open?.keeps ? `${id}-keeps` : undefined;
  const tier = levelNow(terms) ?? copy.tier;
  const worth = secretSellValue(tier);
  const level = secretTierStyle(tier);
  return (
    <QuotePanel
      card={{
        name: copy.name,
        url: copy.artUrl,
        detail: (
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-meta text-muted-foreground">
            <LevelPips tier={tier} />
            <span style={{ color: level.accent }}>{level.label}</span>
            {last && <span>Last copy</span>}
            <SetChip collection={copy.collection} />
          </span>
        ),
      }}
      balance={balance}
      change={worth}
      held={
        open && {
          now: open.held,
          after: open.held - 1,
          keeps: open.keeps,
          keepsId,
        }
      }
      warning={
        warns && (
          <LastCopyWarning
            id={id}
            name={copy.name}
            then="If you sell it, it leaves your vault."
            stop={stop}
            change={change}
            news={news}
            onRead={() => {
              seen();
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
          aria-describedby={offline ? undefined : warns ? id : keepsId}
          {...offlineReason(offline)}
          onClick={onSell}
        >
          {sellLabel({ selling, news, last, worth })}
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
