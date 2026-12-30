// One card, travelling: from its sleeve to the light and back into the same sleeve.
//
// The browser's own view transitions do the moving. The card is the same picture at both
// ends, so naming it on both sides is the whole trick: what crosses the screen is the
// print and not a copy of it, there is nothing to measure, and a browser without them
// simply changes screens. Nothing waits on it either way, which is why it can fail in
// silence.
import { flushSync } from "react-dom";
import { prefersReducedMotionNow } from "./motion";

/** The name both ends wear. Fixed: only ever one card in the air. */
export const FLIGHT_NAME = "nf-card";
/** The transition's type, so the page behind can hold still while the card moves. */
const FLIGHT_TYPE = "nf-flight";
/** Worn as well on the way back, which is the shorter trip: they have seen the card. */
const HOME_TYPE = "nf-home";
/** And where what it leaves lay over the page, which can be pressed again from the first of it. */
const OVER_PAGE_TYPE = "nf-over-page";
/** The last card of a pack, off the stand and into the fan of the recap. */
const RECAP_TYPE = "nf-recap";
/** The print the fan has in front of that one, so it is dealt in behind it. */
const OVER_NAME = "nf-over";

/** Which card left last, so the shelf can put it back where it came from. */
let away: string | null = null;
/** Where its sleeve was on the glass then. */
let left: { top: number; scrollY: number } | null = null;
/** And which entry of the history that was. */
let shelfEntry: unknown = null;

/** The router's own name for it. Its count would do until somebody goes back past here. */
const historyEntry = (): unknown =>
  (window.history.state as { __TSR_key?: string } | null)?.__TSR_key ?? null;

/** Back where the card was picked up from, rather than in a vault opened afresh. */
const cameBack = () => shelfEntry !== null && shelfEntry === historyEntry();

