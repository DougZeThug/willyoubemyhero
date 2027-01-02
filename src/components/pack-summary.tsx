import { RecapCommunity } from "./community-entry";
import { useState, type ComponentProps } from "react";
import { Link } from "@tanstack/react-router";
import { motion } from "motion/react";
import { ArrowRight, Flame, Share2 } from "lucide-react";
import { LivePose } from "@/components/brand/live-mascot";
import { PullInvitation } from "@/components/pull-invitation";
import { PackReceipt } from "@/components/pack-receipt";
import { PackRoll } from "@/components/pack-roll";
import type { SharePackCard } from "@/components/share-pack-graphic";
import { SharePackSheet } from "@/components/share-pack-sheet";
import { StreakClaim } from "@/components/streak-claim";
import { useIsOnline } from "@/hooks/use-online";
import type { CardUrls, ImageUrlSet } from "@/lib/media";
import { EASE_OUT } from "@/lib/motion";
import { useSetName } from "@/hooks/use-secret-collections";
import { nextPackLabel, packResetAt, type PackIssue } from "@/lib/pack";
import { packHeadline, slotNews } from "@/lib/pull-news";
import type { StandSlot } from "@/lib/stand-view";
import { nextMilestoneLine, streakClaimNeeds, streakState, type Streak } from "@/lib/streaks";
import type { StreakMilestoneStatus } from "@/lib/streaks";
import { throughDoor } from "@/lib/way-out";

/**
 * When the next pack comes. The label is the Vault's own, so the two screens never quote
 * different times. One `now`, so the fallback midnight and the countdown cannot straddle it.
 */
function nextPackSentence(resetsAt: string | null | undefined): string {
  const now = Date.now();
  return `That's today's pack. ${nextPackLabel(packResetAt(resetsAt, now), now)}`;
}

function safeRecap(
  day: string | null | undefined,
  slots: StandSlot[],
  revealed: number[],
  ...blocked: boolean[]
) {
  return !blocked.some(Boolean) && slots.every((_, i) => revealed.includes(i)) ? day : null;
}

const COUNTS = ["", "", "two", "three", "four", "five"];
const cardsInWords = (n: number) => (n === 1 ? "card" : `${COUNTS[n] ?? n} cards`);

/**
 * Where the pack ends up: the three together, and a receipt for them.
 *
 * Every pull laid out at once is only allowed here, after each has been turned on its own.
 * The fan is for looking and the receipt is for reading: what each card was at the moment
 * it was pulled, which a sale or a trade later the same day does not undo.
 */
