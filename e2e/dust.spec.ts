// The dust economy's own screen, and the tab that comes and goes with it.
//
// The tab is the only part of this app's chrome that is conditional, so the two
// states are worth pinning in both directions: a bar that keeps a Market tab after
// the commissioner switches dust off is a tab leading to "not yet", and a bar
// that never grows one is a screen nobody can reach.
//
// And the step in front of every one of them. Selling a secret has no last-copy rule
// in SQL — any copy sells, which is the feature — so the terms on that step are the
// only thing between a thumb and a vanished mythic.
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

test.describe("the market's tab", () => {
  test("has no tab while the commissioner has dust switched off", async ({ page, server }) => {
    // The default fixture event carries no dust_enabled at all, which is the
    // state every other spec in this suite runs in.
    void server;
    await page.goto("/players");
    const nav = page.getByRole("navigation");
    await expect(nav.getByRole("link", { name: /^market$/i })).toHaveCount(0);
    await expect(nav.getByRole("link")).toHaveCount(4);
  });

  test("grows a tab that reaches the market once dust is on", async ({ page, server }) => {
    server.set("getActiveEvent", withDust(true));
    await page.goto("/players");
    const nav = page.getByRole("navigation");
    await expect(nav.getByRole("link")).toHaveCount(5);

    await nav.getByRole("link", { name: /^market$/i }).click();
    await expect(page).toHaveURL(/\/players\/shop$/);
    await expect(page.getByRole("heading", { name: "Market", level: 1 })).toBeVisible();
  });

  test("the balance in the header goes to the same screen", async ({ page, server }) => {
    // The chip renders nothing until a balance is known, and a balance needs a
    // claimed member — so this needs both halves, not just the switch.
    await asMember(page);
    server.set("getActiveEvent", withDust(true));
    server.set("getDustBalance", { balance: 140 });
    await page.goto("/players");

    const chip = page.getByRole("banner").getByRole("link", { name: /140 dust/i });
    await expect(chip).toBeVisible();
    await chip.click();
    await expect(page).toHaveURL(/\/players\/shop$/);
  });

  test("the profile carries the balance and the same way through", async ({ page, server }) => {
    // The second place a balance is read out. It is gated on the switch AND on a
    // claimed member for the same reason the header's chip is: dust nobody can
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
    await expect(page.getByRole("region", { name: "Milestones" })).toBeVisible();
    await expect(page.getByText(/dust/i)).toHaveCount(0);
  });

  test("still answers on a bookmarked URL after dust is switched off", async ({ page, server }) => {
    // The tab disappears but the link somebody saved does not, and a 404 on a
    // screen that worked yesterday reads as a broken app rather than a switch.
    void server;
    await page.goto("/players/shop");
    await expect(page.getByRole("heading", { name: "Market", level: 1 })).toBeVisible();
    await expect(page.getByText(/has not switched dust on/i)).toBeVisible();
  });

  test("asks an unclaimed visitor for a name before it offers to sell anything", async ({
    page,
    server,
  }) => {
    // dust_ledger is keyed on a participant, so a guest has nothing to spend.
    server.set("getActiveEvent", withDust(true));
    await page.goto("/players/shop");
    await expect(page.getByRole("heading", { name: "Sell spare cards for Dust" })).toBeVisible();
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
    await page.getByRole("button", { name: "Dust desk", exact: true }).click();
  }

  /** The counter, the copy, and the terms it would go on. */
  async function openTerms(page: Page, { lastCopy = false } = {}) {
    await page.getByRole("button", { name: /^sell a secret/i }).click();
    const counter = page.getByRole("dialog", { name: "Sell a secret" });
    const row = counter.getByRole("button", { name: /gary the grill/i });
    if (lastCopy) {
      // A last copy stands behind its own button, never among the spares.
      const include = counter.getByRole("button", { name: /include last copies/i });
      await expect(include).toBeVisible();
      await expect(row).toHaveCount(0);
      await include.click();
    }
    await expect(row).toContainText("+120");
    await row.click();
    await expect(counter.getByText("Dust balance")).toBeVisible();
    return counter;
  }

  test("prices the copy by its own level and banks the dust", async ({ page, server }) => {
    await shopWithSecret(page, server);

    const terms = await openTerms(page);
    // The level rides beside the name, so a mythic is never mistaken for a common
    // at the moment somebody decides to part with it.
    await expect(terms.getByText("Gary The Grill")).toBeVisible();
    await expect(terms.getByText(/^legendary$/i).first()).toBeVisible();
    await expect(terms.getByText("0 → 120")).toBeVisible();

    await terms.getByRole("button", { name: "Sell for 120 dust" }).click();
    // The response carries the new balance and the panel writes it straight in,
    // so it moves without a refetch.
    await expect(page.getByText(/you have 120/i)).toBeVisible();
  });

  test("says a last copy is one, and keeps it when you change your mind", async ({
    page,
    server,
  }) => {
    await shopWithSecret(page, server, { lastCopy: true });

    const terms = await openTerms(page, { lastCopy: true });
    await expect(terms.getByText(/it leaves your vault/i)).toBeVisible();
    await terms.getByRole("button", { name: "Pick another" }).click();
    await page.keyboard.press("Escape");
    await expect(terms).toHaveCount(0);

    // Walked away from, so nothing was sold and the balance never moved.
    expect(server.calls.filter((c) => c.includes("sellSecretCard"))).toHaveLength(0);
    await expect(page.getByText(/you have 0/i)).toBeVisible();
  });

  test("goes through once the last copy is confirmed", async ({ page, server }) => {
    await shopWithSecret(page, server, { lastCopy: true });

    const terms = await openTerms(page, { lastCopy: true });
    await terms.getByRole("button", { name: "Sell for 120 dust" }).click();

    await expect(page.getByText(/you have 120/i)).toBeVisible();
  });

  // Another phone sold the other copy while these terms were open, and nothing says so to this
  // one. The house takes an only copy without a word, and a sale to it is final.
  test("stops when the copy that was to stay has gone, until that has been read", async ({
    page,
    server,
  }) => {
    const copy = (pullId: string, tier: string, lastCopy = false) => ({ pullId, cardId: "sc-gary", name: "Gary The Grill", artUrl: null, tier, collection: null, lastCopy, viewerOwns: true }); // prettier-ignore
    const holding = (...secrets: object[]) =>
      server.set("getTradeSpares", { participantId: "p-alice", ownedRoster: [], roster: [], secrets, blocked: [] }); // prettier-ignore
    const sold = () => server.calls.filter((c) => c.includes("sellSecretCard"));
    await shopWithSecret(page, server);
    holding(copy(PULL, "legendary"), copy("other", "common"));
    await page.reload();
    await page.getByRole("button", { name: "Dust desk", exact: true }).click();
    await page.getByRole("button", { name: /^sell a secret/i }).click();
    const counter = page.getByRole("dialog", { name: "Sell a secret" });
    await counter.getByRole("button", { name: /gary the grill/i }).click();
    await counter.getByRole("button", { name: /You keep Common/ }).click();
    await expect(counter.getByText("2 → 1")).toBeVisible();

    holding(copy(PULL, "legendary", true));
    await counter.getByRole("button", { name: "Sell for 120 dust" }).click();
    const warning = counter.getByRole("alert");
    await expect(warning).toContainText("This is now your last copy of Gary The Grill.");
    await expect(warning).toBeFocused();
    await expect(counter.getByText("1 → 0")).toBeVisible();
    await expect(counter.getByRole("button", { name: "See the warning" })).toBeDisabled();
    expect(sold()).toHaveLength(0);

    await counter.getByRole("button", { name: "Got it" }).click();
    const sell = counter.getByRole("button", { name: "Sell for 120 dust" });
    await expect(sell).toBeFocused();
    await sell.click();
    await expect(page.getByText(/you have 120/i)).toBeVisible();
    expect(sold()).toHaveLength(1);
  });

  test("says which copy stays, and stops when that one went up for sale meanwhile", async ({
    page,
    server,
  }) => {
    const copy = (pullId: string, tier: string, over: object = {}) => ({ pullId, cardId: "sc-gary", name: "Gary The Grill", artUrl: null, tier, collection: null, lastCopy: false, viewerOwns: true, ...over }); // prettier-ignore
    const holding = (...secrets: object[]) =>
      server.set("getTradeSpares", { participantId: "p-alice", ownedRoster: [], roster: [], secrets, blocked: [] }); // prettier-ignore
    const sold = () => server.calls.filter((c) => c.includes("sellSecretCard"));
    await shopWithSecret(page, server);
    holding(copy(PULL, "legendary"), copy("other", "rare"));
    await page.reload();
    await page.getByRole("button", { name: "Dust desk", exact: true }).click();
    await page.getByRole("button", { name: /^sell a secret/i }).click();
    const counter = page.getByRole("dialog", { name: "Sell a secret" });
    await counter.getByRole("button", { name: /gary the grill/i }).click();
    await counter.getByRole("button", { name: /You keep Rare/ }).click();
    const sell = counter.getByRole("button", { name: "Sell for 120 dust" });
    await expect(sell).toHaveAccessibleDescription("You keep Rare");

    holding(copy(PULL, "legendary"), copy("other", "rare", { committed: "market" }));
    await sell.click();
    await expect(counter.getByRole("alert")).toContainText("You now keep Rare (up for sale).");
    await expect(sell).toHaveCount(0);
    expect(sold()).toHaveLength(0);

    await counter.getByRole("button", { name: "Got it" }).click();
    await expect(sell).toBeFocused();
    await expect(sell).toHaveAccessibleDescription("You keep Rare (up for sale)");
    await sell.click();
    await expect(page.getByText(/you have 120/i)).toBeVisible();
    expect(sold()).toHaveLength(1);
  });

  test("prints the ladder beside the mill's, so the two are read together", async ({
    page,
    server,
  }) => {
    // The flat "a duplicate secret pays 25" line is gone — nothing is credited on
    // a pull any more — and what replaced it is a second column of five rungs.
    await shopWithSecret(page, server);
    const where = page.locator("details", { hasText: /where dust comes from/i });
    await expect(where).not.toContainText(/duplicate secret pays/i);
    // The rules that matter are on the page with no tap; the table is behind a disclosure.
    await expect(page.getByText(/you always keep one/i)).toBeVisible();
    await expect(page.getByText(/even your last/i)).toBeVisible();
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
          item: { kind: "roster", eventParticipantId: BUNDLE.participants[0].id, edition: "gold" },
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
    const card = page
      .getByRole("region", { name: "Cards for sale" })
      .getByRole("button", { name: /alice ace/i });
    await expect(card).toContainText("120 dust");
    await expect(card).toContainText("From Bob Blitz");
  });

  test("shows the terms before it spends anything", async ({ page, server }) => {
    // One tap used to be the whole purchase. Now the shelf's tap only opens the terms,
    // and the yes is on them.
    await shelf(page, server);
    await page.getByRole("button", { name: /alice ace/i }).click();

    const terms = page.getByRole("dialog", { name: "Review purchase" });
    await expect(terms.getByText("500 → 380")).toBeVisible();
    await expect(terms.getByRole("button", { name: "Buy for 120 dust" })).toBeEnabled();
    // buyMarketListing is not in DEFAULT_RESPONSES, so calling it would fail the test on
    // its own. Said out loud anyway.
    expect(server.calls.filter((c) => c.includes("buyMarketListing"))).toHaveLength(0);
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
          item: { kind: "roster", eventParticipantId: BUNDLE.participants[0].id, edition: "gold" },
        },
      ],
      nudgeTopic: null,
    });
    await page.goto("/players/shop");

    await page.getByRole("button", { name: /alice ace/i }).click();
    const terms = page.getByRole("dialog", { name: "Review purchase" });
    await expect(terms.getByText("You need 110 more dust for this one.")).toBeVisible();
    await expect(terms.getByRole("button", { name: /^buy for/i })).toHaveCount(0);
    // And where more of it is made, which is the only useful thing to offer instead.
    await terms.getByRole("button", { name: "Earn dust" }).click();
    await expect(page.getByRole("button", { name: /^sell a secret/i })).toBeVisible();
  });

  for (const [text, size] of [
    ["the usual letters", "100%"],
    ["letters twice the size", "200%"],
  ])
    test(`goes from a price to what pays, and back to that card, in ${text}`, async ({
      page,
      server,
    }) => {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.addInitScript((to) => {
        document.addEventListener("DOMContentLoaded", () => {
          document.documentElement.style.fontSize = to;
        });
      }, size);
      await shelf(page, server);
      server.set("getDustBalance", { balance: 10 });
      const on = (i: number) => ({
        id: `listing-${i}`,
        sellerId: "p-bob",
        price: 120 + i,
        createdAt: "2026-08-30T00:00:00Z",
        item: {
          kind: "roster",
          eventParticipantId: BUNDLE.participants[i % BUNDLE.participants.length].id,
          edition: "gold",
        },
      });
      const listings = Array.from({ length: 14 }, (_, i) => on(i));
      server.set("getMarketListings", { listings, nudgeTopic: null });
      await page.reload();
      const card = page
        .getByRole("region", { name: "Cards for sale" })
        .getByRole("button", { name: /131 dust/ });
      // As the click below would do it, or the place it was opened at would be another one.
      await card.scrollIntoViewIfNeeded();
      const at = await page.evaluate(() => scrollY);
      expect(at).toBeGreaterThan(300);
      await card.click();
      const terms = page.getByRole("dialog", { name: "Review purchase" });
      await terms.getByRole("button", { name: "Earn dust" }).click();

      // The desk opened at the depth the shelf was at, which was past the first two of its rows.
      const burn = page.getByRole("button", { name: /^burn a spare/i });
      await expect(burn).toBeFocused();
      const bar = (await page.getByRole("banner").first().boundingBox())!;
      const row = (await burn.boundingBox())!;
      expect(row.y).toBeGreaterThanOrEqual(bar.y + bar.height);
      expect(row.y).toBeLessThan(300);

      await page.getByRole("button", { name: "Back to cards" }).click();
      await expect(card).toBeInViewport();
      expect(Math.abs((await page.evaluate(() => scrollY)) - at)).toBeLessThan(2);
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
    const market = page.getByRole("region", { name: "Cards for sale" });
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
          item: { kind: "roster", eventParticipantId: BUNDLE.participants[0].id, edition: "gold" },
          status: "sold",
          buyerId: "p-bob",
          resolvedAt: "2026-08-30T01:00:00Z",
        },
      ],
    });
    await page.goto("/players/shop");
    await page.getByRole("button", { name: "My stall" }).click();

    const stall = page.getByRole("region", { name: "Your stall" });
    await expect(stall.getByText(/^sold$/i)).toBeVisible();
  });

  test("shows a copy that is up for sale and keeps it out of both lists of what can go", async ({
    page,
    server,
  }) => {
    // Two copies of one print, the Mythic already on the stall and the Rare free.
    const copy = (pullId: string, tier: string, committed?: string) => ({ pullId, cardId: "sec-porch", name: "Porch Lights", artUrl: null, tier, collection: null, lastCopy: false, viewerOwns: true, ...(committed && { committed }) }); // prettier-ignore
    const holds = (...secrets: object[]) =>
      server.set("getTradeSpares", { participantId: "p-alice", ownedRoster: [], roster: [], secrets, blocked: [] }); // prettier-ignore
    await asMember(page);
    server.set("getActiveEvent", withDust(true));
    server.set("getDustBalance", { balance: 0 });
    server.set("getMarketListings", { listings: [], nudgeTopic: null });
    server.set("getMyStall", {
      active: [{ id: LISTING, sellerId: "p-alice", price: 90, createdAt: "2026-08-30T00:00:00Z", item: { kind: "secret", name: "Porch Lights", artUrl: null, tier: "mythic", collection: null, concealed: false }, status: "active", buyerId: null, resolvedAt: null }], // prettier-ignore
      recent: [],
    });
    holds(copy("pull-m", "mythic", "market"), copy("pull-r", "rare"));
    await page.goto("/players/shop");

    /** Open a list and the card in it, and read its copies. */
    const copiesIn = async (sheet: string) => {
      const dialog = page.getByRole("dialog", { name: sheet });
      await dialog.getByRole("button", { name: /Porch Lights/ }).click();
      return dialog.getByRole("list", { name: "Your copies of Porch Lights" });
    };
    const shut = async () => {
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    };

    await page.getByRole("button", { name: "Dust desk", exact: true }).click();
    await expect(page.getByRole("button", { name: /^sell a secret/i })).toContainText("+30");
    await page.getByRole("button", { name: /^sell a secret/i }).click();
    const desk = await copiesIn("Sell a secret");
    await expect(desk.getByRole("listitem")).toHaveCount(2);
    await expect(desk.getByRole("button")).toHaveCount(1);
    await expect(desk.getByRole("button")).toContainText("You keep Mythic (up for sale)");
    await expect(desk.getByText("Up for sale", { exact: true })).toBeVisible();
    await shut();

    await page.getByRole("button", { name: "My stall" }).click();
    await page.getByRole("button", { name: /list a spare/i }).click();
    await expect(page.getByText("1 spare copy, of 1 card.")).toBeVisible();
    const picker = await copiesIn("List a spare");
    await expect(picker.getByRole("button")).toHaveCount(1);
    await expect(picker.getByRole("button")).toContainText("You keep Mythic (up for sale)");
    await shut();

    // Withdrawn, and both of them can go again without a reload.
    server.set("cancelMarketListing", { ok: true });
    server.set("getMyStall", { active: [], recent: [] });
    holds(copy("pull-m", "mythic"), copy("pull-r", "rare"));
    await page.getByRole("button", { name: "Withdraw" }).click();
    await expect(page.getByText("Nothing on your stall")).toBeVisible();
    await page.getByRole("button", { name: /list a spare/i }).click();
    const again = await copiesIn("List a spare");
    await expect(again.getByRole("button")).toHaveCount(2);
    await expect(again.getByText("Up for sale")).toHaveCount(0);
  });

  test("puts the one way to list something under an empty shelf's invitation", async ({
    page,
    server,
  }) => {
    await asMember(page);
    server.set("getActiveEvent", withDust(true));
    server.set("getDustBalance", { balance: 45 });
    server.set("getMarketListings", { listings: [], nudgeTopic: null });
    await page.goto("/players/shop");
    const shelf = page.getByRole("region", { name: "Cards for sale" });
    const list = shelf.getByRole("button", { name: "List a spare" });
    await expect(list).toBeInViewport({ ratio: 1 });
    // Not across the page as well.
    await expect(page.getByRole("button", { name: "List a spare" })).toHaveCount(1);
    await list.click();
    await expect(page.getByRole("dialog", { name: "List a spare" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Cards", exact: true }).click();
    // And somebody who came with dust and no spare is one tap from where dust buys something.
    await shelf.getByRole("button", { name: "Visit the Dust desk" }).click();
    await expect(page.getByRole("button", { name: /Bonus secret pull/ })).toBeVisible();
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
    await expect(page.getByRole("region", { name: "Cards for sale" })).toHaveCount(0);
    // And nothing on the shelf means nothing to rescue, so no stall either.
    await expect(page.getByRole("region", { name: "Your stall" })).toHaveCount(0);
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
          item: { kind: "roster", eventParticipantId: BUNDLE.participants[0].id, edition: "gold" },
          status: "active",
          buyerId: null,
          resolvedAt: null,
        },
      ],
      recent: [],
    });
    await page.goto("/players/shop");

    await expect(page.getByRole("region", { name: "Your stall" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Withdraw" })).toBeVisible();
    // The two things that would only answer `disabled` are gone.
    await expect(page.getByRole("region", { name: "Cards for sale" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /list a spare/i })).toHaveCount(0);
  });
});
