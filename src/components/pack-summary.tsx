import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { motion } from "motion/react";
import { ArrowRight, Check, Flame, Share2 } from "lucide-react";
import { MascotPose } from "@/components/brand/brand-art";
import { PackReceipt } from "@/components/pack-receipt";
import { PackRoll } from "@/components/pack-roll";
import { SharePack, type SharePackCard } from "@/components/share-pack-graphic";
import { StreakClaim } from "@/components/streak-claim";
import { useIsOnline } from "@/hooks/use-online";
import type { StatsBundle } from "@/lib/card-stats";
import type { CardUrls, ImageUrlSet } from "@/lib/media";
import { EASE_OUT } from "@/lib/motion";
import { nextPackLabel, packResetAt } from "@/lib/pack";
import { tally } from "@/lib/pull-news";
import { secretTierFloorLabel, secretTierStyle } from "@/lib/secret-rarity";
import { exportCardPng, waitForPaint } from "@/lib/share-card";
import type { StandSlot } from "@/lib/stand-view";
import { nextMilestoneLine, type Streak } from "@/lib/streaks";
import type { StreakMilestoneStatus } from "@/lib/streaks.functions";

/**
 * When the next pack comes. The label is the Vault's own, so the two screens never quote
 * different times. One `now`, so the fallback midnight and the countdown cannot straddle it.
 */
function nextPackSentence(resetsAt: string | null | undefined): string {
  const now = Date.now();
  return `That's today's pack. ${nextPackLabel(packResetAt(resetsAt, now), now)}`;
}

/**
 * Where the pack ends up: the three together, and a receipt for them.
 *
 * Every pull laid out at once is only allowed here, after each has been turned on its own.
 * The fan is for looking and the receipt is for reading: what each card was at the moment
 * it was pulled, which a sale or a trade later the same day does not undo.
 */
export function PackSummary({
  slots,
  bundle,
  cards,
  revealed,
  pullCounts,
  universalBack,
  collected,
  total,
  eventYear,
  streak,
  claimable,
  canClaim,
  claiming,
  claimError,
  onClaim,
  onSell,
  sold,
  resetsAt,
}: {
  /**
   * The pack as the stand showed it, slot by slot. Every number on a slot —
   * the count, the price, the outcome — was the route's decision before the
   * first card turned, so the summary prints exactly what the stand printed.
   */
  slots: StandSlot[];
  bundle: StatsBundle | null | undefined;
  cards: Record<string, CardUrls> | undefined;
  revealed: number[];
  pullCounts: Record<string, number> | undefined;
  universalBack: ImageUrlSet | null;
  collected: number;
  total: number;
  eventYear: number | null;
  /** Null until the streak query answers, which is a missing block and not a zero. */
  streak: Streak | null;
  /** The highest rung earned and not yet cashed, or null when there is nothing to take. */
  claimable: StreakMilestoneStatus | null;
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
  onSell?: (index: number) => Promise<string | null>;
  /** Dust each slot has already been sold for this visit, by slot index. */
  sold?: Record<number, number>;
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

  // Rendered off-screen and rasterised on demand. Kept mounted rather than
  // conditionally rendered: html-to-image measures the node, and a node that
  // arrives in the same tick as the click has no layout yet.
  const shareRef = useRef<HTMLDivElement>(null);
  const [sharing, setSharing] = useState(false);
  const [shared, setShared] = useState(false);
  const [shareFailed, setShareFailed] = useState(false);

  // In dealt order, exactly as the row below, and only what has been turned: this is drawn
  // off screen, where a name is still a name to whoever reads the page. A secret is marked so
  // the graphic can frame it, and names nothing about which secret it is beyond the name
  // the person has already seen.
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
        }
      : {
          id: slot.id,
          name: ep?.participant?.name ?? "—",
          rarityLabel: rarity.label,
          rarityColor: rarity.accent,
          artUrl: cards?.[slot.id]?.front ?? null,
        },
  );

  async function share() {
    const node = shareRef.current;
    if (!node || sharing) return;
    setSharing(true);
    setShareFailed(false);
    try {
      await waitForPaint(node);
      await exportCardPng(node, "draft-combine-pack.png");
      setShared(true);
      setTimeout(() => setShared(false), 2200);
    } catch {
      // Still not a toast somebody has to dismiss on a screen they are enjoying
      // — but the button simply coming back said nothing at all, least of all to
      // a screen reader. A line beside it, announced politely, is the middle.
      setShareFailed(true);
      setTimeout(() => setShareFailed(false), 6000);
    } finally {
      setSharing(false);
    }
  }

  return (
    <div className="flex w-full flex-col items-center py-2">
      <motion.div
        className="flex items-center gap-2"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: EASE_OUT }}
      >
        <MascotPose pose="cheer" className="w-[74px]" />
        <div>
          <h1 className="nf-title">Today&apos;s pulls</h1>
          <p className="mt-1 text-sm font-medium text-muted-foreground" data-testid="pack-tally">
            {tally(slots, revealed)}
          </p>
        </div>
      </motion.div>

      <PackRoll
        slots={slots}
        bundle={bundle}
        cards={cards}
        revealed={revealed}
        universalBack={universalBack}
      />
      <PackReceipt
        slots={slots}
        revealed={revealed}
        pullCounts={pullCounts}
        collected={collected}
        total={total}
        onSell={onSell}
        sold={sold}
        offline={offline}
      />

      {/* A reward just earned outranks anything below it. Absent entirely at streak zero: a
          first pack should be a first pack, not a progress bar. */}
      {streak && streak.current > 0 && (
        <StreakSlip
          streak={streak}
          claimable={claimable}
          canClaim={canClaim}
          claiming={claiming}
          claimError={claimError}
          onClaim={onClaim}
          offline={offline}
        />
      )}

      <div className="mt-2 grid w-full max-w-[390px] gap-1">
        <Link to="/players" activeOptions={{ exact: true }} className="nf-btn nf-btn-lg w-full">
          See my Vault <ArrowRight aria-hidden className="h-5 w-5" />
        </Link>
        <button
          type="button"
          onClick={() => void share()}
          disabled={sharing || shareCards.length === 0}
          className="nf-btn nf-btn-ghost w-full disabled:opacity-55"
        >
          {shared ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
          {sharing ? "Rendering…" : shared ? "Shared" : "Share pack"}
        </button>
        <p className="text-center text-meta text-muted-foreground">{nextPackSentence(resetsAt)}</p>
      </div>

      {/* Polite, so it does not interrupt the reveal it sits under. */}
      <p role="status" aria-live="polite" className="mt-2 text-center text-meta text-warn">
        {shareFailed ? "Couldn't build that image — try again in a moment." : ""}
      </p>

      {/* Off-screen, and kept in the tree so it has layout when the button is
          pressed. `left` rather than `display: none` — html-to-image cannot
          rasterise a node the browser has not laid out. */}
      <div aria-hidden className="pointer-events-none fixed -left-[9999px] top-0">
        <SharePack ref={shareRef} data={{ eventYear, cards: shareCards, collected, total }} />
      </div>
    </div>
  );
}