export function PackSummary({
  slots,
  cards,
  revealed,
  pullCounts,
  universalBack,
  progress,
  firstPack,
  justFinished = false,
  wishDay,
  communityDay,
  guest,
  onLook,
  playable,
  onPlay,
  issue,
  streak,
  waiting,
  canClaim,
  claiming,
  claimError,
  onClaim,
  onSell,
  onTrade,
  sold,
  onRecheck,
  resetsAt,
}: {
  /**
   * The pack as the stand showed it, slot by slot. Every number on a slot —
   * the count, the price, the outcome — was the route's decision before the
   * first card turned, so the summary prints exactly what the stand printed.
   */
  slots: StandSlot[];
  cards: Record<string, CardUrls> | undefined;
  revealed: number[];
  pullCounts: Record<string, number> | undefined;
  universalBack: ImageUrlSet | null;
  /** Roster cards held out of how many there are, or null while either is unknown. */
  progress: { collected: number; total: number } | null;
  /** These are every print they have, so the vault is three cards and can be called that. */
  firstPack: boolean;
  /** The last card was turned a moment ago. Coming back to a finished pack is not news. */
  justFinished?: boolean;
  wishDay?: string | null;
  communityDay?: string | null;
  /** Nobody has put a name to this collection yet. */
  guest: boolean;
  /** Hold one of the prints up, by its sleeve's name. */
  onLook: (id: string) => void;
  /** By slot, whether its introduction can be played here, and how. */
  playable?: readonly boolean[];
  onPlay?: (index: number, button: HTMLButtonElement) => void;
  /** Whose pack this is by the calendar, and by name where the day had one for it. */
  issue: PackIssue;
  /** Null until the streak query answers, which is a missing block and not a zero. */
  streak: Streak | null;
  /** The rewards waiting, the next one first. */
  waiting: readonly StreakMilestoneStatus[];
  /** Whether this actor may cash it at all. False until they have an account. */
  canClaim: boolean;
  claiming: boolean;
  /** Inline, never a toast — see the note on the failed secret slot below. */
  claimError: string | null;
  onClaim: () => void;
  /**
   * Sell slot `i` for dust. Resolves to null on success or the line to show on a
   * refusal. Absent for a guest or with dust switched off, and then no price is
   * quoted either: a receipt does not name a sum nobody can collect.
   */
  onSell?: ComponentProps<typeof PackReceipt>["onSell"];
  /** Take the copy in one slot to the Trading Post. Absent for a guest. */
  onTrade?: ComponentProps<typeof PackReceipt>["onTrade"];
  /** Dust each slot has already been sold for this visit, by slot index. */
  sold?: Record<number, number>;
  /** Ask again what they still hold, after a read that failed. */
  onRecheck?: () => void;
  /**
   * When the next pack lands, from `PackStatus.resetsAt`. Null or absent falls
   * back to this device's midnight, the same answer the Vault's Today card gives.
   */
  resetsAt?: string | null;
}) {
  // The claim mints a card on the server, so it cannot be taken in a dead spot.
  // Read here rather than passed in: the button is the only thing on this screen
  // that reaches out, and the route above it has nothing else to do with the
  // answer.
  const offline = !useIsOnline();

  const [sharing, setSharing] = useState(false);
  const setName = useSetName();
  const headline = packHeadline(slots, revealed);
  // Something they did not have, on the way in. Three spares get his picture and no dance.
  const gained = slots.some((slot, i) => {
    const kind = revealed.includes(i) && slotNews(slot)?.kind;
    return kind === "new" || kind === "upgrade";
  });

  // In dealt order, exactly as the row below, and only what has been turned. The picture, its
  // switches and its description all go by this one list. A secret names nothing beyond the
  // name the person has already seen.
  const turnedSlots = slots.filter((_, i) => revealed.includes(i));
  const shareCards: SharePackCard[] = turnedSlots.map(({ slot, rarity, ep }) =>
    slot.kind === "secret"
      ? {
          id: slot.id,
          name: slot.card.name,
          rarityLabel: "Secret",
          rarityColor: rarity.accent,
          artUrl: slot.card.artUrl,
          secret: true,
          set: setName(slot.card.collection),
        }
      : {
          id: slot.id,
          name: ep?.participant?.name ?? "—",
          rarityLabel: rarity.label,
          rarityColor: rarity.accent,
          artUrl: cards?.[slot.id]?.front ?? null,
          set: "Roster",
        },
  );

  return (
    <div className="flex w-full flex-col items-center py-2">
      <motion.div
        className="flex items-center gap-2"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: EASE_OUT }}
      >
        <LivePose pose="cheer" acts={justFinished && gained} className="w-[74px]" />
        <div>
          {/* A day with a name for its pack is what this was. What was in it comes second. */}
          <h1
            className="nf-title nf-recap-title"
            data-testid={issue.title ? undefined : "pack-tally"}
          >
            {issue.title ?? headline.lead}
          </h1>
          {issue.title && (
            <p className="mt-1.5 font-bold leading-snug" data-testid="pack-tally">
              {headline.lead}
            </p>
          )}
          {headline.rest && (
            <p className="mt-1 text-sm font-medium text-muted-foreground">And {headline.rest}</p>
          )}
        </div>
      </motion.div>

      <PackRoll
        slots={slots}
        cards={cards}
        revealed={revealed}
        universalBack={universalBack}
        onLook={onLook}
        playable={playable}
        onPlay={onPlay}
      />
      <PackReceipt
        wishDay={safeRecap(wishDay, slots, revealed, guest, sharing, claiming, offline)}
        slots={slots}
        issue={issue}
        revealed={revealed}
        pullCounts={pullCounts}
        progress={progress}
        onLook={onLook}
        onSell={onSell}
        onTrade={onTrade}
        sold={sold}
        onRecheck={onRecheck}
        offline={offline}
      />

      {/* A reward just earned outranks anything below it. Absent entirely at streak zero: a
          first pack should be a first pack, not a progress bar. */}
      {streak && streak.current > 0 && (
        <StreakSlip
          streak={streak}
          waiting={waiting}
          canClaim={canClaim}
          claiming={claiming}
          claimError={claimError}
          onClaim={onClaim}
          guest={guest}
          offline={offline}
        />
      )}

      <div className="mt-2 grid w-full max-w-[390px] gap-2.5">
        <Link to="/players" activeOptions={{ exact: true }} className="nf-btn nf-btn-lg w-full">
          {firstPack ? `See my ${cardsInWords(slots.length)}` : "See my Vault"}
          <ArrowRight aria-hidden className="h-5 w-5" />
        </Link>
        {guest && (
          <Link
            to="/claim"
            state={throughDoor}
            search={{ next: "/players" }}
            className="nf-btn nf-btn-alt w-full"
          >
            Save my collection
          </Link>
        )}
        <button
          type="button"
          onClick={() => setSharing(true)}
          disabled={shareCards.length === 0}
          className="nf-btn nf-btn-ghost w-full disabled:opacity-55"
        >
          <Share2 aria-hidden className="h-4 w-4" />
          Share pack
        </button>
        <p className="text-center text-meta text-muted-foreground">{nextPackSentence(resetsAt)}</p>
      </div>

      {!guest && justFinished && <PullInvitation />}

      {!guest &&
        communityDay &&
        !offline &&
        !sharing &&
        !claiming &&
        slots.length > 0 &&
        turnedSlots.length === slots.length && <RecapCommunity day={communityDay} />}
      <SharePackSheet
        open={sharing}
        onClose={() => setSharing(false)}
        cards={shareCards}
        issue={issue}
        progress={progress}
      />
    </div>
  );
}

