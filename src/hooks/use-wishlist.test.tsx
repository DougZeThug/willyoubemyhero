import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { clearMemberToken, setMemberToken } from "@/lib/member-token";
import { createQueryWrapper } from "@/test/query";
import { useWishlist } from "./use-wishlist";

const { write, read } = vi.hoisted(() => ({ write: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/wishlist.functions", () => ({ wishlistRequest: write, getWishlistState: read }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("./use-account", () => ({ useAuthUser: () => ({ user: null, loading: false }) }));

afterEach(() => {
  vi.restoreAllMocks();
  act(() => clearMemberToken());
});

it("discards a previous member’s confirmation if the pass changes during refresh", async () => {
  const { wrapper, client } = createQueryWrapper();
  const signIn = (person: string) =>
    setMemberToken(`m.${person}.${Date.now() + 3600000}.signed`, person);
  signIn("first");
  read.mockResolvedValueOnce({ scope: "original" }).mockResolvedValue(null);
  write.mockResolvedValue({ scope: "original" });
  const { result } = renderHook(() => useWishlist(), { wrapper });
  await waitFor(() => expect(result.current.state?.scope).toBe("original"));
  vi.spyOn(client, "invalidateQueries").mockImplementationOnce(() => {
    act(() => signIn("second"));
    return Promise.resolve();
  });
  await expect(result.current.request({ action: "private", scope: "original" })).rejects.toThrow(
    "Session changed",
  );
  expect(write).toHaveBeenCalledOnce();
  expect(result.current.state).toBeNull();
});
