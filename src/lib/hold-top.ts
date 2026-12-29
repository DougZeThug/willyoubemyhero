/** Nothing has moved it for this long, so nothing is moving it any more. */
const QUIET_MS = 120;
/** A trackpad can run on for a second after the hand has left it. Longer than that is a hand. */
const LONGEST_MS = 1_000;

/**
 * Keep a page that was just put back to its top there, against a scroll that was already under
 * way: Page Down and a trackpad both go on for a while, and would go on down the next page.
 *
 * Only what was asked for before counts as that. A finger, a press or a key on the new page ends
 * it at once, and so does a moment in which nothing moved. Gives back a way to end it by hand.
 */
export function holdTop(page: HTMLElement): () => void {
  const from = performance.now();
  let quiet: ReturnType<typeof setTimeout>;
  const end = () => {
    clearTimeout(quiet);
    page.removeEventListener("scroll", moved);
    page.removeEventListener("wheel", wait);
    for (const act of HANDS) window.removeEventListener(act, end, true);
    page.style.overflowY = "";
    page.style.scrollbarGutter = "";
  };
  const wait = () => {
    clearTimeout(quiet);
    if (performance.now() - from > LONGEST_MS) end();
    else quiet = setTimeout(end, QUIET_MS);
  };
  const moved = () => {
    if (page.scrollTop !== 0) {
      // Setting the place alone is undone again by the next step of the scroll. Where the
      // scrollbar takes room it keeps it, or the card would jump sideways and back.
      page.style.overflowY = "hidden";
      page.style.scrollbarGutter = "stable";
      page.scrollTop = 0;
    }
    wait();
  };
  page.addEventListener("scroll", moved);
  page.addEventListener("wheel", wait, { passive: true });
  for (const act of HANDS) window.addEventListener(act, end, true);
  wait();
  page.scrollTop = 0;
  return end;
}

const HANDS = ["pointerdown", "touchstart", "keydown"] as const;