/** What a run is worth so far, and the rung waiting to be cashed. */
function StreakSlip({
  streak,
  waiting,
  canClaim,
  claiming,
  claimError,
  onClaim,
  guest,
  offline,
}: Pick<
  React.ComponentProps<typeof PackSummary>,
  "waiting" | "canClaim" | "claiming" | "claimError" | "onClaim" | "guest"
> & { streak: Streak; offline: boolean }) {
  const claimable = waiting[0];
  // The rung above wherever they are standing. Null once all five are behind
  // them, which is the one case with nothing left to promise.
  const nextRung = nextMilestoneLine(
    streak,
    streakClaimNeeds({ kind: guest ? "guest" : "member", canClaim }),
  );
  return (
    <div className="nf-slip w-full max-w-[568px] justify-center py-3 text-center">
      <span className="flex items-center gap-1.5 text-gold">
        <Flame aria-hidden className="h-4 w-4" />
        <span className="nf-heading text-base text-gold">Day {streak.current}</span>
      </span>

      {claimable || claimError ? (
        <StreakClaim
          waiting={waiting}
          canClaim={canClaim}
          claiming={claiming}
          error={claimError}
          offline={offline}
          onClaim={onClaim}
          testId="streak-claim"
          next="/players/pack"
          waitingNote=" An account keeps it on every phone you play from."
        />
      ) : (
        // This is today's pack, opened. A streak that has not heard about it yet would ask for it
        // to be opened, right under the receipt.
        streak.openedToday && (
          <>
            <span className="text-meta leading-snug text-muted-foreground">
              {streakState(streak)}
            </span>
            {/* The only place the ladder is visible BEFORE you are standing on
                it. Without it "come back tomorrow" is a request with nothing
                behind it. */}
            {nextRung && (
              <span className="w-full text-balance text-meta font-semibold leading-snug">
                {nextRung}
              </span>
            )}
          </>
        )
      )}
    </div>
  );
}
