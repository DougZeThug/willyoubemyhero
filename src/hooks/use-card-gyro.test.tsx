import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { useCardGyro } from "./use-card-gyro";
import { hasLiveGyro, isTiltWanted, requestGyroAccess, setTiltWanted } from "@/lib/gyro";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/lib/gyro", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/gyro")>()),
  hasLiveGyro: vi.fn(),
  requestGyroAccess: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(hasLiveGyro).mockResolvedValue(true);
});
afterEach(() => act(() => setTiltWanted(false)));

describe("useCardGyro", () => {
  it("is off, and asks nothing, until somebody wants it", () => {
    const { result } = renderHook(() => useCardGyro());
    expect(result.current.gyro).toBe(false);
    expect(hasLiveGyro).not.toHaveBeenCalled();
    expect(requestGyroAccess).not.toHaveBeenCalled();
  });

  it("restores the preference only where the grant is still live", async () => {
    setTiltWanted(true);
    vi.mocked(hasLiveGyro).mockResolvedValueOnce(false);
    const lapsed = renderHook(() => useCardGyro());
    await act(() => Promise.resolve());
    expect(lapsed.result.current.gyro).toBe(false);

    const live = renderHook(() => useCardGyro());
    await waitFor(() => expect(live.result.current.gyro).toBe(true));
    expect(requestGyroAccess).not.toHaveBeenCalled();
  });

  it("goes off while something else has the screen, and checks again after", async () => {
    setTiltWanted(true);
    const { result, rerender } = renderHook(({ active }) => useCardGyro(active), {
      initialProps: { active: true },
    });
    await waitFor(() => expect(result.current.gyro).toBe(true));
    rerender({ active: false });
    expect(result.current.gyro).toBe(false);
    rerender({ active: true });
    await waitFor(() => expect(result.current.gyro).toBe(true));
  });

  it("asks from the toggle, and remembers the answer both ways", async () => {
    vi.mocked(requestGyroAccess).mockResolvedValue("granted");
    const { result } = renderHook(() => useCardGyro());
    await act(() => result.current.toggle());
    expect(result.current.gyro).toBe(true);
    expect(isTiltWanted()).toBe(true);
    await act(() => result.current.toggle());
    expect(result.current.gyro).toBe(false);
    expect(isTiltWanted()).toBe(false);
    expect(requestGyroAccess).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["denied", "Motion access denied"],
    ["unsupported", "This device has no motion sensor — try it on a phone."],
  ] as const)("says why when the answer is %s", async (access, message) => {
    vi.mocked(requestGyroAccess).mockResolvedValue(access);
    const { result } = renderHook(() => useCardGyro());
    await act(() => result.current.toggle());
    expect(toast.error).toHaveBeenCalledWith(message);
    expect(result.current.gyro).toBe(false);
    expect(isTiltWanted()).toBe(false);
  });
});
