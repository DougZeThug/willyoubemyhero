/** A double tap is over by then. Somebody who presses the same spot again after it means it. */
const WITHIN_MS = 500;
/** Two taps of one thumb do not land on the same pixel. */
const NEAR_PX = 32;
/** How long to listen. Longer than a double tap: a phone that is busy hands the second one on late. */
const LISTEN_MS = 2_000;

/** What a press is made of, as far as anything in here answers to it. */
const PRESS = ["pointerdown", "mousedown", "click"] as const;

type Tap = Pick<MouseEvent, "clientX" | "clientY" | "detail" | "timeStamp">;

/**
 * Keeps the second half of a double tap from whatever lies under the button it was meant for.
 *
 * Call it in the press of a button that takes itself off the screen: way back out of something that
 * lay over a page. What comes to light there is a card, a sale or the way out to the Vault, and
 * nobody pressed that. Only this spot, and only for as long as a double tap takes: anywhere else
 * answers at once. A key has no spot, nor has a press that a script made, and both are left alone.
 */
export function swallowSecondTap(first: Tap) {
  if (first.detail === 0 || (first.clientX === 0 && first.clientY === 0)) return;
  /** The press began inside it, so the click it ends in belongs to it however long that takes. */
  let held = false;
  const swallow = (next: MouseEvent) => {
    const near = Math.hypot(next.clientX - first.clientX, next.clientY - first.clientY) <= NEAR_PX;
    const soon = next.timeStamp - first.timeStamp < WITHIN_MS;
    if (next.type === "pointerdown") held = near && soon;
    if (next.detail === 0 && next.type === "click") return;
    if (!near || (!soon && !held)) return;
    next.preventDefault();
    next.stopImmediatePropagation();
  };
  // On the window and on the way down, so before anything on the page.
  // After this very press: its own click is still on its way up from the button.
  const how = { capture: true };
  for (const type of PRESS) window.addEventListener(type, swallow, how);
  setTimeout(() => {
    for (const type of PRESS) window.removeEventListener(type, swallow, how);
  }, LISTEN_MS);
}
