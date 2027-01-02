import { it, vi, expect } from "vitest";
import {
  dispatchWishlist,
  inWindow,
  update,
  type Lease,
  type Proof,
} from "./wishlist-delivery.server";
const now = Date.parse("2026-03-08T13:00:00Z");
const job: Lease = {
  actor: "one",
  installation: "a",
  session: "new",
  consent: "current",
  project: "test",
  id: "queue",
  lease: "lease",
  day: "2026-03-08",
  started: now - 900000,
  expires: now + 86400000,
};
const proof: Proof = {
  ...job,
  active: true,
  count: 1,
  category: "wishlist",
  until: now + 3600000,
  destination: update.destination,
};
it("uses local quiet hours across DST and never carries a capped digest forward", () => {
  expect(inWindow(job, now)).toBe(true);
  expect(inWindow({ ...job, started: now - 3600000 }, now - 1)).toBe(false);
  expect(inWindow(job, now + 12 * 3600000)).toBe(false);
  expect(inWindow(job, now + 86400000)).toBe(false);
  expect(inWindow({ ...job, started: now - 1 }, now)).toBe(false);
});
it("isolates devices, accounts and pull consent, stops before ambiguous sends can repeat", async () => {
  const deliver = vi.fn().mockRejectedValue(new Error());
  const consume = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
  const run = (p: Proof, enabled = true) =>
    dispatchWishlist(
      job,
      { consume, deliver, verify: () => Promise.resolve(p) },
      () => enabled,
      () => now,
    );
  for (const invalid of [
    { actor: "two" },
    { installation: "b" },
    { consent: "old" },
    { session: "old" },
    { category: "pull" as const },
    { project: "wrong" },
    { count: 2 },
    { until: now },
    { until: NaN },
    { until: Infinity },
    { destination: "/you" },
    { active: false },
  ]) {
    expect(await run({ ...proof, ...invalid })).toBe("unverified");
  }
  expect(await run(proof, false)).toBe("paused");
  expect(consume).not.toHaveBeenCalled();
  expect(await run(proof)).toBe("unknown");
  expect(await run(proof)).toBe("cancelled");
  expect(deliver).toHaveBeenCalledExactlyOnceWith("a", update);
});
it("honors the delivery switch changing during lease consumption", async () => {
  let on = true;
  const deliver = vi.fn();
  expect(
    await dispatchWishlist(
      job,
      {
        deliver,
        verify: () => Promise.resolve(proof),
        consume: () => {
          on = false;
          return Promise.resolve(true);
        },
      },
      () => on,
      () => now,
    ),
  ).toBe("cancelled");
  expect(deliver).not.toHaveBeenCalled();
});