function tileOf(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-flight="${CSS.escape(id)}"]`);
}

/**
 * Both halves of it, because they did not arrive together. Safari 18.0 and 18.1 and Chrome
 * before 125 have the transition without its types: handed the options `flyCard` needs, they
 * throw before the change of screen has run, and the card never opens at all.
 */
function canFly(): boolean {
  return (
    typeof document !== "undefined" &&
    "startViewTransition" in document &&
    canTypeFlights() &&
    !prefersReducedMotionNow()
  );
}

/** Whether any of it is on screen. A flight from below the fold is a card out of nowhere. */
function onScreen(el: HTMLElement): boolean {
  const box = el.getBoundingClientRect();
  return box.bottom > 0 && box.top < window.innerHeight;
}

/** Called in the tap that opens a card: names the sleeve the card is leaving. */
export function takeOff(id: string) {
  away = id;
  const sleeve = tileOf(id);
  left = sleeve && { top: sleeve.getBoundingClientRect().top, scrollY: window.scrollY };
  shelfEntry = historyEntry();
  if (!canFly()) return;
  for (const el of document.querySelectorAll<HTMLElement>("[data-flight]")) {
    el.style.viewTransitionName = "";
  }
  const tile = sleeve;
  if (tile && onScreen(tile)) tile.style.viewTransitionName = FLIGHT_NAME;
}

/** Called by the card's own page: it is this card that goes home, however many were swiped. */
export function nowShowing(id: string) {
  if (!away || away === id) return;
  away = id;
  left = null;
}

/**
 * Puts the sleeve back under the thumb that opened it.
 *
 * The router restores how far down the page somebody was, and shelves that have not been
 * drawn yet are only guessed at (`content-visibility` in vault.css), so the same distance
 * can be another shelf. Only on the way back: a tap on the dock starts the vault from its
 * top, and stays there.
 */
function holdPlace(id: string, frames: number) {
  if (!cameBack()) return;
  const sleeve = tileOf(id);
  if (!sleeve) return;
  if (left) {
    const off = sleeve.getBoundingClientRect().top - left.top;
    if (Math.abs(off) > 1) window.scrollBy({ top: off, behavior: "instant" });
  } else if (!onScreen(sleeve)) {
    // Swiped on to another card since, which has a place of its own further along.
    sleeve.scrollIntoView({ block: "center", behavior: "instant" });
  }
  // Again, because the router puts its own number back after this has run.
  if (frames > 0) requestAnimationFrame(() => holdPlace(id, frames - 1));
}

/**
 * Called as the shelf comes back: names the sleeve the last card belongs in.
 *
 * Hands that sleeve back where this is the shelf the card left, for the caller to put the
 * focus on. Null in a vault opened afresh, which starts from its top.
 */
export function comeHome(): HTMLElement | null {
  const id = away;
  if (!id) return null;
  const tile = tileOf(id);
  if (!tile) return null;
  // A shelf that has not been drawn yet is the wrong height, and has nothing in it for the
  // browser to picture.
  const shelf = tile.closest<HTMLElement>("[data-shelf]");
  if (shelf) shelf.style.contentVisibility = "visible";
  // Its own distance first, or there is too little page above to scroll back through.
  if (left && cameBack()) window.scrollTo(0, left.scrollY);
  holdPlace(id, 6);
  if (canFly() && onScreen(tile)) tile.style.viewTransitionName = FLIGHT_NAME;
  // Off again once it has landed, or the next transition finds two of them.
  window.setTimeout(() => {
    tile.style.viewTransitionName = "";
    if (!shelf) return;
    // The height it has now, for the moment it is only guessed at again. With the stylesheet's
    // guess the page was too short for where somebody stood, and the browser moved them.
    shelf.style.containIntrinsicSize = `auto ${shelf.offsetHeight}px`;
    shelf.style.contentVisibility = "";
  }, 600);
  return cameBack() ? tile : null;
}

/**
 * Change screens with the card in the air, for a viewer that opens in place.
 *
 * `id` is the sleeve it leaves from or, on the way out, goes back to.
 */
export function flyCard(id: string, direction: "open" | "close", update: () => void) {
  if (!canFly()) {
    update();
    return;
  }
  if (direction === "open") takeOff(id);
  const transition = document.startViewTransition({
    types: direction === "open" ? [FLIGHT_TYPE] : [FLIGHT_TYPE, HOME_TYPE, OVER_PAGE_TYPE],
    update: () => {
      flushSync(update);
      if (direction === "open") {
        const tile = tileOf(id);
        if (tile) tile.style.viewTransitionName = "";
      } else {
        away = id;
        comeHome();
      }
    },
  });
  // Skipped by the browser (a hidden tab, a second one started): the update has run.
  transition.ready.catch(() => undefined);
  transition.finished.catch(() => undefined);
}

/**
 * From the stand to the recap: the dark room gives way to the page, and the card that was being
 * looked at goes to its place among the others. It is the one thing on both screens, so it is on
 * the glass the whole way.
 */
export function flyToRecap(update: () => void) {
  // The one before it may still be sliding off over it, for somebody in a hurry.
  const card = [...document.querySelectorAll<HTMLElement>("[data-stand-card]")].find(
    (el) => !el.closest("[inert]"),
  );
  if (!card || !canFly() || !onScreen(card)) {
    update();
    return;
  }
  card.style.viewTransitionName = FLIGHT_NAME;
  const named: HTMLElement[] = [];
  const name = (print: Element | undefined, as: string) => {
    // What is in the button, not the button, which leans in the fan.
    const el = print?.firstElementChild;
    if (!(el instanceof HTMLElement)) return;
    el.style.viewTransitionName = as;
    named.push(el);
  };
  const transition = document.startViewTransition({
    types: [RECAP_TYPE],
    update: () => {
      flushSync(update);
      const fan = [...document.querySelectorAll(".nf-roll-card")];
      name(fan.at(-1), FLIGHT_NAME);
      if (fan.length === 3) name(fan[1], OVER_NAME);
    },
  });
  const landed = () => named.forEach((el) => (el.style.viewTransitionName = ""));
  transition.ready.catch(() => undefined);
  transition.finished.then(landed, landed);
}

const CARD_PAGE = /^\/players\/[0-9a-f-]{36}$/;
const SHELVES = new Set(["/players", "/players/"]);

/**
 * Whether the browser can tell one kind of transition from another. One that cannot would
 * run the router's default on every change of screen, and a tab is not a journey.
 */
export function canTypeFlights(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof CSS !== "undefined" &&
    CSS.supports("selector(:active-view-transition-type(a))")
  );
}

/** For the router: which screen changes have a card in them. Everything else is a cut. */
export function flightBetween(from: string | undefined, to: string): string[] | false {
  if (from === undefined || !canFly()) return false;
  const out = SHELVES.has(from) && CARD_PAGE.test(to);
  const back = CARD_PAGE.test(from) && SHELVES.has(to);
  if (back) return [FLIGHT_TYPE, HOME_TYPE];
  return out ? [FLIGHT_TYPE] : false;
}
