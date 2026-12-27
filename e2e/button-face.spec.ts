// What a button is made of, proved in a browser.
//
// The companion to rarity-glow.spec.ts, and the same argument one layer up: light is
// earned, and a control has not earned any. A gold button is a printed thing with a
// thickness — hard edges, no blur — and only the action a screen is asking for is gold.
// Every size used to bloom at rest, so the Vault lit three buttons and the trade builder
// four, and none of them was the answer to "what now".
//
// Only a real browser can answer this. The faces are custom properties resolved through a
// component-layer cascade where ties break on source order — a class-name assertion would
// prove the markup and nothing about which shadow actually paints.
import { BEEN_BEFORE, expect, LEAGUE_DAY, PLAYERS, test } from "./fixtures";
import type { Locator, Page } from "@playwright/test";

const MEMBER_KEY = "wwbh:member-token";

async function asMember(page: Page) {
  await page.addInitScript(
    ([key, token]) => {
      localStorage.setItem(key, token);
      localStorage.setItem("wwbh:member-name", "Alice Ace");
    },
    [MEMBER_KEY, `m.p-alice.${Date.now() + 60 * 60_000}.signature`] as const,
  );
}

/** Today's pack already torn, stated rather than inherited from the shared fixture. */
const NOTHING_WAITING = {
  claimed: true,
  day: LEAGUE_DAY,
  openedToday: true,
  dealable: true,
  secretsOwned: 1,
  resetsAt: "2026-07-29T04:00:00Z",
};

/** A pack still sealed, which is what puts the dot on the ticket. */
const PACK_WAITING = {
  claimed: true,
  day: LEAGUE_DAY,
  openedToday: false,
  dealable: true,
  secretsOwned: 1,
  resetsAt: "2026-07-29T04:00:00Z",
};

/**
 * Sealed, but with nothing behind the wrapper: no combine running and no secret
 * with art in the catalogue. open_pack deals nothing on such a day and writes no
 * row, so `openedToday` stays false — which the cue used to read as a pack
 * waiting, dot and all, pointing at a screen that says "Nothing to deal today".
 */
const NOTHING_DEALABLE = {
  claimed: true,
  day: LEAGUE_DAY,
  openedToday: false,
  dealable: false,
  secretsOwned: 1,
  resetsAt: "2026-07-29T04:00:00Z",
};

/** A rung standing unclaimed, which is what puts a quiet button under the day's pack. */
const CLAIMABLE = {
  kind: "member",
  current: 3,
  startedOn: "2026-07-26",
  lastOpenedOn: "2026-07-28",
  openedToday: false,
  today: "2026-07-28",
  canClaim: true,
  milestones: [
    { days: 3, label: "Three Days", blurb: "A bonus secret, on the house.", tierFloor: null, earned: true, claimed: false }, // prettier-ignore
  ],
};

const OFFER = {
  id: "00000000-0000-4000-8000-0000000000d1",
  status: "pending",
  proposerId: PLAYERS[1].pid,
  recipientId: PLAYERS[0].pid,
  createdAt: "2026-08-17T10:00:00Z",
  resolvedAt: null,
  complete: true,
  proposerGives: [
    {
      kind: "roster",
      copyId: "00000000-0000-4000-8000-0000000000d2",
      eventParticipantId: PLAYERS[1].ep,
      edition: "gold",
    },
  ],
  recipientGives: [
    {
      kind: "roster",
      copyId: "00000000-0000-4000-8000-0000000000d3",
      eventParticipantId: PLAYERS[0].ep,
      edition: "standard",
    },
  ],
};

/**
 * One box-shadow's layers, split on the commas OUTSIDE a colour function.
 *
 * `oklch(0.85 0.14 205 / 0.4)` carries its own commas in some browsers, so a
 * bare `split(",")` cuts a layer in half.
 */
function shadowLayers(shadow: string): string[] {
  return shadow.split(/,(?![^(]*\))/u);
}

