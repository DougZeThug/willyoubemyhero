// Selling off the pack screen: a secret by its dealt pull, a roster card by a copy at the priced
// finish, refusals as lines, and the dust shop's invalidations keyed on the actor.
import { dustBalanceKey, mySecretsKey, packStatusKey, tradeSparesKey } from "@/lib/query-keys";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { createQueryWrapper } from "@/test/query";
import type { PackRosterSlot, PackSecretSlot } from "@/lib/pack";

const fns = vi.hoisted(() => ({
  mill: vi.fn(),
  sell: vi.fn(),
  spares: vi.fn(),
}));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@/lib/dust.functions", () => ({
  millCardCopy: fns.mill,
  sellSecretCard: fns.sell,
}));
vi.mock("@/lib/trades.functions", () => ({ getTradeSpares: fns.spares }));

import { usePackSell } from "./use-pack-sell";

const ME = "me-1";
const ACTOR = `m:${ME}`;
const EVENT = "ev-1";
const DAY = "2026-12-31";

const rosterSlot: PackRosterSlot = {
  kind: "roster",
  id: "ep-1",
  edition: "gold",
  heldBefore: 1,
  editionBefore: "standard",
};
const secretSlot = (over: Partial<PackSecretSlot> = {}): PackSecretSlot => ({
  kind: "secret",
  id: "sec-1",
  pullId: "pull-today",
  card: { tier: "rare" } as never,
  duplicate: true,
  tierBefore: "common",
  completedCollection: null,
  ...over,
});

const spare = (copyId: string, edition: string, over: Record<string, unknown> = {}) => ({
  copyId,
  eventParticipantId: "ep-1",
  edition,
  assertedBy: "server",
  viewerOwns: true,
  ...over,
});

/** What the question said. The hook hands it on and has no opinion about it. */
const AGREED = { finish: "gold", pays: 40, keeps: ["standard"] };
type Head<All extends unknown[]> = All extends [infer A, infer B, infer C, ...unknown[]]
  ? [A, B, C]
  : never;

function mount(participantId: string | null = ME) {
  const { wrapper, client } = createQueryWrapper();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const { result } = renderHook(() => usePackSell(ACTOR, participantId, EVENT), { wrapper });
  const keys = () => invalidate.mock.calls.map(([f]) => JSON.stringify(f?.queryKey));
  type Sell = typeof result.current;
  const sell = (
    ...[slot, edition, day, other]: [...Head<Parameters<Sell>>, Parameters<Sell>[4]?]
  ) => result.current(slot, edition, day, AGREED, other);
  return { sell, client, keys };
}

beforeEach(() => {
  fns.mill.mockReset();
  fns.sell.mockReset();
  fns.spares.mockReset();
});

describe("a secret", () => {
  it("sells the very pull the pack dealt", async () => {
    fns.sell.mockResolvedValue({ ok: true, awarded: 60, balance: 160 });
    const { sell, client, keys } = mount();

    await expect(sell(secretSlot(), null, DAY)).resolves.toEqual({ ok: true, awarded: 60 });
    expect(fns.sell).toHaveBeenCalledWith({ data: { secretPullId: "pull-today", agreed: AGREED } });
    expect(client.getQueryData(dustBalanceKey(ME))).toEqual({ balance: 160 });
    expect(keys()).toContain(JSON.stringify(mySecretsKey(ACTOR)));
    expect(keys()).toContain(JSON.stringify(packStatusKey(ACTOR)));
    expect(keys()).toContain(JSON.stringify(tradeSparesKey(ME)));
    expect(keys()).toContain(JSON.stringify(["dust-spares", ME]));
  });

  it("says a copy that already left is gone, and looks again at what is held", async () => {
    // The pack replays all day, so a secret sold an hour ago is still on it.
    fns.sell.mockResolvedValue({ ok: false, reason: "not_yours" });
    const { sell, client, keys } = mount();

    await expect(sell(secretSlot(), null, DAY)).resolves.toEqual({
      ok: false,
      message: "Already gone — it left your vault",
    });
    expect(client.getQueryData(dustBalanceKey(ME))).toBeUndefined();
    // The receipt had it for sale, so what the receipt goes by is out of date. Nothing was paid.
    expect(keys()).toContain(JSON.stringify(tradeSparesKey(ME)));
    expect(keys()).not.toContain(JSON.stringify(packStatusKey(ACTOR)));
  });

  it("says that nothing was sold when the terms were no longer true, and reads them again", async () => {
    // Another phone was quicker, and only the server saw it. The question goes on with new terms.
    fns.sell.mockResolvedValue({ ok: false, reason: "changed" });
    const { sell, client, keys } = mount();
    await expect(sell(secretSlot(), null, DAY)).resolves.toEqual({
      ok: false,
      message: "Not sold. Your copies just changed",
    });
    expect(client.getQueryData(dustBalanceKey(ME))).toBeUndefined();
    expect(keys()).toContain(JSON.stringify(tradeSparesKey(ME)));
  });

  it("names an older server's same-day refusal rather than saying try again", async () => {
    // Only a server from before 20260930120000 answers this, and "Couldn't sell
    // it — try again" invites a retry that cannot work until tomorrow.
    fns.sell.mockResolvedValue({ ok: false, reason: "too_fresh" });
    const { sell } = mount();

    await expect(sell(secretSlot(), null, DAY)).resolves.toEqual({
      ok: false,
      message: "Today's pull can be dusted from tomorrow",
    });
  });

  it("sells nothing for a slot with no pull to sell", async () => {
    const { sell } = mount();
    const res = await sell(secretSlot({ pullId: undefined }), null, DAY);
    expect(res.ok).toBe(false);
    expect(fns.sell).not.toHaveBeenCalled();
  });
});

