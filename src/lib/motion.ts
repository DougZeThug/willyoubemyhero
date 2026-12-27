export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * On `<html>` while the app's own "Reduce motion" switch is on (motion-pref.ts). An
 * attribute rather than a module value because the stylesheet has to hear it too.
 */
export const QUIET_ATTRIBUTE = "data-quiet";

/**
 * The setting read once, for code that runs inside an event handler. A component
 * that chooses a duration while rendering wants `usePrefersReducedMotion`
 * instead, which also follows the setting changing.
 */
export function prefersReducedMotionNow(): boolean {
  if (typeof window === "undefined") return false;
  if (document.documentElement.hasAttribute(QUIET_ATTRIBUTE)) return true;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- jsdom and old WebViews have no matchMedia
  return window.matchMedia?.(REDUCED_MOTION_QUERY).matches ?? false;
}

/** Strong ease-out for entrances/exits and UI feedback. */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;

/** Arrives and stays: a print coming to hand, a card settling. `--ease-snap` in styles.css. */
export const EASE_SNAP = [0.19, 0.82, 0.22, 1] as const;