/**
 * How much light a control throws, as the number of shadow layers with a real
 * blur radius.
 *
 * Read each layer's third length — x, y, blur, spread. Counting blurs with one regex
 * over the whole string does not work: `0px 0px 0px 1px` contains `0px 0px 1px` starting
 * one token in, so every hairline would read as a glow.
 */
function glowLayers(shadow: string) {
  return shadowLayers(shadow).filter((layer) => {
    const lengths = layer.replace(/\b[a-z]+\([^)]*\)/gi, "").match(/-?[\d.]+px/g) ?? [];
    return lengths.length >= 3 && parseFloat(lengths[2]) > 0;
  }).length;
}

const shadowOf = (el: Locator) => el.evaluate((node) => getComputedStyle(node).boxShadow);

test.describe("buttons are printed, not lit", () => {
  test("gives gold a thickness and the quiet one a hairline, and blurs neither", async ({
    page,
    server,
  }) => {
    await asMember(page);
    server.set("getPackStatus", NOTHING_WAITING);
    server.set("getMyTradeOffers", { inbox: [OFFER], outbox: [], recent: [] });
    server.set("getStreakStatus", CLAIMABLE);
    await page.goto("/players/trade");

    const gold = page.getByRole("button", { name: "Review trade" });
    await expect(gold).toBeVisible();
    const goldEdge = await shadowOf(gold);
    // The way out beside it is words and nothing else.
    expect(await shadowOf(page.getByRole("button", { name: "Decline" }))).toBe("none");

    await page.goto("/players");
    const quiet = page.getByRole("button", { name: /claim three days/i });
    await expect(quiet).toBeVisible();
    const quietEdge = await shadowOf(quiet);

    expect(glowLayers(goldEdge)).toBe(0);
    expect(glowLayers(quietEdge)).toBe(0);
    // Both stand off the page, and gold further: three hard layers against two.
    expect(shadowLayers(goldEdge)).toHaveLength(3);
    expect(shadowLayers(quietEdge)).toHaveLength(2);
  });

  test("puts one dot on a pack nobody has opened", async ({ page, server }) => {
    await asMember(page);
    server.set("getMyCardStats", BEEN_BEFORE);
    server.set("getPackStatus", PACK_WAITING);
    await page.goto("/players");
    // Scoped to the page: the dock's pack wears the same cue.
    const ticket = page.getByRole("main").getByRole("link", { name: /^open today's pack$/i });
    await expect(ticket).toBeVisible();
    await expect(ticket.getByTestId("pack-waiting-dot")).toBeVisible();
    await expect(page.getByRole("link", { name: /today's pack is unopened/iu })).toBeVisible();
  });

  test("wears no dot on a day with nothing to deal", async ({ page, server }) => {
    await asMember(page);
    server.set("getMyCardStats", BEEN_BEFORE);
    server.set("getPackStatus", NOTHING_DEALABLE);
    await page.goto("/players");

    // Nor a ticket to a pack that is not there.
    const main = page.getByRole("main");
    await expect(main.getByText("No pack today")).toBeVisible();
    await expect(main.getByRole("link", { name: /open .*pack/i })).toHaveCount(0);
    await expect(main.getByTestId("pack-waiting-dot")).toHaveCount(0);
    // And the tab it shares the cue with is quiet too.
    await expect(page.getByRole("link", { name: /today's pack is unopened/iu })).toHaveCount(0);
  });

  test("lays a refused control flat", async ({ page, server }) => {
    // Offline, which is the state every spend button in this app has to survive.
    await asMember(page);
    server.set("getMyCardStats", BEEN_BEFORE);
    server.set("getStreakStatus", CLAIMABLE);
    await page.goto("/players");
    const claim = page.getByRole("button", { name: /claim three days/i });
    await expect(claim).toBeVisible();
    expect(await shadowOf(claim)).not.toBe("none");
    await page.context().setOffline(true);

    await expect(claim).toBeDisabled();
    // Polled, not read once: box-shadow transitions, and a single read lands
    // mid-interpolation on a half-faded hairline rather than on the value the rule
    // actually sets.
    await expect.poll(() => shadowOf(claim)).toBe("none");
  });
});