describe("a roster card", () => {
  it("burns the copy today's pack minted, and no other", async () => {
    fns.spares.mockResolvedValue({
      ownedRoster: [
        spare("c-old-gold", "gold"),
        spare("c-gold", "gold", { pulledOn: DAY }),
        spare("c-standard", "standard"),
      ],
    });
    fns.mill.mockResolvedValue({ ok: true, awarded: 40, balance: 90 });
    const { sell, client } = mount();

    await expect(sell(rosterSlot, "gold", DAY)).resolves.toEqual({
      ok: true,
      awarded: 40,
      remaining: 2,
    });
    expect(fns.spares).toHaveBeenCalledWith({ data: { participantId: ME } });
    expect(fns.mill).toHaveBeenCalledWith({ data: { cardCopyId: "c-gold", agreed: AGREED } });
    expect(client.getQueryData(dustBalanceKey(ME))).toEqual({ balance: 90 });
  });

  it("reports what the vault holds after the sale, counted at the tap", async () => {
    // The pack was dealt as "you'll have 3", and an old copy has since been traded
    // away. The receipt quotes the list read for this sale, not the deal's count.
    fns.mill.mockResolvedValue({ ok: true, awarded: 40, balance: 90 });
    fns.spares.mockResolvedValueOnce({
      ownedRoster: [
        spare("c-1", "standard"),
        spare("c-2", "standard"),
        spare("c-gold", "gold", { pulledOn: DAY }),
      ],
    });
    const first = await mount().sell(rosterSlot, "gold", DAY);
    expect(first).toMatchObject({ ok: true, remaining: 2 });

    fns.spares.mockResolvedValueOnce({
      ownedRoster: [spare("c-2", "standard"), spare("c-gold", "gold", { pulledOn: DAY })],
    });
    const second = await mount().sell(rosterSlot, "gold", DAY);
    expect(second).toMatchObject({ ok: true, remaining: 1 });
  });

  it("does not count another card's copies as this one's", async () => {
    fns.mill.mockResolvedValue({ ok: true, awarded: 40, balance: 90 });
    fns.spares.mockResolvedValue({
      ownedRoster: [
        spare("c-gold", "gold", { pulledOn: DAY }),
        spare("c-other", "gold", { eventParticipantId: "ep-2" }),
      ],
    });
    const res = await mount().sell(rosterSlot, "gold", DAY);
    expect(res).toMatchObject({ ok: true, remaining: 0 });
  });

  it("says today's copy is gone rather than burn an older one at the same finish", async () => {
    // After a reload the receipt is gone; selling another gold would let each reload sell one more.
    fns.spares.mockResolvedValue({ ownedRoster: [spare("c-old-gold", "gold"), spare("c-std", "standard")] }); // prettier-ignore
    const { sell } = mount();

    const res = await sell(rosterSlot, "gold", DAY);
    expect(res).toEqual({ ok: false, message: "Already gone — it left your vault" });
    expect(fns.mill).not.toHaveBeenCalled();
  });

  it("sells yesterday's pull off yesterday's receipt, and never the copy dealt since", async () => {
    // Opened at 11:58, still up at midnight, and a second phone has opened the next one.
    fns.spares.mockResolvedValue({ ownedRoster: [spare("c-new", "gold", { pulledOn: "2027-01-01", pulledToday: true }), spare("c-gold", "gold", { pulledOn: DAY })] }); // prettier-ignore
    fns.mill.mockResolvedValue({ ok: true, awarded: 40, balance: 90 });
    await mount().sell(rosterSlot, "gold", DAY);
    expect(fns.mill).toHaveBeenCalledWith({ data: { cardCopyId: "c-gold", agreed: AGREED } });
  });

  it("tells a member their last copy is their last, not that it is gone", async () => {
    // A single copy is only in `ownedRoster`; searching `roster` called it gone. The RPC owns the
    // rule.
    fns.spares.mockResolvedValue({
      roster: [],
      ownedRoster: [spare("c-gold", "gold", { pulledOn: DAY })],
    });
    fns.mill.mockResolvedValue({ ok: false, reason: "last_copy" });
    const { sell } = mount();

    await expect(sell(rosterSlot, "gold", DAY)).resolves.toEqual({
      ok: false,
      message: "That's your last one",
    });
    expect(fns.mill).toHaveBeenCalledWith({ data: { cardCopyId: "c-gold", agreed: AGREED } });
  });

  it("refuses today's copy once its finish has been re-rolled", async () => {
    // The button still quotes gold; the copy is a silver now.
    fns.spares.mockResolvedValue({ ownedRoster: [spare("c-today", "silver", { pulledOn: DAY })] }); // prettier-ignore
    const { sell } = mount();

    const res = await sell(rosterSlot, "gold", DAY);
    expect(res.ok).toBe(false);
    expect(fns.mill).not.toHaveBeenCalled();
  });

  it("turns a failed request into a line to show, not a throw", async () => {
    fns.spares.mockRejectedValue(new Error("offline"));
    const { sell } = mount();
    await expect(sell(rosterSlot, "gold", DAY)).resolves.toEqual({
      ok: false,
      message: "Couldn't sell it — try again",
    });
  });
});

