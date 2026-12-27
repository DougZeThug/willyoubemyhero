import { mySecretsKey, packStatusKey, streakHistoryKey, streakStatusKey } from "@/lib/query-keys";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { claimStreakMilestone } from "@/lib/streaks.functions";
import type { StreakStatus } from "@/lib/streaks.functions";
import {
  previousDay,
  STREAK_RESET_MILESTONE,
  streakMilestone,
  waitingRewards,
} from "@/lib/streaks";
import { cardAudio } from "@/lib/card-sfx";
import { leagueDay } from "@/lib/league-day";
import type { SecretCardView } from "@/lib/secret-cards";
import type { SecretTier } from "@/lib/secret-rarity";

/** No rung has been taken on this run. Shared so the render allocates nothing. */
const EMPTY_DAYS: ReadonlySet<number> = new Set();

/** What MilestoneReveal needs to play the ceremony, once a claim has landed. */
export type MilestoneRevealState = {
  milestone: number;
  streak: number;
  card: SecretCardView;
  tierFloor: SecretTier | null;
  duplicate: boolean;
};

/**
 * A claim that did not end in a card on this screen: which one, on which run, said when, and
 * whether that run still stood on that day. A screen left open past midnight can offer a reward
 * of a run that is over. `lost` is a claim, this one or the try before it, that nobody answered.
 */
type ClaimFailure = {
  run: string | null;
  standing: boolean;
  lost: boolean;
  day: string;
  days: number;
  message: string;
};

/**
 * Whether a claim this phone never got the card for went through after all.
 *
 * The answer to a claim can be lost on the way back, and the reward is in the vault by then.
 * The run says so once it is read again: the rung is marked claimed on the run it was asked
 * for on. The one that restarts the run leaves no such mark, because that run is over. What
 * shows it is a new run that began on the very day it was asked for, while the old one still
 * stood: a pack opened that day would have been one more day of it.
 *
 * After a refusal that only holds for a member. A guest's whole history can move to an account
 * on another phone, and the next pack here then begins a new run with the reward still waiting
 * over there.
 */
function wentThrough(failure: ClaimFailure, streak: StreakStatus): boolean {
  if (streak.startedOn === failure.run)
    return streak.milestones.some((m) => m.days === failure.days && m.claimed);
  return (
    failure.days === STREAK_RESET_MILESTONE &&
    failure.standing &&
    (failure.lost || streak.kind === "member") &&
    streak.startedOn === failure.day
  );
}

/**
 * Cashing a streak milestone, from wherever the person is standing.
 *
 * Lifted out of players.pack.tsx unchanged, because the reward is now claimable
 * from two screens and two copies of this would be two ladders — one of which
 * would quietly start paying twice. Every rule below was already load-bearing
 * there:
 *
 * A button rather than an auto-grant on the pack open, because the reward is a
 * card and a card needs a reveal to be worth anything — and because the claim
 * table's uniqueness makes a retry free, so a tap that lost its response costs
 * nothing.
 *
 * Two latches, doing different jobs. `claimingRef` stops a double tap racing
 * itself to the same milestone; `claimedRef` stops a milestone that already
 * showed its reveal from showing it again when the query refetches on focus.
 */
