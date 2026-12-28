// How the shared pack graphic divides its fixed canvas.
//
// The canvas is exactly 1080x1350 and the root clips, so this is a budget rather
// than a preference: content that does not fit is not scrolled or scaled, it is
// silently cut off — and flex shrinking mangles the card rows on the way there.

/** The exported image, in pixels. Instagram-portrait, as the per-card export is. */
export const SHARE_W = 1080;
export const SHARE_H = 1350;

/** Page padding, and the gap between the graphic's three stacked sections and its lines of cards. */
const PAD = 64;
const GAP = 28;

/** Standard 2.5 x 3.5, so the export shows the proportions the app does. */
const CARD_RATIO = 1.4;

/**
 * Everything under a card that is not the card.
 *
 * The gap to its caption, a name of two lines (the graphic clamps it there), the
 * 4px above the rarity label and the label itself, which is set at line-height 1:
 * 12 + 2 x 30 x 1.05 + 4 + 18. Budgeted for two lines so a name that wraps is not what
 * pushes the footer off the bottom. Exported so the test reads the same numbers.
 */
export const CAPTION = 97;

/**
 * The title block at the top and the collection footer at the bottom.
 *
 * The footer is the 22px of padding, the 2px rule and the 44px counter, which is
 * set at line-height 1: left to inherit 1.5 it was 66px tall and the budget was
 * short of it.
 */
export const HEADER = 94;
export const FOOTER = 68;

/** Cards to a line. A special day's five would be stamps side by side, and stand in two. */
export const SHARE_PER_LINE = 3;

/** One card or two could be wider, and would stand over the title instead of under it. */
const WIDEST = 400;

/** The width of every card that fills the canvas without overflowing it, for a pack this big. */
export function sharePackWidth(cards: number): number {
  const across = Math.min(Math.max(cards, 1), SHARE_PER_LINE);
  const lines = Math.max(1, Math.ceil(cards / SHARE_PER_LINE));
  const beside = (SHARE_W - PAD * 2 - GAP * (across - 1)) / across;
  const height = SHARE_H - PAD * 2 - HEADER - FOOTER - GAP * (lines + 1);
  const above = (height / lines - CAPTION) / CARD_RATIO;
  return Math.floor(Math.min(WIDEST, beside, above));
}
