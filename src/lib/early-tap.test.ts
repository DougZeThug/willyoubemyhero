import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EARLY_TAP_SCRIPT, takeEarlyTap } from "./early-tap";

const state = window as Window & { __nfEarlyTap?: string | null };

describe("a tap before the app is awake", () => {
  beforeEach(() => {
    document.body.innerHTML = `<button data-early-tap="menu"><i id="icon"></i></button><p id="other"></p>`;
    // The script the page carries in its head, run the way the browser runs it.
    const script = document.createElement("script");
    script.textContent = EARLY_TAP_SCRIPT;
    delete state.__nfEarlyTap;
    window.eval(script.textContent);
  });
  afterEach(() => {
    delete state.__nfEarlyTap;
    document.body.innerHTML = "";
  });

  it("is remembered, from anywhere inside the button, and answered once", () => {
    document.getElementById("icon")!.click();
    expect(takeEarlyTap("menu")).toBe(true);
    expect(takeEarlyTap("menu")).toBe(false);
  });

  it("is not made up from a tap on something else", () => {
    document.getElementById("other")!.click();
    expect(takeEarlyTap("menu")).toBe(false);
  });

  it("stops listening once the app has asked", () => {
    takeEarlyTap("menu");
    document.getElementById("icon")!.click();
    expect(takeEarlyTap("menu")).toBe(false);
  });
});