/** What a run is worth so far, and the rung waiting to be cashed. */
function StreakSlip({
  streak,
  claimable,
  canClaim,
  claiming,
  claimError,
  onClaim,
  offline,
}: Pick<
  React.ComponentProps<typeof PackSummary>,
  "claimable" | "canClaim" | "claiming" | "claimError" | "onClaim"
> & { streak: Streak; offline: boolean }) {
  // The rung above wherever they are standing. Null once all five are behind
  // them, which is the one case with nothing left to promise.
  const nextRung = nextMilestoneLine(streak);
  return (
    <div className="nf-slip w-full max-w-[568px] justify-center py-3 text-center">
      <span className="flex items-center gap-1.5 text-gold">
        <Flame aria-hidden className="h-4 w-4" />
        <span className="nf-heading text-base text-gold">Day {streak.current}</span>
      </span>

      {/* What the rung about to be cashed pays. The whole point of the ladder
          is that a longer run buys a better level — a promise nobody can see
          is not a reason to keep a streak alive, and it is the answer to
          breaking one on purpose to re-farm day 3. */}
      {claimable?.tierFloor && (
        <span
          className="text-badge font-semibold"
          style={{ color: secretTierStyle(claimable.tierFloor).accent }}
        >
          {secretTierFloorLabel(claimable.tierFloor)}
        </span>
      )}

      {claimable ? (
        <StreakClaim
          claimable={claimable}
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
        <>
          <span className="text-meta leading-snug text-muted-foreground">
            {streak.openedToday
              ? "Streak alive. Come back tomorrow."
              : "Open today's pack to keep it alive."}
          </span>
          {/* The only place the ladder is visible BEFORE you are standing on
              it. Without it "come back tomorrow" is a request with nothing
              behind it. */}
          {nextRung && (
            <span className="w-full text-meta leading-snug text-muted-foreground">{nextRung}</span>
          )}
        </>
      )}
    </div>
  );
}
