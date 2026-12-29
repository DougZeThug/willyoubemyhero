// How a film gives way to the card it was about: the numbers, apart from the screen that
// draws them, because where one box ends up on another can be checked without a browser.

/** The light behind the card runs over the whole screen, and the film starts under it. */
export const FILM_LIGHTS_MS = 320;
/** And how long the light takes to clear off a film that is running. */
export const FILM_CLEARS_MS = 600;

/**
 * From the film handing its card over to the card lying there by itself. The card crosses a
 * good part of the screen in the first 0.46 s of it, and in less than that it looks like a cut.
 */
export const FILM_LANDS_MS = 640;
/** The card is in its place by then. The rest of the landing is the film fading off it. */
export const FILM_SITS_MS = 460;

/**
 * How a card turns when its film has already shown it: it simply lies there face up, and
 * its shine waits until the film is off it.
 *
 * Only until somebody turns it by hand, and changed in that very turn. The light and the
 * punch of a turn are CSS animations as long as `flipMs`, so a longer one given to a card
 * at rest would start them again over a card that is not moving.
 */
export const FILM_TURN = { flipMs: 0, shineDelayMs: FILM_LANDS_MS };

export type Box = { x: number; y: number; w: number; h: number };

/**
 * What puts the card in a film's frame onto the card on the page.
 *
 * `keep` is the part of the frame that is on the page's card in the end, and the move and the
 * scale carry it to `to`. The card on the page is always 5:7 and shows its art `object-cover`,
 * and the film's card is as tall as its art, so the two share a middle and whatever sticks out
 * is left behind.
 */
export function landOn(from: Box, to: Box) {
  const scale = Math.max(to.w / from.w, to.h / from.h);
  const w = to.w / scale;
  const h = to.h / scale;
  const left = from.x + (from.w - w) / 2;
  const top = from.y + (from.h - h) / 2;
  return {
    scale,
    x: to.x - left * scale,
    y: to.y - top * scale,
    keep: { x: left, y: top, w, h },
  };
}

/**
 * Where the light stands that swells from the card until it fills the frame, as a square round the
 * middle of the card. `from` and `to` are how large the square is at either end of that: about as
 * far as the light behind a card reaches, and so far that no corner of the frame is left out.
 */
export function swell(frame: { w: number; h: number }, card: Box) {
  const x = card.x + card.w / 2;
  const y = card.y + card.h / 2;
  const corner = Math.hypot(Math.max(x, frame.w - x), Math.max(y, frame.h - y));
  return { x, y, from: card.h * 1.3, to: (2 * corner) / LIGHT_SOLID };
}

/** The light is solid this far out from its middle, as a share of its reach. */
export const LIGHT_SOLID = 0.5;
