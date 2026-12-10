import { act } from "@testing-library/react";

/** Finish closed vaul sheets' exit: jsdom 31 applies vaul's animation, and Presence waits for an
 * `animationend` jsdom never fires before unmounting and lifting `aria-hidden`. */
export function finishSheetExit(): void {
  const closing = document.querySelectorAll<HTMLElement>(
    "[data-vaul-drawer][data-state='closed'], [data-vaul-overlay][data-state='closed']",
  );
  act(() => {
    for (const el of closing) {
      const event = new Event("animationend", { bubbles: true });
      Object.defineProperty(event, "animationName", {
        value: getComputedStyle(el).animationName,
      });
      el.dispatchEvent(event);
    }
  });
}
