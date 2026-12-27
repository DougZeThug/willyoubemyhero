// How long a sheet may hold somebody while a purchase is in the air.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useOverdue } from "./use-overdue";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("lets go after six seconds, and starts again with the next wait", () => {
  const { result, rerender } = renderHook(({ on }) => useOverdue(on), {
    initialProps: { on: true },
  });
  act(() => vi.advanceTimersByTime(5900));
  expect(result.current).toBe(false);
  act(() => vi.advanceTimersByTime(200));
  expect(result.current).toBe(true);
  rerender({ on: false });
  expect(result.current).toBe(false);
  rerender({ on: true });
  expect(result.current).toBe(false);
});
