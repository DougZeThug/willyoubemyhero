import { expect, it } from "vitest";
import { betweenActs, idleAct } from "./habits";

const CHANCES = Array.from({ length: 1000 }, (_, i) => i / 1000);

it("mostly blinks, and sees to his crown about once in ten", () => {
  const share = (clip: string) => CHANCES.filter((c) => idleAct(c) === clip).length / 1000;
  expect(share("blink")).toBeGreaterThan(0.6);
  expect(share("tidy")).toBeCloseTo(0.1, 1);
  expect(share("blink") + share("doubleBlink") + share("tidy")).toBeCloseTo(1);
});

it("keeps still for several seconds between two, and not the same several", () => {
  const waits = CHANCES.map(betweenActs);
  expect(Math.min(...waits)).toBeGreaterThanOrEqual(6000);
  expect(new Set(waits).size).toBe(1000);
});