describe("another copy of the card, chosen by name", () => {
  const older = { id: "c-old", finish: "Silver", value: 20 };
  const hold = (over: Record<string, unknown> = {}, edition = "silver") =>
    fns.spares.mockResolvedValue({ ownedRoster: [spare("c-today", "gold", { pulledOn: DAY }), spare("c-old", edition, over)] }); // prettier-ignore

  it("sells that secret and not the one the pack dealt", async () => {
    fns.sell.mockResolvedValue({ ok: true, awarded: 15, balance: 25 });
    const { sell } = mount();
    const res = await sell(secretSlot(), null, DAY, {
      id: "pull-old",
      finish: "Common",
      value: 15,
    });
    expect(res).toEqual({ ok: true, awarded: 15 });
    expect(fns.sell).toHaveBeenCalledExactlyOnceWith({
      data: { secretPullId: "pull-old", agreed: AGREED },
    });
  });

  it("burns that player card and not the one the pack dealt", async () => {
    hold();
    fns.mill.mockResolvedValue({ ok: true, awarded: 5, balance: 25 });
    const { sell } = mount();
    await expect(sell(rosterSlot, "gold", DAY, older)).resolves.toMatchObject({ ok: true });
    expect(fns.mill).toHaveBeenCalledExactlyOnceWith({
      data: { cardCopyId: "c-old", agreed: AGREED },
    });
  });

  it.each<[string, () => void]>([
    ["has another finish by now", () => hold({}, "standard")],
    ["pays something else by now", () => hold({ assertedBy: "client" })],
    ["has gone, and never the other one instead", () => fns.spares.mockResolvedValue({ ownedRoster: [spare("c-today", "gold", { pulledOn: DAY })] })], // prettier-ignore
  ])("sells nothing when it %s", async (_, set) => {
    set();
    const { sell } = mount();
    const res = await sell(rosterSlot, "gold", DAY, older);
    expect(res.ok).toBe(false);
    expect(fns.mill).not.toHaveBeenCalled();
  });
});

it("sells nothing for somebody who is not a member", async () => {
  const { sell } = mount(null);
  const res = await sell(secretSlot(), null, DAY);
  expect(res.ok).toBe(false);
  expect(fns.sell).not.toHaveBeenCalled();
});
