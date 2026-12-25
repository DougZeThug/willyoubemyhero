import { useEffect, useState } from "react";
import { IntroductionTakeover } from "@/components/introduction-takeover";
import { useCanPlayIntroductions } from "@/hooks/use-can-play-introductions";
import { useDocumentVisible } from "@/hooks/use-document-visible";
import type { useEventBundle } from "@/hooks/use-event-bundle";
import { useIntroductions, type Introduction } from "@/hooks/use-introductions";
import { currentAthlete } from "@/lib/current-athlete";
import { loadIntroAhead } from "@/lib/intro-films";
import { mayIntroduce } from "@/lib/introductions";
import type { CardUrls } from "@/lib/media";

type Feed = Pick<
  ReturnType<typeof useEventBundle>,
  "bundle" | "failedTables" | "error" | "retrying" | "refetch"
>;
type Cards = Record<string, CardUrls> | undefined;

/** How often the roster is read while something covers it, on top of what realtime says. */
const RECHECK_MS = 2_000;

/** How long an introduction waits for its turn. After that the athlete has walked up. */
const WAIT_MS = 10_000;

/**
 * The introduction over a crowd screen (/tv and /live), whenever the commissioner sends
 * one and for as long as nobody is on the clock.
 *
 * Covering a live clock is the one thing it must never do, so it opens on a good read of
 * the roster only, keeps reading while it is up, and is gone in the render that brings
 * bad news.
 */
export function IntroductionScreen({
  eventId,
  feed,
  cards,
  audio,
  hold = false,
}: {
  eventId: string | null;
  feed: Feed;
  cards: Cards;
  /** Null plays it silently. */
  audio: AudioContext | null;
  /** Something else has the screen: a finish being celebrated. The introduction waits. */
  hold?: boolean;
}) {
  const { introduction, forget } = useIntroductions(eventId);
  const visible = useDocumentVisible();
  const clear =
    visible && introduction !== null && mayIntroduce(feed, introduction.eventParticipantId);
  const up = useTurn({ introduction, clear, hold, refetch: feed.refetch, forget });

  const canPlay = useCanPlayIntroductions();
  useFilmAhead(visible && canPlay, feed.bundle, cards);

  const athlete = up && feed.bundle?.participants.find((p) => p.id === up.eventParticipantId);
  if (!athlete) return null;
  const card = cards?.[athlete.id]?.front ?? null;
  return (
    <IntroductionTakeover
      // A newer introduction starts over from the dark.
      key={up.at}
      name={athlete.participant.name}
      team={athlete.participant.fantasy_team_name}
      card={card}
      filmUrl={(canPlay && card?.intro) || null}
      audio={audio}
      onDone={() => forget(up.at)}
    />
  );
}

/** Whether the introduction heard last is on screen now. Null while it waits. */
function useTurn({
  introduction,
  clear,
  hold,
  refetch,
  forget,
}: {
  introduction: Introduction | null;
  clear: boolean;
  hold: boolean;
  refetch: () => Promise<unknown>;
  forget: (at: number) => void;
}): Introduction | null {
  const at = introduction?.at ?? null;
  const [opened, setOpened] = useState<number | null>(null);
  // Decided while rendering, so there is no frame with both this and a running clock. A
  // finish that comes in just behind it goes first, and this starts again afterwards.
  const mayOpen = clear && !hold;
  if (hold && opened !== null) setOpened(null);
  else if (mayOpen && opened !== at) setOpened(at);

  const up = mayOpen && opened === at;
  const waiting = at !== null && opened !== at;
  const interrupted = at !== null && opened === at && !mayOpen;

  // Not to be tried again when the clock stops: that athlete has run by then.
  useEffect(() => {
    if (interrupted) forget(at);
  }, [interrupted, at, forget]);

  // The server has just said that nobody is running, so a screen that thinks otherwise is
  // behind. Ask once, and give up if it does not catch up.
  useEffect(() => {
    if (!waiting) return undefined;
    void refetch();
    const giveUp = setTimeout(() => forget(at), WAIT_MS);
    return () => clearTimeout(giveUp);
  }, [waiting, at, refetch, forget]);

  useEffect(() => {
    if (!up) return undefined;
    // One at a time: asking again drops the read that is still out, so on a slow network
    // none of them would ever arrive.
    let reading = false;
    const recheck = setInterval(() => {
      if (reading) return;
      reading = true;
      void refetch().finally(() => {
        reading = false;
      });
    }, RECHECK_MS);
    return () => clearInterval(recheck);
  }, [up, refetch]);

  return up ? introduction : null;
}

/** Fetch what the next athlete's film needs while the screen has nothing better to do. */
function useFilmAhead(wanted: boolean, bundle: Feed["bundle"], cards: Cards) {
  const { athlete, onClock } = currentAthlete(bundle?.participants ?? []);
  const url = wanted && !onClock && athlete ? cards?.[athlete.id]?.front?.intro : undefined;
  useEffect(() => {
    if (url) loadIntroAhead(url);
  }, [url]);
}