export function useMilestoneClaim(actor: string | null, streak: StreakStatus | null) {
  const qc = useQueryClient();
  const claimFn = useServerFn(claimStreakMilestone);
  const claimingRef = useRef(false);
  // The rungs whose reveal has already played, and WHICH RUN they belong to.
  // The run is half the key because a broken-and-rebuilt streak makes every rung
  // earnable again — `claim_streak_milestone` keys a claim on the day the run
  // started, which is exactly what keeps the ladder re-earnable.
  //
  // Compared during render rather than cleared from an effect, because this is a
  // ref: clearing it in an effect changes nothing anybody is looking at until
  // something else happens to re-render, so the button stayed missing on the one
  // render that mattered.
  //
  // One set of days PER RUN, not one run: a claim is filed under the run the
  // server recorded, which can differ from the run this render is still looking
  // at until the streak refetch lands. A single `{ run, days }` pair could only
  // answer to one of them, so whichever it wasn't saw an empty latch and offered
  // the rung it had just paid.
  const claimedRef = useRef<Map<string | null, Set<number>>>(new Map());
  const [claiming, setClaiming] = useState(false);
  // The refusal, and the rung it was said about — run and days, the same key
  // `claimedRef` uses. See `claimError` below.
  const [claimFailure, setClaimFailure] = useState<ClaimFailure | null>(null);
  const [milestoneReveal, setMilestoneReveal] = useState<MilestoneRevealState | null>(null);

  /** Everything a claim can have moved, for whichever actor spent it. */
  const invalidateActor = useCallback(
    async (who: string | null) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: streakStatusKey(who) }),
        qc.invalidateQueries({ queryKey: mySecretsKey(who) }),
        // A bonus pull is a non-duplicate row like any other, so the "pulled"
        // count behind the secret slot moves with it.
        qc.invalidateQueries({ queryKey: packStatusKey(who) }),
        // The row this claim just wrote is the newest one /you's history selects,
        // and nothing else ever refreshes that list: streak_milestone_claims is
        // deliberately off the realtime publication, so there is no catch-up to
        // wait for. Without this the ladder contradicts itself for five minutes —
        // the rung reads "Claimed" off the status above while "What you claimed"
        // omits the card it paid.
        qc.invalidateQueries({ queryKey: streakHistoryKey(who) }),
      ]);
    },
    [qc],
  );

  // Who the in-flight claim belongs to, read at the moment it lands rather than
  // captured when it was sent. A phone changing hands mid-party is a real thing
  // in this league, and a request sent by the last person used to resolve into
  // the next person's screen — showing them somebody else's card and handing
  // back a latch that was no longer theirs.
  const actorRef = useRef(actor);

  useEffect(() => {
    actorRef.current = actor;
    // The next person's milestones are their own, and a reveal left on screen
    // would be showing them somebody else's card.
    claimedRef.current = new Map();
    claimingRef.current = false;
    setClaiming(false);
    setClaimFailure(null);
    setMilestoneReveal(null);
  }, [actor]);

  const run = streak?.startedOn ?? null;
  const lastOpened = streak?.lastOpenedOn ?? null;
  // Only this run's latch counts. A rung taken on a run that has since been
  // broken says nothing about the rung on the run standing today.
  const shown = claimedRef.current.get(run) ?? EMPTY_DAYS;

  // Everything still to collect, next one first. The order is `waitingRewards`' and nobody
  // else's, so the button, the line over it and the ladder name the same reward.
  const waiting = waitingRewards(streak?.milestones ?? [], shown);
  const claimable = waiting[0] ?? null;

  // Only while the button still offers the rung the refusal was about. A
  // "claimed" refusal refetches the ladder, and on a long streak that moves the
  // button down a rung — so an error held on its own sat under "Claim" for the
  // NEXT rung, telling somebody a card they had not collected was already in
  // their vault. Compared during render rather than cleared from an effect, for
  // the reason `shown` is: an effect leaves the stale line up for a frame.
  //
  // The run is half the key, as it is for `claimedRef`. A broken-and-rebuilt run
  // offers the same numbers again, and keyed on `days` alone the old run's
  // refusal came back under a rung on the new run that was genuinely claimable.
  //
  // A claim that turns out to have gone through is the exception, and it names its
  // reward: the button has moved on or gone, and a reward that disappeared without a
  // word reads as one that was lost.
  const claimError = !claimFailure
    ? null
    : streak && wentThrough(claimFailure, streak)
      ? `${streakMilestone(claimFailure.days)?.label ?? "That reward"} was collected. The card is in your vault.`
      : claimFailure.run === run && claimFailure.days === claimable?.days
        ? claimFailure.message
        : null;

  const claim = useCallback(
    async (days: number) => {
      // In the tap, before the server is asked: the reward may come with a film, and an
      // iPhone only lets sound begin from a tap.
      cardAudio();
      if (claimingRef.current) return;
      claimingRef.current = true;
      setClaiming(true);
      setClaimFailure(null);
      // The actor this request is being sent AS. Every write below is guarded on
      // it still being the one holding the phone when the answer lands.
      const mine = actor;
      const day = leagueDay();
      const standing = lastOpened !== null && lastOpened >= previousDay(day);
      const lost =
        claimFailure !== null &&
        claimFailure.lost &&
        claimFailure.run === run &&
        claimFailure.days === days;
      const asked = { run, standing, lost, day, days };
      try {
        const res = await claimFn({ data: { milestone: days } });
        if (actorRef.current !== mine) return;
        if (!res.ok) {
          // Every one of these is something to say on the button. `claimed` is
          // the one a person can actually hit by tapping twice on a flaky
          // connection, and it means the card is already theirs.
          setClaimFailure({ ...asked, message: refusal(res.reason) });
          // A refusal means this screen offered something the server does not: the
          // rung was banked by another phone or by a first try whose answer was lost,
          // the run is over, the others have to come first. Everything it believes
          // about the ladder is a response behind, so ask again rather than leaving
          // the button on a rung it cannot have.
          await invalidateActor(mine);
          return;
        }
        // Keyed on the run the SERVER recorded this claim against, falling back
        // to the one this render was looking at. The two differ when the run
        // turned over while the request was in the air, and the server's is the
        // one the claim is actually filed under — key it wrong and the latch
        // belongs to a run nobody is standing on, so the rung comes straight
        // back.
        //
        // The fallback is not belt-and-braces. Keyed on `res.startedOn` ALONE, a
        // response that does not carry the field keys the latch to `undefined`,
        // which matches no run at all — so the latch silently stops latching and
        // the ceremony replays on the next refetch, which is the one thing it
        // exists to prevent. Same call `tierFloor` above makes about not letting
        // an older server's answer decide what this screen does.
        const claimedRun = res.startedOn ?? run;
        // Latched under the render's run as well. The refetch this claim awaits
        // below has not landed, so until it does `streak.startedOn` is still the
        // stale one and a latch under the server's run alone is invisible to the
        // very render that is showing the rung. Harmless once the run catches up:
        // the entry is only ever read for a run somebody is standing on.
        for (const key of new Set([claimedRun, run])) {
          claimedRef.current.set(key, new Set(claimedRef.current.get(key)).add(days));
        }
        // A run that is neither this one nor the one the server filed it under was
        // superseded by a rebuilt streak, which always gets a new start date, and
        // is never read again. Dropped so the map does not grow a set per run.
        for (const key of [...claimedRef.current.keys()]) {
          if (key !== run && key !== claimedRun) claimedRef.current.delete(key);
        }
        setMilestoneReveal({
          milestone: res.milestone,
          streak: res.streak,
          card: res.card,
          // From the ladder rather than the response, so the reveal prints what
          // the rung promises even if an older server is still answering.
          tierFloor: streakMilestone(res.milestone)?.tierFloor ?? null,
          duplicate: res.duplicate,
        });
        await invalidateActor(mine);
      } catch {
        if (actorRef.current !== mine) return;
        setClaimFailure({ ...asked, lost: true, message: "No signal. Tap to try again." });
        // The claim may have landed and only its answer been lost, so ask where the run
        // stands. Not waited for: with no signal this would hold the button on "Opening…"
        // for as long as the retries take, and a second tap is free.
        void invalidateActor(mine);
      } finally {
        // Only the sender's own latch. Clearing it after the phone changed hands
        // would hand the next person a control the reset effect had just armed.
        if (actorRef.current === mine) {
          claimingRef.current = false;
          setClaiming(false);
        }
      }
    },
    [claimFn, invalidateActor, actor, run, lastOpened, claimFailure],
  );

  const dismiss = useCallback(() => setMilestoneReveal(null), []);

  return { waiting, claimable, claiming, claimError, milestoneReveal, claim, dismiss };
}

/** What the server's reason for not paying is called on the button. */
function refusal(reason: string): string {
  switch (reason) {
    // The one somebody can hit by tapping twice on a flaky connection. The card is theirs.
    case "claimed":
      return "Already collected — it's in your vault.";
    case "account_required":
      return "Sign in first to keep it.";
    case "not_earned":
      return "That streak isn't there yet.";
    case "earlier_waiting":
      return "Collect your other rewards first. This one starts your streak over.";
    default:
      return "Nothing to give out right now. Try again in a bit.";
  }
}
