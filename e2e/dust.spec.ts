// The dust economy's own screen, and the tab that comes and goes with it.
//
// The tab is the only part of this app's chrome that is conditional, so the two
// states are worth pinning in both directions: a bar that keeps a Shop tab after
// the commissioner switches dust off is a tab leading to "not yet", and a bar
// that never grows one is a screen nobody can reach.
//
// And the one transaction with a dialog in front of it. Selling a secret has no
// last-copy rule in SQL — any copy sells, which is the feature — so the confirm
// is the only thing between a thumb and a vanished mythic, and a browser is the
// only place a real `confirm()` can be exercised.
import { test, expect, BUNDLE, type ServerFnMock } from "./fixtures";
import type { Page } from "@playwright/test";

const MEMBER_KEY = "wwbh:member-token";

/** dust_ledger is keyed on a participant, so the chip needs a claimed one. */
async function asMember(page: Page) {
  await page.addInitScript(([key, token]) => localStorage.setItem(key, token), [
    MEMBER_KEY,
    `m.p-alice.${Date.now() + 60 * 60_000}.signature`,
  ] as const);
}

/** The active event with the commissioner's dust switch thrown. */
function withDust(on: boolean) {
  return { ...BUNDLE.event, dust_enabled: on };
}

test.describe("the dust shop", () => {
  test("has no tab while the commissioner has dust switched off", async ({ page, server }) => {
    // The default fixture event carries no dust_enabled at all, which is the
    // state every other spec in this suite runs in.
    void server;
    await page.goto("/players");
    const nav = page.getByRole("navigation");
    await expect(nav.getByRole("link", { name: /^shop$/i })).toHaveCount(0);
    await expect(nav.getByRole("link")).toHaveCount(5);
  });

  test("grows a tab that reaches the shop once dust is on", async ({ page, server }) => {
    server.set("getActiveEvent", withDust(true));
    await page.goto("/players");
    const nav = page.getByRole("navigation");
    await expect(nav.getByRole("link")).toHaveCount(6);

    await nav.getByRole("link", { name: /^shop$/i }).click();
    await expect(page).toHaveURL(/\/players\/shop$/);
    await expect(page.getByRole("heading", { name: /^dust$/i })).toBeVisible();
  });

  test("the vault's dust chip goes to the same screen", async ({ page, server }) => {
    // The chip renders nothing until a balance is known, and a balance needs a
    // claimed member — so this needs both halves, not just the switch.
    await asMember(page);
    server.set("getActiveEvent", withDust(true));
    server.set("getDustBalance", { balance: 140 });
    await page.goto("/players");

    const chip = page.getByRole("main").getByRole("link", { name: /140 dust/i });
    await expect(chip).toBeVisible();
    await chip.click();
    await expect(page).toHaveURL(/\/players\/shop$/);
  });

  test("the profile carries the balance and the same way through", async ({ page, server }) => {
    // The second place a balance is read out. It is gated on the switch AND on a
    // claimed member for the same reason the vault's chip is: dust nobody can
    // hold, with nowhere to spend it, is a round trip for a chip that will not
    // render.
    await asMember(page);
    server.set("getActiveEvent", withDust(true));
    server.set("getDustBalance", { balance: 140 });
    await page.goto("/you");

    const chip = page.getByRole("main").getByRole("link", { name: /140 dust/i });
    await expect(chip).toBeVisible();
    await chip.click();
    await expect(page).toHaveURL(/\/players\/shop$/);
  });

  test("keeps dust off the profile while the switch is off", async ({ page, server }) => {
    await asMember(page);
    server.set("getDustBalance", { balance: 140 });
    await page.goto("/you");
    await expect(page.getByRole("heading", { name: /^you$/i })).toBeVisible();
    await expect(page.getByRole("main").getByText(/dust/i)).toHaveCount(0);
  });

  test("still answers on a bookmarked URL after dust is switched off", async ({ page, server }) => {
    // The tab disappears but the link somebody saved does not, and a 404 on a
    // screen that worked yesterday reads as a broken app rather than a switch.
    void server;
    await page.goto("/players/shop");
    await expect(page.getByRole("heading", { name: /^dust$/i })).toBeVisible();
    await expect(page.getByText(/has not switched dust on/i)).toBeVisible();
  });

  test("asks an unclaimed visitor for a name before it offers to sell anything", async ({
    page,
    server,
  }) => {
    // dust_ledger is keyed on a participant, so a guest has nothing to spend.
    server.set("getActiveEvent", withDust(true));
    await page.goto("/players/shop");
    await expect(page.getByText(/needs a claimed player/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /buy for/i })).toHaveCount(0);
  });
});

