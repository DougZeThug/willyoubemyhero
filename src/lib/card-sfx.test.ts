// The sound and haptic guards. jsdom has no Web Audio and the tuning is not behaviour, so this pins
// that every cue is a safe no-op where a noise would be a bug, and that the two preferences mean
// what they say.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buzz,
  cue,
  hydrateHapticsOff,
  isHapticsOff,
  playEditionShine,
  playFlip,
  setCardSfxMuted,
  setHapticsOff,
  SFX_CUES,
} from "./card-sfx";
import { setMatchMedia } from "@/test/setup";

// Read off the registry: the hand-listed version fell behind the first time a cue was added.
const CUES = SFX_CUES;

let vibrate: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vibrate = vi.fn();
  Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true });
  setCardSfxMuted(false);
  setHapticsOff(false);
});

afterEach(() => {
  setCardSfxMuted(false);
  setHapticsOff(false);
});

describe("every cue", () => {
  /** No AudioContext, like an old browser; a throwing cue would kill the ceremony's timer chain. */
  it("is silent rather than fatal when there is no audio to be had", () => {
    for (const name of CUES) {
      expect(() => cue(name)).not.toThrow();
    }
  });

  it("stops buzzing when the user has asked for less motion", () => {
    // Reduced motion governs haptics, not sound, or the mute toggle could never give sound back.
    setMatchMedia((q) => q.includes("reduce"));
    for (const name of CUES) cue(name);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("buzzes on the beats that are meant to be felt", () => {
    // Not every cue has a haptic — a riser is a sound, not a tap — but the ones
    // that mark a physical event do.
    for (const name of ["cardLand", "cardFace", "secretImpact"] as const) {
      vibrate.mockClear();
      cue(name);
      expect(vibrate, `${name} should buzz`).toHaveBeenCalled();
    }
  });

  /** The secret is the heaviest buzz, as it is the loudest and brightest. */
  it("hits hardest for the secret", () => {
    const total = (name: (typeof CUES)[number]) => {
      vibrate.mockClear();
      cue(name);
      const arg = vibrate.mock.calls[0][0] as number[];
      return arg.reduce((n, ms) => n + ms, 0);
    };
    expect(total("secretImpact")).toBeGreaterThan(total("cardFace"));
    expect(total("secretImpact")).toBeGreaterThan(total("cardLand"));
  });
});

describe("the mute toggle", () => {
  /** The sound toggle silences chimes next to someone else's phone, not the handset's taps. */
  it("does not take the haptics with it", () => {
    setCardSfxMuted(true);
    cue("secretImpact");
    expect(vibrate).toHaveBeenCalled();
  });

  it("still lets a flip be felt", () => {
    setCardSfxMuted(true);
    playFlip();
    expect(vibrate).toHaveBeenCalled();
  });
});

describe("the edition shine", () => {
  /** The second cue fires with playReveal on every card, so it must never take down the timer
   * chain. */
  it("is a safe no-op with no Web Audio, on every rung and on nonsense", () => {
    for (const edition of ["standard", "bronze", "silver", "gold", "platinum", "legendary", ""]) {
      expect(() => playEditionShine(edition)).not.toThrow();
    }
  });

  it("is silent when the user has muted the app", () => {
    setCardSfxMuted(true);
    expect(() => playEditionShine("platinum")).not.toThrow();
  });
});

describe("the haptics toggle", () => {
  /** Separate from mute: a garden phone should still tap, a pocketed one should do neither. */
  it("stops every cue buzzing", () => {
    setHapticsOff(true);
    for (const name of CUES) cue(name);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("does not take the sound with it", () => {
    // The mirror of the mute test above, and the reason both exist: neither
    // switch may quietly become the other.
    setHapticsOff(true);
    expect(() => cue("secretImpact")).not.toThrow();
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("gates the one haptic that lives outside this file", () => {
    // card-social used to call navigator.vibrate directly, obeying neither switch; now it uses
    // `buzz`.
    buzz([8]);
    expect(vibrate).toHaveBeenCalledWith([8]);
    vibrate.mockClear();
    setHapticsOff(true);
    buzz([8]);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("survives storage being refused, for this page load at least", () => {
    // A locked-down private window throws on setItem. The preference still has
    // to hold in module state, or the toggle looks broken rather than unsaved.
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    setHapticsOff(true);
    expect(isHapticsOff()).toBe(true);
    setItem.mockRestore();
  });

  it("comes back from storage on the next page load", () => {
    setHapticsOff(true);
    // What __root does on mount: module state is rebuilt from the key, because
    // a phone that buzzes once before the setting loads has already ignored it.
    setHapticsOff(false);
    localStorage.setItem("wwbh:haptics-off", "1");
    hydrateHapticsOff();
    expect(isHapticsOff()).toBe(true);
  });
});
