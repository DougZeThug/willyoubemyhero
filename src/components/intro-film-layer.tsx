import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Box } from "@/lib/film-landing";
import type { IntroFilm } from "@/lib/intro/film";
import type { IntroFile } from "@/lib/intro/intro-file";
import { loadIntroEngine, loadIntroFilm, UNDECODABLE } from "@/lib/intro-films";
import { cn } from "@/lib/utils";

/**
 * The skip button's own words, for the eye. Under the card in every film, whatever the shape of the
 * screen: the engine leaves that much room there (introPlace).
 */
export function SkipHint() {
  return (
    <p aria-hidden className="nf-film-hint">
      Tap to skip
    </p>
  );
}

type Engine = Awaited<ReturnType<typeof loadIntroEngine>>;

/** What can be done with a film that is running. */
export type RunningFilm = {
  /** Straight to its last frame, and `onEnd`. */
  skip: () => void;
  /** Where the finished card stands in a frame this size, over what stands under it. */
  placeCard: (width: number, height: number, foot?: number) => ReturnType<Engine["introPlace"]>;
  /** Everything but `keep`, the card in it, gives way to the page over this long. */
  leave: (ms: number, keep: Box, round: number) => void;
  /** Paper of its own is falling round the finished card, so nobody else has to throw any. */
  festive: boolean;
};

/**
 * One playing of one introduction film, filling the box it is in. Mounting it is what
 * loads and starts the film, and unmounting it is what gives the WebGL context back.
 *
 * It keeps no time of its own. An engine can be stuck without knowing it, so whoever
 * mounts this must have a deadline for `onStart` and another for `onEnd`.
 */
export function IntroFilmLayer({
  url,
  audio,
  foot = 0,
  onReady,
  onStart,
  onStands,
  onEnd,
  onFail,
}: {
  url: string;
  audio: AudioContext | null;
  /** How much of the frame the page needs under the finished card, up from the lower edge. */
  foot?: number;
  /**
   * Get it ready and no further: it waits, unseen, until what this is handed is called. Handed
   * null when that film is gone again. Without it, a film starts as soon as it can.
   */
  onReady?: (start: (() => void) | null) => void;
  onStart: (film: RunningFilm) => void;
  /**
   * The finished card has come to stand where it will stay. Its film may go on round it until
   * `onEnd`, which comes without this when the film was cut short.
   */
  onStands?: () => void;
  /** The last frame is drawn, and stays. */
  onEnd: () => void;
  /** There was no film, or it stopped for good. "never" is one this browser cannot play at all. */
  onFail: (again?: "never") => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  // Fixed for this playing. The address is signed again now and then for the same file,
  // and the sound cannot be handed over halfway.
  const [source] = useState({ url, audio });
  const held = onReady !== undefined;
  const tell = useRef({ onReady, onStart, onStands, onEnd, onFail });
  useEffect(() => {
    tell.current = { onReady, onStart, onStands, onEnd, onFail };
  });

  // Not fixed: letters that arrive late, or a phone that is turned, make another row under the card.
  const loaded = useRef<IntroFilm | null>(null);
  const under = useRef(foot);
  useLayoutEffect(() => {
    under.current = foot;
    loaded.current?.keepClear(foot);
  }, [foot]);

  useEffect(() => {
    const leaving = new AbortController();
    const gone = () => leaving.signal.aborted;
    // Not drawn by React. Disposing of a film takes its canvas's context away for good,
    // and React would give the same canvas to the next playing.
    const canvas = document.createElement("canvas");
    canvas.className = "absolute inset-0 h-full w-full";
    host.current?.append(canvas);

    let film: IntroFilm | null = null;
    const onLost = () => {
      if (!gone()) tell.current.onFail();
    };
    const makeFilm = (engine: Engine, file: IntroFile) =>
      engine.createIntroFilm({
        canvas,
        file,
        audio: source.audio,
        signal: leaving.signal,
        onStands: () => {
          if (!gone()) tell.current.onStands?.();
        },
        onEnd: () => {
          if (!gone()) tell.current.onEnd();
        },
        onLost,
      });
    const open = async () => {
      // Fetched side by side and waited for one after the other: a film that can never play here
      // is no better off with an engine, so one that is slow or did not come has no say in it.
      const coming = loadIntroEngine();
      coming.catch(() => undefined);
      const file = await loadIntroFilm(source.url);
      if (gone()) return;
      if (file === UNDECODABLE) {
        tell.current.onFail("never");
        return;
      }
      const engine = await coming;
      if (gone()) return;
      const made = file && (await makeFilm(engine, file));
      if (gone()) {
        made?.dispose();
        return;
      }
      if (!made) {
        onLost();
        return;
      }
      film = loaded.current = made;
      made.keepClear(under.current);
      const start = () => {
        made.play();
        setPlaying(true);
        tell.current.onStart({
          skip: () => made.skip(),
          placeCard: (width, height, foot) => engine.introPlace(width, height, file.meta, foot),
          leave: (ms, keep, round) => made.leave(ms, keep, round),
          festive: file.meta.whole === true,
        });
      };
      if (tell.current.onReady) tell.current.onReady(start);
      else start();
    };
    open().catch(onLost);

    return () => {
      leaving.abort();
      // eslint-disable-next-line react-hooks/exhaustive-deps -- whoever is listening by then
      tell.current.onReady?.(null);
      film?.dispose();
      canvas.remove();
    };
  }, [source]);

  return (
    <div
      ref={host}
      aria-hidden
      className={cn(
        "absolute inset-0",
        // One that starts by itself comes up out of the dark. One that was held is started when
        // whoever held it has something in front of it, and has to be all there behind that.
        !held && "transition-opacity duration-150",
        // What the engine draws while it warms up is not for anybody to see, nor is the
        // first frame of a film that is being held.
        !playing && "opacity-0",
      )}
    />
  );
}