test.describe("selling a secret", () => {
  const PULL = "00000000-0000-4000-8000-0000000000a1";

  /** One legendary on the counter, plus the switch and the claimed member it needs. */
  async function shopWithSecret(
    page: Page,
    server: ServerFnMock,
    over: Record<string, unknown> = {},
  ) {
    await asMember(page);
    server.set("getActiveEvent", withDust(true));
    server.set("getDustBalance", { balance: 0 });
    server.set("getTradeSpares", {
      participantId: "p-alice",
      ownedRoster: [],
      roster: [],
      secrets: [
        {
          pullId: PULL,
          name: "Gary The Grill",
          artUrl: null,
          tier: "legendary",
          lastCopy: false,
          viewerOwns: true,
          ...over,
        },
      ],
      blocked: [],
    });
    // Mutations are never defaulted in fixtures.ts — an undefaulted handler falls
    // through rather than quietly succeeding — so the stub reads here, next to the
    // assertions it feeds.
    server.set("sellSecretCard", {
      ok: true,
      awarded: 120,
      tier: "legendary",
      secretCardId: "sc-gary",
      balance: 120,
    });
    await page.goto("/players/shop");
  }

  test("prices the copy by its own level and banks the dust", async ({ page, server }) => {
    await shopWithSecret(page, server);

    const sell = page.getByRole("button", { name: /sell \+120/i });
    await expect(sell).toBeVisible();
    // The level rides beside the name, so a mythic is never mistaken for a common
    // at the moment somebody decides to part with it.
    await expect(page.getByText("Gary The Grill")).toBeVisible();
    await expect(page.getByText(/^legendary$/i).first()).toBeVisible();

    await sell.click();
    // The response carries the new balance and the panel writes it straight in,
    // so the header moves without a refetch.
    await expect(page.getByText(/you have 120/i)).toBeVisible();
  });

  test("asks before the last copy goes, and keeps it when you say no", async ({ page, server }) => {
    await shopWithSecret(page, server, { lastCopy: true });

    // Playwright auto-dismisses dialogs unless a handler says otherwise, so
    // "dismiss" is the default — assert on the message rather than on the absence
    // of one, or this passes for the wrong reason.
    let asked = "";
    page.on("dialog", (d) => {
      asked = d.message();
      void d.dismiss();
    });

    await expect(page.getByText(/last copy/i)).toBeVisible();
    await page.getByRole("button", { name: /sell \+120/i }).click();

    await expect.poll(() => asked).toMatch(/only gary the grill/i);
    // Dismissed, so nothing was sold and the balance never moved.
    expect(server.calls.filter((c) => c.includes("sellSecretCard"))).toHaveLength(0);
    await expect(page.getByText(/you have 0/i)).toBeVisible();
  });

  test("goes through once the last copy is confirmed", async ({ page, server }) => {
    await shopWithSecret(page, server, { lastCopy: true });
    page.on("dialog", (d) => void d.accept());

    await page.getByRole("button", { name: /sell \+120/i }).click();

    await expect(page.getByText(/you have 120/i)).toBeVisible();
  });

  test("prints the ladder beside the mill's, so the two are read together", async ({
    page,
    server,
  }) => {
    // The flat "a duplicate secret pays 25" line is gone — nothing is credited on
    // a pull any more — and what replaced it is a second column of five rungs.
    await shopWithSecret(page, server);
    const where = page.locator("section", { hasText: /where dust comes from/i }).last();
    await expect(where).not.toContainText(/duplicate secret pays/i);
    // The rules that matter are on the page with no tap; the table is behind a disclosure.
    await expect(page.getByText(/you always keep one/i)).toBeVisible();
    await expect(page.getByText(/includes your only copy/i)).toBeVisible();
    await expect(page.getByText(/it can go down/i)).toBeVisible();
    await where.getByText(/where dust comes from/i).click();
    for (const rung of ["Mythic", "Legendary", "Epic", "Rare", "Common"]) {
      await expect(where.getByText(rung, { exact: true })).toBeVisible();
    }
  });
});

