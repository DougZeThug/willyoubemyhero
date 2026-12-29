import { useCallback, useEffect, useRef } from "react";
import { nth } from "@/lib/utils";

/**
 * Focus handling for the three full-screen reveals.
 *
 * `role="dialog"` and `aria-modal` describe an overlay; they do not confine
 * anything. Each reveal had grown its own focus-on-mount effect and none of them
 * trapped Tab, so a keyboard or switch user tabbed straight out of the ceremony
 * into the nav behind it — which is still painted, just covered — and after
 * dismissing landed back at the top of the document rather than on the button
 * they pressed.
 *
 * Deliberately not `inert` on the page root: the reveals mount inside the tree
 * they would have to inert, and PresentationMode already handles the chrome. A
 * cycle within the surface is the part the browser will not do for us.
 *
 * @param active Whether the surface is on screen. False leaves focus alone.
 * @param lent Whether a sheet of its own lies over it, outside of it in the page, and keeps Tab in
 *   for as long. The surface is still there, so nothing goes back to its opener yet.
 * @returns The ref to put on the surface element, which must be focusable
 *   (`tabIndex={-1}` on a div, or a button).
 */
/**
 * An opener that could not be given its focus back, because one surface went straight into
 * the next and the page behind both was still inert. The next one looks after it.
 */
let owed: HTMLElement | null = null;

export function useModalSurface<T extends HTMLElement>(active = true, lent = false) {
  const surfaceRef = useRef<T>(null);
  // Captured before the surface takes focus, so "the opener" is whatever the
  // person was actually on rather than whatever happens to be focused at close.
  const openerRef = useRef<Element | null>(null);

  const restore = useCallback(() => {
    const opener = openerRef.current;
    openerRef.current = null;
    // Still in the document: an opener the reveal itself replaced — a pack that
    // has been opened, a shop row that has sold — cannot be focused back.
    if (!(opener instanceof HTMLElement) || !opener.isConnected) return;
    // Without the scroll: the page was held still behind the surface, so the opener is where it
    // was left. And when that is <main>, which is what has focus after a page change, bringing
    // it "into view" pushed the header off the top.
    opener.focus({ preventScroll: true });
    if (document.activeElement === opener) return;
    owed = opener;
    // A surface that follows takes it in the same breath. A later one has its own opener.
    queueMicrotask(() => (owed = null));
  }, []);

  useEffect(() => {
    if (!active) return;
    openerRef.current = owed ?? document.activeElement;
    owed = null;
    surfaceRef.current?.focus();
    return restore;
  }, [active, restore]);

  useEffect(() => {
    if (!active || lent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const surface = surfaceRef.current;
      if (!surface) return;
      // No visibility filter: jsdom reports every element as unlaid-out, and the
      // reveals hide nothing behind `hidden` — the surface's own controls are all
      // there is inside it.
      const focusable = [
        ...surface.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((el) => !el.hasAttribute("hidden") && !el.closest("[inert]"));
      // Nothing to cycle between — hold focus on the surface rather than letting
      // it escape to the nav underneath.
      if (focusable.length === 0) {
        e.preventDefault();
        surface.focus();
        return;
      }
      const first = nth(focusable, 0);
      const last = nth(focusable, focusable.length - 1);
      const current = document.activeElement;
      if (!current || !surface.contains(current)) {
        e.preventDefault();
        first.focus();
        return;
      }
      // By where the focus is and not by which control has it: a heading that was given it is none
      // of these, and Tab from there leaves the surface when nothing in it comes after.
      const way = e.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
      if (focusable.some((el) => current.compareDocumentPosition(el) & way)) return;
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [active, lent]);

  return surfaceRef;
}

/**
 * Escape, for a surface that lies over everything else. Capture and no further, so that
 * neither something in it nor the page under it hears the same key.
 */
export function useEscape(onEscape: () => void) {
  // Through a ref: a new function every render must not mean a new listener every render.
  const latest = useRef(onEscape);
  useEffect(() => {
    latest.current = onEscape;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      latest.current();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);
}

let scrollLocks = 0;
let unlocked = "";

/**
 * Stops the page behind a fixed overlay scrolling under a thumb. Restored rather
 * than cleared, so whatever the body had before — vaul's own lock included — is
 * what it goes back to.
 *
 * Counted, because surfaces lie inside each other and React takes a tree down from
 * the outside in: each restoring what it found would end on the inner one, which
 * found the outer one's lock, and leave the page stuck.
 */
export function useBodyScrollLock() {
  useEffect(() => {
    if (scrollLocks === 0) unlocked = document.body.style.overflow;
    scrollLocks += 1;
    document.body.style.overflow = "hidden";
    return () => {
      scrollLocks -= 1;
      if (scrollLocks === 0) document.body.style.overflow = unlocked;
    };
  }, []);
}
