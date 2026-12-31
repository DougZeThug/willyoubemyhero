import { useSyncExternalStore } from "react";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { unplayableFilms } from "@/lib/intro-films";

const never = () => () => undefined;

/**
 * Whether this device can play an introduction at all: WebGL2, which is what CardLight
 * asks too, and nobody has asked it for less motion. The server says no, and the
 * browser's own answer follows hydration.
 */
export function useCanPlayIntroductions(): boolean {
  const reduced = usePrefersReducedMotion();
  const webgl2 = useSyncExternalStore(
    never,
    () => "WebGL2RenderingContext" in window,
    () => false,
  );
  return webgl2 && !reduced;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * Whether to offer this very film: on a device that plays them, and not one that this browser has
 * already said it has no decoder for. Another film can be of another kind, so each is asked about.
 */
export function useOffersIntroduction(): (film: string | null | undefined) => film is string {
  const able = useCanPlayIntroductions();
  const { subscribe, now, has } = unplayableFilms;
  const refused = useSyncExternalStore(subscribe, now, () => NONE);
  return (film): film is string => able && !!film && !has(refused, film);
}
