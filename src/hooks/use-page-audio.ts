import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { webAudio } from "@/lib/web-audio";

const never = () => () => undefined;

/**
 * Sound for one screen, off until somebody presses for it: a browser gives none before a
 * press, so a switch that started on would be lying.
 *
 * Not the app's own sound switch. That one is this person's card noises on every page,
 * and a television in a garden is nobody's in particular.
 */
export function usePageAudio() {
  // Known after hydration only: the server cannot say what the television has.
  const available = useSyncExternalStore(
    never,
    () => webAudio() !== undefined,
    () => false,
  );
  const [context, setContext] = useState<AudioContext | null>(null);

  // Asked of the context and never remembered. The browser can stop it by itself, and the
  // button has to say so.
  const follow = useCallback(
    (onChange: () => void) => {
      context?.addEventListener("statechange", onChange);
      return () => context?.removeEventListener("statechange", onChange);
    },
    [context],
  );
  const on = useSyncExternalStore(
    follow,
    () => context?.state === "running",
    () => false,
  );

  useEffect(
    () => () => {
      void context?.close();
    },
    [context],
  );

  const toggle = () => {
    if (context) {
      void (on ? context.suspend() : context.resume());
      return;
    }
    const Context = webAudio();
    if (!Context) return;
    try {
      const made = new Context();
      setContext(made);
      if (made.state !== "running") void made.resume();
    } catch {
      // No sound device, or too many contexts open. The button goes on saying off.
    }
  };

  return { available, on, toggle, audio: on ? context : null };
}
