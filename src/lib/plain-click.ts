import type { MouseEvent } from "react";

/** Not one that asks for a new tab or window, which a link should be left to answer. */
export const plainClick = (e: MouseEvent) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