test.describe("the marketplace", () => {
  const LISTING = "listing-1";

  /** The shelf, with one roster card on it that somebody else put up. */
  async function shelf(page: Page, server: ServerFnMock, over: Record<string, unknown> = {}) {
    await asMember(page);
    server.set("getActiveEvent", withDust(true));
    server.set("getDustBalance", { balance: 500 });
    server.set("getMarketListings", {
      listings: [
        {
          id: LISTING,
          sellerId: "p-bob",
          price: 120,
          createdAt: "2026-08-30T00:00:00Z",
          item: { kind: "roster", eventParticipantId: BUNDLE.participants[0]!.id, edition: "gold" },
          ...over,
        },
      ],
      // Null, or SiteNav opens a realtime websocket to the live Supabase URL —
      // the one thing these stubs exist to prevent.
      nudgeTopic: null,
    });
    await page.goto("/players/shop");
  }

  test("shows what other people have put up, with the seller and the price", async ({
    page,
    server,
  }) => {
    await shelf(page, server);
    const market = page.locator("section", { hasText: /the market/i }).first();
    await expect(market.getByRole("button", { name: /buy · 120/i })).toBeVisible();
  });

  test("says the price rather than offering a button you cannot press", async ({
    page,
    server,
  }) => {
    // Being told the number you cannot meet is more use than a toast that says
    // no, and the RPC would refuse it anyway.
    await asMember(page);
    server.set("getActiveEvent", withDust(true));
    server.set("getDustBalance", { balance: 10 });
    server.set("getMarketListings", {
      listings: [
        {
          id: LISTING,
          sellerId: "p-bob",
          price: 120,
          createdAt: "2026-08-30T00:00:00Z",
          item: { kind: "roster", eventParticipantId: BUNDLE.participants[0]!.id, edition: "gold" },
        },
      ],
      nudgeTopic: null,
    });
    await page.goto("/players/shop");

    const market = page.locator("section", { hasText: /the market/i }).first();
    await expect(market.getByRole("button", { name: /^need 120$/i })).toBeDisabled();
  });

  test("never names a secret the viewer has not pulled", async ({ page, server }) => {
    // The rule the browse adds on top of the trade screen's. A listing is not a
    // completed trade, and every unowned secret in the league could be on the
    // shelf at once — so a name-bearing browse would be the catalogue
    // enumeration secret_cards is server-only to prevent. The server withholds
    // it; this is the screen agreeing.
    await shelf(page, server, {
      item: { kind: "secret", name: "Secret card", artUrl: null, tier: "mythic", concealed: true },
    });
    const market = page.locator("section", { hasText: /the market/i }).first();
    await expect(market.getByText(/not yours yet/i)).toBeVisible();
    await expect(market).not.toContainText(/gary the grill/i);
  });

  test("tells a seller their card sold, which nothing else on the app does", async ({
    page,
    server,
  }) => {
    // A sale writes no row into the trade feed, so the settled half of a stall is
    // the ONLY place it is ever visible.
    await asMember(page);
    server.set("getActiveEvent", withDust(true));
    server.set("getDustBalance", { balance: 120 });
    server.set("getMyStall", {
      active: [],
      recent: [
        {
          id: LISTING,
          sellerId: "p-alice",
          price: 120,
          createdAt: "2026-08-30T00:00:00Z",
          item: { kind: "roster", eventParticipantId: BUNDLE.participants[0]!.id, edition: "gold" },
          status: "sold",
          buyerId: "p-bob",
          resolvedAt: "2026-08-30T01:00:00Z",
        },
      ],
    });
    await page.goto("/players/shop");

    const stall = page.locator("section", { hasText: /your stall/i }).first();
    await expect(stall.getByText(/^sold$/i)).toBeVisible();
  });

  test("keeps the shelf off the screen while the commissioner has dust off", async ({
    page,
    server,
  }) => {
    // The tab disappears with the switch, but a bookmark does not — and the
    // market must not be the thing that leaks through it.
    await asMember(page);
    server.set("getActiveEvent", withDust(false));
    await page.goto("/players/shop");
    await expect(page.getByText(/has not switched dust on yet/i)).toBeVisible();
    // By HEADING rather than by section text: the stall's own copy while dust is
    // off says "the market is shut", so a hasText filter matches the very section
    // it is meant to prove absent.
    await expect(page.getByRole("heading", { name: /^the market$/i })).toHaveCount(0);
    // And nothing on the shelf means nothing to rescue, so no stall either.
    await expect(page.getByRole("heading", { name: /^your stall$/i })).toHaveCount(0);
  });

  test("still lets a seller take a card back down after dust is switched off", async ({
    page,
    server,
  }) => {
    // cancel_market_listing is the one RPC in the feature deliberately built with
    // no dust_enabled() gate, so a commissioner flipping the switch mid-party
    // cannot strand somebody's cards on a shelf they can no longer reach. This is
    // the screen honouring that: the stall survives the switch even though the
    // market and the listing flow do not.
    await asMember(page);
    server.set("getActiveEvent", withDust(false));
    server.set("getMyStall", {
      active: [
        {
          id: LISTING,
          sellerId: "p-alice",
          price: 120,
          createdAt: "2026-08-30T00:00:00Z",
          item: { kind: "roster", eventParticipantId: BUNDLE.participants[0]!.id, edition: "gold" },
          status: "active",
          buyerId: null,
          resolvedAt: null,
        },
      ],
      recent: [],
    });
    await page.goto("/players/shop");

    await expect(page.getByRole("heading", { name: /^your stall$/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /take down/i })).toBeVisible();
    // The two things that would only answer `disabled` are gone.
    await expect(page.getByRole("heading", { name: /^the market$/i })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /list a card/i })).toHaveCount(0);
  });
});
