import { useSyncExternalStore } from "react";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";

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
