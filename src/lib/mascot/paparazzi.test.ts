import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { callPaparazzi, standBy } from "./paparazzi";
import { FLASH_AT } from "./stages";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function heldFor(): Promise<number> {
  const start = Date.now();
  let over = -1;
  void callPaparazzi().then(() => (over = Date.now() - start));
  await vi.advanceTimersByTimeAsync(0);
  for (let ms = 0; over < 0 && ms < 5000; ms += 10) await vi.advanceTimersByTimeAsync(10);
  return over;
}

it("holds a share back for nobody when there is no photographer, or he isn't coming", async () => {
  expect(await heldFor()).toBe(0);
  const off = standBy(() => false);
  expect(await heldFor()).toBe(0);
  off();
});

it("keeps the share sheet off him until the flash has gone, and half a second at most", async () => {
  const appear = vi.fn(() => true);
  const off = standBy(appear);
  const held = await heldFor();
  expect(appear).toHaveBeenCalledOnce();
  expect(held).toBeGreaterThan(FLASH_AT * 1000);
  expect(held).toBeLessThanOrEqual(510);
  off();
  expect(await heldFor()).toBe(0);
});

it("leaves the next photographer standing when the last one goes", async () => {
  const off = standBy(() => false);
  const next = vi.fn(() => true);
  const offNext = standBy(next);
  off();
  await heldFor();
  expect(next).toHaveBeenCalledOnce();
  offNext();
});
