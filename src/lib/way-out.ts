// The way back out of the two doors, /claim and /auth, for somebody who changes their mind.
//
// Half the app leads to them, and the arrow on them used to go to the pass whoever pressed it.
// Every link to a door leaves a note of where it stood in the history entry it makes, and the
// arrow walks back that many. The note never goes in the address: `next` already says where
// somebody is going afterwards, which is not always where they came from.
import { useSyncExternalStore, type MouseEvent } from "react";
import type { HistoryState, LinkProps } from "@tanstack/react-router";
import { plainClick } from "./plain-click";

declare module "@tanstack/history" {
  interface HistoryState {
    /** The page this door was opened from, and how many entries back it is. */
    door?: { from: string; steps: number };
  }
}

/** The screens with a door on them. Anything else a link names is not somewhere to send people. */
const SCREENS = {
  "/players": "Back to the vault",
  "/players/trade": "Back to Trade",
  "/players/shop": "Back to the Market",
  "/players/pack": "Back to the pack",
  "/awards": "Back to the awards",
  "/you": "Back to your pass",
} as const satisfies Partial<Record<NonNullable<LinkProps["to"]>, string>>;
type Screen = keyof typeof SCREENS;

const isScreen = (path: string): path is Screen => Object.hasOwn(SCREENS, path);
const isDoor = (path: string) => path === "/claim" || path === "/auth";

/** `state` for a link to a door. One door to the other keeps the note, a step further on. */
export function throughDoor(prev: HistoryState): HistoryState {
  if (typeof window === "undefined") return {};
  const from = window.location.pathname;
  if (!isDoor(from)) return { door: { from, steps: 1 } };
  return prev.door ? { door: { ...prev.door, steps: prev.door.steps + 1 } } : {};
}

const noted = () => (window.history.state as HistoryState | null)?.door;

/**
 * The arrow at the top of a door. A door opened straight from its address, or come back to
 * from Google, has no note: it goes where the visit was headed, and to the pass if that is
 * nowhere this app has a name for.
 */
export function useWayOut(next: string | undefined): {
  to: Screen;
  label: string;
  replace: true;
  onClick: (e: MouseEvent) => void;
} {
  // Null on the server and while it hydrates, which cannot see the history.
  const from = useSyncExternalStore(
    () => () => {},
    () => noted()?.from ?? null,
    () => null,
  );
  const headed = next?.split(/[?#]/)[0] ?? "";
  const to = from !== null && isScreen(from) ? from : isScreen(headed) ? headed : "/you";
  return {
    to,
    label: from !== null && !isScreen(from) ? "Back" : SCREENS[to],
    replace: true,
    onClick: (e) => {
      const door = noted();
      if (!door || !plainClick(e)) return;
      e.preventDefault();
      window.history.go(-door.steps);
    },
  };
}
