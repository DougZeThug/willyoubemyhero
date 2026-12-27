import { useEffect, useState } from "react";

/**
 * True once something has been in the air for longer than anybody should be made to wait.
 *
 * A sheet stays put while a purchase is on its way, so nobody closes it without learning
 * whether it went through. On one bar of signal in a garden that courtesy is a trap: the
 * request may hang for a minute. After this long the sheet can be put down, and the answer
 * is still told when it comes.
 */
export function useOverdue(waiting: boolean, ms = 6000): boolean {
  const [overdue, setOverdue] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setOverdue(true), ms);
    return () => {
      clearTimeout(timer);
      setOverdue(false);
    };
  }, [waiting, ms]);
  return waiting && overdue;
}
