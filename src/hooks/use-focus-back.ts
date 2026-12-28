import { useEffect, useRef } from "react";

/**
 * Back to the button that put a sheet over the screen, once the sheet is gone. The sheet cannot
 * do it: it has no trigger of its own to go back to, and the button it was opened from may be
 * inert by the time it looks at where the focus had been.
 */
export function useFocusBack(covered: boolean) {
  const button = useRef<HTMLButtonElement>(null);
  const was = useRef(covered);
  useEffect(() => {
    if (was.current && !covered) button.current?.focus({ preventScroll: true });
    was.current = covered;
  }, [covered]);
  return button;
}
