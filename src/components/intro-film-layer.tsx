import { useEffect, useRef, useState } from "react";
import type { IntroFilm } from "@/lib/intro/film";
import type { IntroFile } from "@/lib/intro/intro-file";
import { loadIntroEngine, loadIntroFilm } from "@/lib/intro-films";
import { cn } from "@/lib/utils";

type Engine = Awaited<ReturnType<typeof loadIntroEngine>>;

/** What can be done with a film that is running. */
export type RunningFilm = {
  /** Straight to its last frame, and `onEnd`. */
  skip: () => void;
  /** Where the finished card stands in a frame this size. */
  placeCard: (width: number, height: number) => ReturnType<Engine["introPlace"]>;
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
  hold = false,
  onStart,
  onEnd,
  onFail,
}: {
  url: string;
  audio: AudioContext | null;
  /** Get it ready and no further: it waits, unseen, and starts when this goes false. */
  hold?: boolean;
  onStart: (film: RunningFilm) => void;
  /** The last frame is drawn, and stays. */
  onEnd: () => void;
  /** There was no film, or it stopped for good. */
  onFail: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  // Fixed for this playing. The address is signed again now and then for the same file,
  // and the sound cannot be handed over halfway.
  const [source] = useState({ url, audio });
  const tell = useRef({ onStart, onEnd, onFail });
  useEffect(() => {
    tell.current = { onStart, onEnd, onFail };
  });
  const holding = useRef(hold);
  /** Starts the film that is ready and being held. */
  const release = useRef<(() => void) | null>(null);
  useEffect(() => {
    holding.current = hold;
    if (hold) return;
    release.current?.();
    release.current = null;
  }, [hold]);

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
        onEnd: () => {
          if (!gone()) tell.current.onEnd();
        },
        onLost,
      });
    const open = async () => {
      const [engine, file] = await Promise.all([loadIntroEngine(), loadIntroFilm(source.url)]);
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
      film = made;
      const start = () => {
        made.play();
        setPlaying(true);
        tell.current.onStart({
          skip: () => made.skip(),
          placeCard: (width, height) => engine.introPlace(width, height, file.meta),
        });
      };
      if (holding.current) release.current = start;
      else start();
    };
    open().catch(onLost);

    return () => {
      leaving.abort();
      release.current = null;
      film?.dispose();
      canvas.remove();
    };
  }, [source]);

  return (
    <div
      ref={host}
      aria-hidden
      className={cn(
        "absolute inset-0 transition-opacity duration-150",
        // What the engine draws while it warms up is not for anybody to see, nor is the
        // first frame of a film that is being held.
        !playing && "opacity-0",
      )}
    />
  );
}
