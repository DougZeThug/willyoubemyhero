// The app's own "Reduce motion" switch.
//
// The system setting always wins where it asks for less: this can only take motion
// away, never put it back for somebody whose phone asked for none.
//
// It is written onto <html> because half of the app's motion is CSS, and a stylesheet
// can read an attribute but not a store. styles.css holds everything still under it.
import { useCallback } from "react";
import { createDeviceStore, onOtherTab, parseFlag } from "./device-store";
import { QUIET_ATTRIBUTE } from "./motion";
import { STORAGE_KEYS } from "./storage-keys";

const store = createDeviceStore<boolean>({
  key: STORAGE_KEYS.motionOff,
  empty: false,
  parse: parseFlag,
  serialize: (on) => (on ? "1" : "0"),
});

const listeners = new Set<() => void>();

function apply(off: boolean) {
  if (typeof document === "undefined") return;
  document.documentElement.toggleAttribute(QUIET_ATTRIBUTE, off);
  for (const listener of listeners) listener();
}

/** Call once, high in the tree, with the sound and haptics ones. */
export function hydrateMotionOff() {
  apply(store.load());
}

/**
 * Follow the switch when another tab flips it.
 *
 * The switch itself hears that through its store. The attribute and the listeners do not,
 * and without this the menu would say motion is off over a page that is still moving.
 */
export function followMotionPref(): () => void {
  return onOtherTab([STORAGE_KEYS.motionOff], hydrateMotionOff);
}

export function setMotionOff(off: boolean) {
  store.set(off);
  apply(off);
}

export function onMotionPrefChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMotionOff() {
  const off = store.useValue();
  const toggle = useCallback(() => setMotionOff(!store.get()), []);
  return { off, toggle };
}
