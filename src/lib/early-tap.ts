/**
 * A tap that lands before the app is awake.
 *
 * The page is drawn by the server, so for the first moment on a slow signal every button is a
 * picture of one. A link still works then, because the browser follows it; the Menu button is
 * the only way to the Board and the League, and a tap on it went nowhere. So a few bytes in the
 * page's head remember the tap, and the button answers it as soon as it can.
 */
type EarlyWindow = Window & { __nfEarlyTap?: string | null };

/** Runs in the head, before anything else. `null` means the app has taken over. */
export const EARLY_TAP_SCRIPT = `addEventListener("click",function(e){if(window.__nfEarlyTap===null)return;var t=e.target,b=t&&t.closest&&t.closest("[data-early-tap]");if(b)window.__nfEarlyTap=b.getAttribute("data-early-tap")},true)`;

/** Whether `name` was tapped while the app was still loading. Asked once; nothing is kept after. */
export function takeEarlyTap(name: string): boolean {
  const w = window as EarlyWindow;
  const tapped = w.__nfEarlyTap === name;
  w.__nfEarlyTap = null;
  return tapped;
}
