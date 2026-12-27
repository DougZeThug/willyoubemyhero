// The app's own switch can take motion away and never give it back: half of the motion is CSS and
// reads the attribute, the other half asks `prefersReducedMotionNow`, and both have to agree.
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prefersReducedMotionNow, QUIET_ATTRIBUTE } from "./motion";
import {
  followMotionPref,
  hydrateMotionOff,
  onMotionPrefChange,
  setMotionOff,
  useMotionOff,
} from "./motion-pref";
import { STORAGE_KEYS } from "./storage-keys";
import { setMatchMedia } from "@/test/setup";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";

const quiet = () => document.documentElement.hasAttribute(QUIET_ATTRIBUTE);
afterEach(() => act(() => setMotionOff(false)));

describe("Reduce motion, the app's own", () => {
  it("is off until somebody asks, and holds the page still at once when they do", () => {
    hydrateMotionOff();
    expect(quiet()).toBe(false);
    const { result } = renderHook(() => useMotionOff());
    act(() => result.current.toggle());
    expect(result.current.off).toBe(true);
    expect(quiet()).toBe(true);
    expect(prefersReducedMotionNow()).toBe(true);
  });

  it("is remembered on the next page load", () => {
    window.localStorage.setItem(STORAGE_KEYS.motionOff, "1");
    hydrateMotionOff();
    expect(quiet()).toBe(true);
  });

  it("tells what is already on the screen, and stops telling what has left it", () => {
    const heard = vi.fn();
    const stop = onMotionPrefChange(heard);
    const { result } = renderHook(() => usePrefersReducedMotion());
    act(() => setMotionOff(true));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(true);
    stop();
    act(() => setMotionOff(false));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(false);
  });

  it("follows the switch when it is flipped in another tab", () => {
    const stop = followMotionPref();
    const { result } = renderHook(() => usePrefersReducedMotion());
    const elsewhere = (value: string) => {
      window.localStorage.setItem(STORAGE_KEYS.motionOff, value);
      window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEYS.motionOff }));
    };
    act(() => elsewhere("1"));
    expect(quiet()).toBe(true);
    expect(result.current).toBe(true);
    act(() => elsewhere("0"));
    expect(quiet()).toBe(false);
    expect(result.current).toBe(false);
    stop();
    act(() => elsewhere("1"));
    expect(quiet()).toBe(false);
  });

  it("cannot put motion back for a phone that asked for none", () => {
    setMatchMedia((q) => q.includes("reduce"));
    setMotionOff(false);
    expect(prefersReducedMotionNow()).toBe(true);
  });
});
