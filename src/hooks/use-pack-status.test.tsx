// A pack that opens at a set time opens by itself, on a phone lying on a table.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { createQueryWrapper } from "@/test/query";
import { usePackStatus } from "./use-pack-status";

const getPackStatus = vi.fn();
vi.mock("@/lib/pack.functions", () => ({ getPackStatus: () => getPackStatus() }));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: (fn: unknown) => fn,
}));

const OPENS = "2027-01-01T05:01:00Z";
const shut = { claimed: true, day: "2027-01-01", dealable: false, opensAt: OPENS };
const open = { claimed: true, day: "2027-01-01", dealable: true, opensAt: null };

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2027-01-01T05:00:20Z") });
  getPackStatus.mockReset();
});
afterEach(() => vi.useRealTimers());

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("usePackStatus", () => {
  it("asks again just after the pack opens, and then leaves it", async () => {
    getPackStatus.mockResolvedValueOnce(shut).mockResolvedValue(open);
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(() => usePackStatus("m:me"), { wrapper });
    await pass(0);
    expect(result.current.data).toEqual(shut);
    await pass(39_000);
    expect(getPackStatus).toHaveBeenCalledTimes(1);
    await pass(3_000);
    expect(result.current.data).toEqual(open);
    await pass(600_000);
    expect(getPackStatus).toHaveBeenCalledTimes(2);
  });

  // Five minutes behind, it would come back for the pack at 12:06.
  it("is not late on a phone whose clock runs behind", async () => {
    vi.setSystemTime(Date.parse("2027-01-01T04:55:00Z"));
    getPackStatus.mockResolvedValueOnce(shut).mockResolvedValue(open);
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(() => usePackStatus("m:me"), { wrapper });
    await pass(0);
    await pass(61_000);
    expect(result.current.data).toEqual(open);
  });

  // The card it promises can be added at any time of the day, by somebody else.
  it("looks in once a minute on a pack nobody can say the time of", async () => {
    getPackStatus.mockResolvedValue({ ...shut, held: true, opensAt: null });
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(() => usePackStatus("m:me"), { wrapper });
    await pass(0);
    await pass(61_000);
    expect(getPackStatus).toHaveBeenCalledTimes(2);
    getPackStatus.mockResolvedValue({ ...open, held: false });
    await pass(60_000);
    expect(result.current.data).toMatchObject({ dealable: true });
    await pass(600_000);
    expect(getPackStatus).toHaveBeenCalledTimes(3);
  });

  // A clock that runs ahead asks too early and gets the same no again.
  it("keeps asking, once a second, while the server still says no", async () => {
    vi.setSystemTime(Date.parse("2027-01-01T05:01:30Z"));
    getPackStatus.mockResolvedValue(shut);
    const { wrapper } = createQueryWrapper();
    renderHook(() => usePackStatus("m:me"), { wrapper });
    await pass(3_500);
    expect(getPackStatus.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(getPackStatus.mock.calls.length).toBeLessThanOrEqual(5);
  });
});
