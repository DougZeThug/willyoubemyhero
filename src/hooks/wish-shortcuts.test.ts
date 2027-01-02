import { it, expect, vi } from "vitest";
import { shortcut } from "./wish-shortcuts";

it("batches visible rows in order within one session and ignores abandoned controls", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce([{ key: "wish", label: "Art", saved: true }, null])
    .mockResolvedValueOnce([null]);
  const session = { id: 1, request };
  const signal = new AbortController().signal;
  const gone = new AbortController();
  const row = shortcut(session, "scope", { collection: "art" }, signal);
  const closed = shortcut(session, "scope", { collection: "gone" }, gone.signal);
  const second = shortcut(session, "scope", { offer: "offer", pull: "pull" }, signal);
  const other = shortcut({ ...session, id: 2 }, "scope", { collection: "art" }, signal);
  gone.abort();
  expect(await Promise.all([row, closed, second, other])).toEqual([
    { key: "wish", label: "Art", saved: true },
    null,
    null,
    null,
  ]);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenNthCalledWith(1, {
    action: "shortcuts",
    scope: "scope",
    targets: [{ collection: "art" }, { offer: "offer", pull: "pull" }],
  });
});
