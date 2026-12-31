import { ArrowLeftRight } from "lucide-react";
import { MascotPose } from "@/components/brand/brand-art";
import { formatFullDay } from "@/lib/format";
import { leagueDay } from "@/lib/league-day";
import { CardThumb } from "@/components/quote-panel";
import type { FaceOf } from "@/hooks/use-held";
import type { ImageUrlSet } from "@/lib/media";
import {
  tradeSummaryLines,
  UNKNOWN_CARDS,
  type TradeFeedEntry,
  type TradeSummaryItem,
} from "@/lib/trades";

/**
 * The league-wide record of what has actually changed hands.
 *
 * Its own tab now (§10). It used to be the last section of one long scrolling
 * page, clamped to `max-h-72` so it did not push everything else off the bottom —
 * a scroll region inside a scrolling page, which on a phone means two gestures
 * that look identical and do different things. A tab has the whole screen, so the
 * clamp is gone.
 *
 * Names both sides, counts the player cards and names the secrets — the summary
 * has carried a secret's name since the trade-feed-secret-names migration, with
 * the old count wording as the fallback for trades settled before it.
 */
export function TradeFeedPanel({
  entries,
  nameOf,
  loading = false,
  failed = false,
  faceOf,
  backUrl,
}: {
  entries: TradeFeedEntry[];
  nameOf: (participantId: string) => string;
  loading?: boolean;
  /** The read failed. Distinct from empty, which is a fact about the league. */
  failed?: boolean;
  /** The front of a card the person looking has. Every other one shows its back. */
  faceOf: FaceOf;
  backUrl: ImageUrlSet | null;
}) {
  const pictures = { faceOf, backUrl };
  if (loading && entries.length === 0) {
    return <p className="text-muted-foreground">Reading the ledger…</p>;
  }
  if (failed && entries.length === 0) {
    // A failed read is not an empty ledger, and saying "nothing has changed
    // hands yet" when the request fell over is a claim about the league that
    // happens to be untrue. The old screen hid the section entirely on an
    // error, which was quieter but not more honest.
    //
    // No retry button: the query already refetches on window focus, and party
    // phones lock and unlock constantly.
    return (
      <p role="status" className="text-warn">
        Couldn&apos;t read the ledger. It will fill in when the connection does.
      </p>
    );
  }
  if (entries.length === 0) {
    // An empty section used to vanish entirely (§10 problem 7). A tab cannot
    // vanish, so it has to say what it is waiting for.
    return (
      <div className="nf-blank">
        <MascotPose pose="read" />
        <h2 className="nf-heading">Quiet so far</h2>
        <p className="mt-2 text-muted-foreground">Nothing has changed hands yet.</p>
      </div>
    );
  }
  return (
    <div>
      {byDay(entries).map(([day, swaps]) => (
        <section key={day} className="mt-7 first:mt-0">
          <h2 className="nf-mark text-muted-foreground">
            <time dateTime={day}>{formatFullDay(day)}</time>
          </h2>
          <ul>
            {swaps.map((t) => (
              <li key={t.id} className="nf-swap">
                <Swap entry={t} nameOf={nameOf} pictures={pictures} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

type NameOf = (participantId: string) => string;
type Pictures = { faceOf: FaceOf; backUrl: ImageUrlSet | null };

/** The day it was here, and not in London: an evening's trade is already tomorrow there. */
const dayOf = (entry: TradeFeedEntry) => leagueDay(new Date(entry.executedAt));

function byDay(entries: readonly TradeFeedEntry[]) {
  const days = new Map<string, TradeFeedEntry[]>();
  for (const entry of entries) days.set(dayOf(entry), [...(days.get(dayOf(entry)) ?? []), entry]);
  return [...days];
}

/**
 * The two people first and on their own, and then what each let go of. In one sentence a card that
 * is named after a player read as one more person in it.
 */
function Swap({
  entry,
  nameOf,
  pictures,
}: {
  entry: TradeFeedEntry;
  nameOf: NameOf;
  pictures?: Pictures;
}) {
  return (
    <>
      <p className="nf-swap-who">
        <b>{nameOf(entry.proposerId)}</b>
        <ArrowLeftRight role="img" aria-label="traded with" className="h-5 w-5 text-mint" />
        <b>{nameOf(entry.recipientId)}</b>
      </p>
      <Gave who={nameOf(entry.proposerId)} items={entry.proposerGave} pictures={pictures} />
      <Gave who={nameOf(entry.recipientId)} items={entry.recipientGave} pictures={pictures} />
    </>
  );
}

/**
 * The newest line of that record, under an inbox with nothing in it: that cards do change hands
 * here is the best reason to make an offer. The very entry the Feed shows, in the same words and
 * without a picture, so it can tell nobody anything the Feed would not.
 */
export function LatestSwap({ entry, nameOf }: { entry: TradeFeedEntry; nameOf: NameOf }) {
  return (
    <section aria-label="Latest swap" className="mt-7">
      <p className="nf-mark flex flex-wrap justify-between gap-x-4 text-muted-foreground">
        <span>Latest swap</span>
        <time dateTime={entry.executedAt}>{formatFullDay(dayOf(entry))}</time>
      </p>
      <div className="nf-swap">
        <Swap entry={entry} nameOf={nameOf} />
      </div>
    </section>
  );
}

/**
 * What one of the two handed over, a line to a card.
 *
 * `tradeSummaryParts` already decides the wording, piece by piece. It used to take the joined label
 * and split it back apart on " + ", which cut a secret named "Salt + Pepper" in half.
 *
 * A player card is counted and not shown, whoever is looking: the review promises both sides that
 * the Feed says "1 card", and a face would say which.
 */
function Gave({
  who,
  items,
  pictures,
}: {
  who: string;
  items: readonly TradeSummaryItem[];
  pictures?: Pictures;
}) {
  const parts = tradeSummaryLines(items);
  return (
    <div className="nf-swap-side">
      <p className="nf-mark">Gave</p>
      {parts.length === 0 && <p>{UNKNOWN_CARDS}</p>}
      <ul aria-label={`${who} gave`}>
        {parts.map(({ says, card }, i) => (
          <li key={i} className={pictures && "nf-swap-card"}>
            {pictures && (
              <CardThumb
                url={(card && pictures.faceOf(card)) ?? pictures.backUrl}
                name="?"
                className="w-8"
              />
            )}
            <b className="font-semibold text-primary">{says}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
