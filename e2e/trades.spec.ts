// The Trading Post, in a browser.
//
// The swap itself is proved against real Postgres in tests/db/trades.test.ts.
// What is only provable here is the screen: that a signed-out visitor is told
// what to do rather than shown an empty inbox, that accepting sends the offer id
// and nothing else, and that composing an offer posts the two sides the way the
// person built them.
import type { Page } from "@playwright/test";
import { test, expect, PLAYERS, SECRET_CARD } from "./fixtures";

const MEMBER_KEY = "wwbh:member-token";
const ME = PLAYERS[0]; // Alice Ace
const THEM = PLAYERS[1]; // Bob Blitz

const OFFER_ID = "00000000-0000-4000-8000-000000000021";
const PULL_ID = "00000000-0000-4000-8000-000000000031";
const MY_COPY = "00000000-0000-4000-8000-000000000051";
const THEIR_COPY = "00000000-0000-4000-8000-000000000052";

/** A member token this suite's stubs never verify — the server is mocked out. */
const memberToken = (pid: string) => `m.${pid}.${Date.now() + 60 * 60_000}.signature`;

async function signIn(page: Page, pid = ME.pid, name = ME.name) {
  await page.addInitScript(
    ([key, token, who]) => {
      localStorage.setItem(key, token);
      localStorage.setItem("wwbh:member-name", who);
    },
    [MEMBER_KEY, memberToken(pid), name] as const,
  );
}

/** Open the full-screen builder, and wait for it to actually be up. */
async function openBuilder(page: Page) {
  await page.getByRole("button", { name: /make an offer/i }).click();
  await expect(page.getByRole("dialog", { name: /make an offer/i })).toBeVisible();
}

/** Who → give/get, which everything past the first step has to walk. */
async function pickPartner(page: Page, name = THEM.name) {
  await page.getByRole("button", { name: new RegExp(name) }).click();
  await page.getByRole("button", { name: "Next" }).click();
}

/** The picker behind a tray's add button. */
async function openPicker(page: Page, side: "give" | "want") {
  const tray = page.getByRole("region", { name: side === "give" ? "You give" : "You get" });
  await tray
    .getByRole("button", { name: side === "give" ? /add your cards/i : /ask for/i })
    .click();
  return page.getByRole("dialog").last();
}

/** Bob offering his card for Alice's. */
const INBOX_OFFER = {
  id: OFFER_ID,
  status: "pending",
  proposerId: THEM.pid,
  recipientId: ME.pid,
  createdAt: "2026-08-17T10:00:00Z",
  resolvedAt: null,
  // A specific copy each way, with the finish on it — which is what a trade
  // actually moves now.
  complete: true,
  proposerGives: [
    { kind: "roster", copyId: THEIR_COPY, eventParticipantId: THEM.ep, edition: "gold" },
  ],
  recipientGives: [
    { kind: "roster", copyId: MY_COPY, eventParticipantId: ME.ep, edition: "standard" },
  ],
};

test.describe("trading post", () => {
  test("shows a signed-out visitor an offer and one way in, and brings them back", async ({
    page,
  }) => {
    await page.goto("/players/trade");
    await expect(page.getByRole("heading", { name: "An example offer" })).toBeVisible();
    await expect(page.getByText("2 → 1 held")).toBeVisible();
    // To the two ways to a name, a friend's and a player's. They are on You as well, and were
    // here word for word, with nothing said about trading.
    await expect(page.getByRole("link", { name: "Save your cards and trade" })).toHaveAttribute(
      "href",
      /\/claim\?next=%2Fplayers%2Ftrade/,
    );
    await expect(page).toHaveURL(/\/players\/trade$/);
    // And offers nothing to press: there is no counterparty picker without a
    // member session, so an unclaimed visitor cannot start composing and then
    // discover they cannot send it.
    await expect(page.getByRole("button", { name: /send offer/i })).toHaveCount(0);
    // And nothing to open the builder with either: the sticky CTA belongs to the
    // signed-in screen.
    await expect(page.getByRole("button", { name: /make an offer/i })).toHaveCount(0);

    await page.getByRole("link", { name: /i have a player code/i }).click();
    await expect(page.getByRole("heading", { name: /claim your player/i })).toBeVisible();
    await expect(page).toHaveURL(/next=%2Fplayers%2Ftrade/);
  });

  test("keeps the card somebody asked for on the way to a name, and asks for it once", async ({
    page,
    server,
  }) => {
    const WANTED = PLAYERS[2]; // Carol Crush
    // Somebody has one, which is what makes asking worth offering.
    server.set("getCardPullCounts", { [WANTED.ep]: 1 });
    server.set("claimPlayer", { ok: true, token: memberToken(ME.pid), name: ME.name });
    server.set("adoptCollection", { ok: true, adopted: 0 });
    server.set("getMyTradeOffers", { inbox: [], outbox: [], recent: [] });
    server.set("getTradeSpares", {
      blocked: [],
      participantId: THEM.pid,
      roster: [{ copyId: THEIR_COPY, eventParticipantId: WANTED.ep, edition: "standard" }],
      secrets: [],
    });
    await page.goto(`/players/${WANTED.ep}?view=1`);
    await page
      .getByTestId("card-viewer")
      .getByRole("button", { name: /ask for this card/i })
      .click();

    // Each step of the way says who it is for, and none of them says it in the address.
    const asking = page.getByText(`You're asking for ${WANTED.name}`);
    await expect(asking).toBeVisible();
    await page.getByRole("link", { name: /i have a player code/i }).click();
    await expect(page.getByRole("heading", { name: /claim your player/i })).toBeVisible();
    await expect(asking).toBeVisible();
    expect(page.url()).not.toContain(WANTED.ep);

    await page.getByRole("button", { name: new RegExp(`^${ME.name}`) }).click();
    await page.getByLabel("Your code").fill("ABC123");
    await page.getByRole("button", { name: "Claim", exact: true }).click();

    // The builder is open and asking. Nothing has been sent, and nobody has been picked.
    const builder = page.getByRole("dialog", { name: /make an offer/i });
    await expect(builder).toBeVisible();
    await expect(builder.getByText(`Asking for ${WANTED.name}`)).toBeVisible();

    // Once. The next visit to Trade is an ordinary one.
    await page.goto("/players/trade");
    await expect(page.getByRole("button", { name: /make an offer/i })).toBeVisible();
    await expect(builder).toHaveCount(0);
  });

  test("shows an offer waiting on you, naming both sides", async ({ page, server }) => {
    await signIn(page);
    server.set("getMyTradeOffers", { inbox: [INBOX_OFFER], outbox: [], recent: [] });
    await page.goto("/players/trade");

    // The other collector leads, and then the two piles, each saying whose it is.
    const offer = page.getByRole("article");
    await expect(
      offer.getByRole("heading", { name: new RegExp(`${THEM.name}.*wants to trade`, "i") }),
    ).toBeVisible();
    await expect(offer.getByRole("region", { name: "You give" })).toContainText(ME.name);
    await expect(offer.getByRole("region", { name: "You get" })).toContainText(THEM.name);
    await expect(page.getByRole("button", { name: "Review trade" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Decline" })).toBeVisible();
  });

  test("accepting sends the offer id and the deal that was on the sheet, and no person", async ({
    page,
    server,
  }) => {
    await signIn(page);
    server.set("getMyTradeOffers", { inbox: [INBOX_OFFER], outbox: [], recent: [] });
    server.set("acceptTradeOffer", { ok: true, tradeId: "t1", completedCollections: [] });

    // Registered after the auto stub fixture, so this handler runs FIRST and
    // `fallback()` hands the request on to the stub. Kept as raw text rather than
    // parsed: a body this never manages to parse would throw inside a route
    // handler, and a route handler that throws never fulfils — the test would
    // hang somewhere unrelated instead of failing here.
    const posted: string[] = [];
    await page.route("**/_serverFn/**", async (route) => {
      const body = route.request().postData();
      if (body?.includes(OFFER_ID)) posted.push(body);
      await route.fallback();
    });

    await page.goto("/players/trade");
    await page.getByRole("button", { name: "Review trade" }).click();
    // The offer's own button only opens the question: it moves two people's cards, and
    // it used to do that on one tap.
    const sheet = page.getByRole("dialog", { name: "Confirm trade" });
    await expect(sheet.getByText(/^Swap your /)).toBeVisible();
    await sheet.getByRole("button", { name: "Accept trade" }).click();

    await expect(page.getByText(/trade done/i)).toBeVisible();
    expect(posted).toHaveLength(1);
    // The recipient is taken from the verified token server-side. The payload
    // carries the offer id and the copies that were looked at — the member id
    // travels in a header, and this is the assertion that keeps anybody from
    // "helpfully" adding it to the body.
    expect(posted[0]).toContain(OFFER_ID);
    expect(posted[0]).toContain(`proposer:roster:${THEIR_COPY}:gold`);
    expect(posted[0]).toContain(`recipient:roster:${MY_COPY}:standard`);
    expect(posted[0]).not.toContain(ME.pid);
  });

  test("offers no yes to a trade with a card missing, and all of it once that is read", async ({
    page,
    server,
  }) => {
    await signIn(page);
    const unread = { ...INBOX_OFFER, complete: false, proposerGives: [], recipientGives: [] };
    server.set("getMyTradeOffers", { inbox: [unread], outbox: [], recent: [] });
    await page.goto("/players/trade");

    const offer = page.getByRole("article");
    await expect(offer.getByText(/couldn’t load every card in this trade/i)).toBeVisible();
    await expect(offer.getByRole("button", { name: "Decline" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Review trade" })).toHaveCount(0);

    server.set("getMyTradeOffers", { inbox: [INBOX_OFFER], outbox: [], recent: [] });
    await offer.getByRole("button", { name: "Try again" }).click();
    await expect(offer.getByRole("region", { name: "You get" })).toContainText(THEM.name);
    await page.getByRole("button", { name: "Review trade" }).click();
    await expect(
      page.getByRole("dialog", { name: "Confirm trade" }).getByRole("region", { name: "You give" }),
    ).toContainText(ME.name);
  });

  test("explains a voided accept rather than failing silently", async ({ page, server }) => {
    await signIn(page);
    server.set("getMyTradeOffers", { inbox: [INBOX_OFFER], outbox: [], recent: [] });
    server.set("acceptTradeOffer", { ok: false, reason: "voided" });

    await page.goto("/players/trade");
    await page.getByRole("button", { name: "Review trade" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Accept trade" }).click();
    await expect(page.getByText(/already moved on/i)).toBeVisible();
  });

  test("lets you take your own offer back", async ({ page, server }) => {
    await signIn(page);
    server.set("getMyTradeOffers", {
      inbox: [],
      outbox: [{ ...INBOX_OFFER, proposerId: ME.pid, recipientId: THEM.pid }],
      recent: [],
    });
    server.set("cancelTradeOffer", { ok: true });

    await page.goto("/players/trade");
    // Yours are on a tab of their own, and with nothing waiting on you the screen says so.
    await page.getByRole("button", { name: /^sent/i }).click();
    await expect(
      page.getByRole("heading", { name: new RegExp(`${THEM.name}.*you sent this`, "i") }),
    ).toBeVisible();
    await page.getByRole("button", { name: /take it back/i }).click();
    await expect(page.getByText(/offer pulled/i)).toBeVisible();
  });

  test("composes an offer out of both people's spares", async ({ page, server }) => {
    await signIn(page);
    server.set("getClaimRoster", [
      { id: ME.pid, name: ME.name, nickname: null, hasCode: true, claimed: true, reachable: true },
      {
        id: THEM.pid,
        name: THEM.name,
        nickname: null,
        hasCode: true,
        claimed: true,
        reachable: true,
      },
      // Unclaimed, so it must not appear as a counterparty: an offer to somebody
      // with no device to answer on would sit pending forever.
      {
        id: PLAYERS[2].pid,
        name: PLAYERS[2].name,
        nickname: null,
        hasCode: false,
        claimed: false,
        reachable: false,
      },
    ]);
    // One stub answers for both panels — the handler is the same one either way.
    // Two copies of one card, in different finishes: the thing per-copy trading
    // exists for, and the reason the picker shows two tiles rather than a count.
    server.set("getTradeSpares", {
      blocked: [],
      participantId: ME.pid,
      roster: [
        { copyId: MY_COPY, eventParticipantId: ME.ep, edition: "platinum" },
        { copyId: THEIR_COPY, eventParticipantId: ME.ep, edition: "standard" },
      ],
      secrets: [
        { pullId: PULL_ID, name: "Gary The Grill", artUrl: null, tier: "epic", lastCopy: true },
      ],
    });
    server.set("createTradeOffer", { ok: true, offerId: OFFER_ID });

    const posted: string[] = [];
    await page.route("**/_serverFn/**", async (route) => {
      const body = route.request().postData();
      if (body?.includes("recipientId")) posted.push(body);
      await route.fallback();
    });

    await page.goto("/players/trade");
    await openBuilder(page);

    // Unclaimed people are not rows either — the Who list is the picker now.
    await expect(page.getByRole("button", { name: new RegExp(PLAYERS[2].name) })).toHaveCount(0);
    await page.getByRole("button", { name: new RegExp(THEM.name) }).click();
    await page.getByRole("button", { name: "Next" }).click();

    // Nothing staged yet, so there is nothing to review — which is where Send
    // lives now. The old "Send is disabled" beat, at the gate that replaced it.
    await expect(page.getByRole("button", { name: "Review" })).toBeDisabled();

    // One tile from each picker. Both pickers render the same stub, so picking
    // the first of each is picking one card from each side.
    const mine = await openPicker(page, "give");
    await mine
      .getByRole("button", { name: new RegExp(ME.name, "i") })
      .first()
      .click();
    await mine.getByRole("button", { name: /^done$/i }).click();

    const theirs = await openPicker(page, "want");
    await theirs
      .getByRole("button", { name: /gary the grill/i })
      .first()
      .click();
    await theirs.getByRole("button", { name: /^done$/i }).click();

    await page.getByRole("button", { name: "Review" }).click();
    const send = page.getByRole("button", { name: /send offer/i });
    await expect(send).toBeEnabled();
    await send.click();

    await expect(page.getByText(new RegExp(`offer sent to ${THEM.name}`, "i"))).toBeVisible();
    // Sending puts the builder away and rings the offer it just made.
    await expect(page).toHaveURL(/\/players\/trade$/);
    expect(posted).toHaveLength(1);
    // The counterparty is the one id a payload legitimately carries; both sides
    // go over as the discriminated shape the RPC validates. A roster item names a
    // COPY, so the finish is decided by which tile was tapped rather than left to
    // the server to guess.
    expect(posted[0]).toContain(THEM.pid);
    expect(posted[0]).toContain("cardCopyId");
    expect(posted[0]).toContain("secretPullId");
    expect(posted[0]).toContain(PULL_ID);
  });

  test("says what their copy would add to yours, before it is chosen and before it is sent", async ({
    page,
    server,
  }) => {
    await signIn(page);
    server.set("getClaimRoster", [
      { id: ME.pid, name: ME.name, nickname: null, hasCode: true, claimed: true, reachable: true },
      {
        id: THEM.pid,
        name: THEM.name,
        nickname: null,
        hasCode: true,
        claimed: true,
        reachable: true,
      },
    ]);
    const held = {
      ...SECRET_CARD,
      tier: "rare",
      firstPulledOn: "2026-08-01",
      count: 1,
      ownerCount: null,
    };
    server.set("getMySecrets", { cards: [held], pulled: 1 });
    const print = (n: number, tier: string, over = {}) => ({
      pullId: `22222222-2222-4222-8222-22222222222${n}`,
      name: SECRET_CARD.name,
      artUrl: null,
      tier,
      collection: null,
      lastCopy: false,
      viewerOwns: true,
      ...over,
    });
    server.set("getTradeSpares", {
      blocked: [],
      participantId: THEM.pid,
      roster: [
        { copyId: MY_COPY, eventParticipantId: ME.ep, edition: "platinum" },
        { copyId: THEIR_COPY, eventParticipantId: ME.ep, edition: "standard" },
      ],
      secrets: [
        print(1, "epic"),
        print(2, "common"),
        print(3, "legendary", { name: "Loose Change", viewerOwns: false }),
      ],
    });
    await page.goto("/players/trade");
    await openBuilder(page);
    await pickPartner(page);
    const sheet = await openPicker(page, "want");
    const better = sheet.getByRole("button", { name: /Gary The Grill.*Epic/ });
    await expect(better).toHaveText(/Rare → Epic/);
    await expect(better).toHaveAccessibleName(/New best, You own Rare/);
    const worse = sheet.getByRole("button", { name: /Gary The Grill.*Common/ });
    await expect(worse).toHaveAccessibleName(/You own Rare/);
    await expect(worse).not.toHaveAccessibleName(/New best/);
    await expect(worse).not.toHaveText(/→/);
    // One nobody has shown them says no more than that.
    const unseen = sheet.getByRole("button", { name: /Loose Change/ }).first();
    await expect(unseen).toHaveText(/Not yours yet/);
    await expect(unseen).not.toHaveAccessibleName(/New best|You own/);
    await better.click();
    await sheet.getByRole("button", { name: /^done$/i }).click();
    const tray = page.getByRole("region", { name: "You get" });
    await expect(tray.getByText("New best")).toBeVisible();
  });

  test("says trading is out of season rather than reading as a bug", async ({ page, server }) => {
    // With no active event the server hands back nothing, and "No spares to
    // trade." on a full collection reads as a broken screen. B-33 keeps the
    // product call open; this is only the copy.
    await signIn(page);
    server.set("getActiveEvent", null);
    server.set("getClaimRoster", [
      { id: ME.pid, name: ME.name, nickname: null, hasCode: true, claimed: true, reachable: true },
      {
        id: THEM.pid,
        name: THEM.name,
        nickname: null,
        hasCode: true,
        claimed: true,
        reachable: true,
      },
    ]);
    server.set("getTradeSpares", { blocked: [], participantId: ME.pid, roster: [], secrets: [] });

    await page.goto("/players/trade");
    await openBuilder(page);
    await pickPartner(page);

    // On both trays, where somebody actually looks — not hidden behind a picker
    // nobody has opened.
    await expect(page.getByText(/trading opens with the next combine/i)).toHaveCount(2);
    await expect(page.getByText("No spares to trade.")).toHaveCount(0);
  });

  test("shows each copy of a card separately, by its finish", async ({ page, server }) => {
    // Two Alices, one platinum and one standard. Before card_copies these were a
    // single tile with a spare count, and whichever one you traded arrived
    // standard — so the picker could not have offered this choice at all.
    await signIn(page);
    server.set("getClaimRoster", [
      { id: ME.pid, name: ME.name, nickname: null, hasCode: true, claimed: true, reachable: true },
      {
        id: THEM.pid,
        name: THEM.name,
        nickname: null,
        hasCode: true,
        claimed: true,
        reachable: true,
      },
    ]);
    server.set("getTradeSpares", {
      blocked: [],
      participantId: ME.pid,
      roster: [
        { copyId: MY_COPY, eventParticipantId: ME.ep, edition: "platinum" },
        { copyId: THEIR_COPY, eventParticipantId: ME.ep, edition: "standard" },
      ],
      secrets: [],
    });

    await page.goto("/players/trade");
    await openBuilder(page);
    await pickPartner(page);
    const picker = await openPicker(page, "give");

    // The rarest finish leads, and only the special one is labelled — a chip
    // reading "Standard" on 70% of copies is noise.
    await expect(picker.getByText("Platinum").first()).toBeVisible();
    await expect(picker.getByText("Standard")).toHaveCount(0);
  });

  test("marks a secret you only own one of", async ({ page, server }) => {
    // Any secret copy is tradeable now, single or not, so this marker is the only
    // thing between somebody and giving away their only mythic.
    await signIn(page);
    server.set("getClaimRoster", [
      { id: ME.pid, name: ME.name, nickname: null, hasCode: true, claimed: true, reachable: true },
      {
        id: THEM.pid,
        name: THEM.name,
        nickname: null,
        hasCode: true,
        claimed: true,
        reachable: true,
      },
    ]);
    server.set("getTradeSpares", {
      blocked: [],
      participantId: ME.pid,
      roster: [],
      secrets: [
        { pullId: PULL_ID, name: "Gary The Grill", artUrl: null, tier: "mythic", lastCopy: true },
        { pullId: "p2", name: "The Dog", artUrl: null, tier: "rare", lastCopy: false },
      ],
    });

    await page.goto("/players/trade");
    await openBuilder(page);
    await pickPartner(page);
    const picker = await openPicker(page, "give");

    // Asserted by containment rather than accessible name: the tile is a button
    // wrapping a card image and three lines of caption, and how those concatenate
    // into one name is not something worth pinning a test to.
    const gary = picker
      .getByRole("button")
      .filter({ hasText: /gary the grill/i })
      .first();
    await expect(gary).toContainText(/last copy/i);

    const dog = picker
      .getByRole("button")
      .filter({ hasText: /the dog/i })
      .first();
    await expect(dog).toBeVisible();
    await expect(dog).not.toContainText(/last copy/i);
  });

  test("says once that all are only copies, with every card in reach at twice the text size", async ({
    page,
    server,
  }) => {
    await signIn(page);
    // Enough of them for the search field, which stands over the cards as well.
    const secrets = Array.from({ length: 12 }, (_, i) => ({
      pullId: `lone-${i}`,
      name: `Lone Card ${i}`,
      artUrl: null,
      tier: "rare",
      lastCopy: true,
    }));
    server.set("getTradeSpares", { blocked: [], participantId: THEM.pid, roster: [], secrets });
    server.set("getClaimRoster", [
      {
        id: THEM.pid,
        name: THEM.name,
        nickname: null,
        hasCode: true,
        claimed: true,
        reachable: true,
      },
    ]);

    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto("/players/trade");
    await openBuilder(page);
    await pickPartner(page);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    const picker = await openPicker(page, "want");

    await expect(picker.getByText("Each of these is their only copy.")).toHaveCount(1);
    const last = picker.getByRole("listitem").last().getByRole("button");
    await expect(last).toContainText(/last copy/i);
    await last.click();
    await expect(last).toHaveAttribute("aria-pressed", "true");
    // Back up to the search with the pointer still on that card: the cards move first, and then
    // the sheet. A second for each turn of the wheel, as one that follows at once still goes to
    // the cards.
    const search = picker.getByRole("searchbox");
    await expect(search).not.toBeInViewport();
    await expect(async () => {
      await page.mouse.wheel(0, -4000);
      await expect(search).toBeInViewport({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
    await picker.getByRole("button", { name: /^done$/i }).click();
    await expect(page.getByRole("region", { name: "You get" })).toContainText(/last copy/i);
  });

  test("a strip of offers stays in the page, and the way to make one stays where a thumb is", async ({
    page,
    server,
  }) => {
    await signIn(page);
    const other = [1, 2, 3].map((i) => ({
      ...INBOX_OFFER,
      id: `00000000-0000-4000-8000-00000000002${i}`,
      proposerId: PLAYERS[i].pid,
    }));
    server.set("getMyTradeOffers", { inbox: other, outbox: [], recent: [], nudgeTopic: null });
    server.set("getClaimRoster", [
      {
        id: THEM.pid,
        name: THEM.name,
        nickname: null,
        hasCode: true,
        claimed: true,
        reachable: true,
      },
    ]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/players/trade");
    const reviews = page.getByRole("button", { name: "Review trade" });
    await expect(reviews).toHaveCount(3);
    // What each of them says aloud used to stand outside the strip, and made the page as wide as
    // all of them together. Whatever was fixed to the foot of the screen went down with it.
    const size = () => page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    expect(await size()).toEqual([390, 390]);
    // It still goes sideways, to the last of them.
    await reviews.last().scrollIntoViewIfNeeded();
    await expect(reviews.last()).toBeInViewport({ ratio: 1 });

    await openBuilder(page);
    await page.getByRole("button", { name: new RegExp(THEM.name) }).click();
    const next = page.getByRole("button", { name: "Next", exact: true });
    await expect(next).toBeInViewport({ ratio: 1 });
    await next.click();
    await expect(page.getByRole("heading", { name: "What is on the table?" })).toBeVisible();
  });

  test("falls back to counting a secret the summary could not name", async ({ page, server }) => {
    // The fallback branch, not the rule. The summary DOES name secrets — the
    // league asked to read which one moved — but trades settled before that
    // widening carry `{kind:"secret"}` and nothing else, and they stay in the
    // feed forever. This used to be called "names no secret card in the public
    // feed", which described the world before 20260825000127 and went on passing
    // while 20260825120000 silently reverted the naming in SQL.
    await signIn(page);
    server.set("getTradeFeed", [
      {
        id: "t1",
        proposerId: ME.pid,
        recipientId: THEM.pid,
        proposerGave: [{ kind: "secret" }],
        recipientGave: [{ kind: "roster", eventParticipantId: THEM.ep }],
        executedAt: "2026-08-17T10:00:00Z",
      },
    ]);

    await page.goto("/players/trade");
    await page.getByRole("button", { name: /^feed$/i }).click();
    await expect(page.getByText("a secret", { exact: true })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/gary/i);
  });

  test("names the secret that moved, when the summary carries one", async ({ page, server }) => {
    // The browser half of what 20260827130000 restored. The db half is in
    // tests/db/trades.test.ts, against the stored jsonb; this is the statement
    // that the name actually reaches a reader.
    await signIn(page);
    server.set("getTradeFeed", [
      {
        id: "t1",
        proposerId: ME.pid,
        recipientId: THEM.pid,
        proposerGave: [{ kind: "secret", secretCardId: "sc-1", name: "Gary the Grill" }],
        recipientGave: [{ kind: "roster", eventParticipantId: THEM.ep }],
        executedAt: "2026-08-17T10:00:00Z",
      },
    ]);

    await page.goto("/players/trade");
    // The tab first: `toBeHidden` below would otherwise pass on a feed nobody
    // had opened, and go on passing if the naming ever broke.
    await page.getByRole("button", { name: /^feed$/i }).click();
    await expect(page.getByText(/gary the grill/i).first()).toBeVisible();
    // And the nameless wording stays out of the way when there is a name.
    await expect(page.getByText("a secret", { exact: true })).toBeHidden();
  });

  test("puts swaps under their day, and draws only a card the reader has", async ({
    page,
    server,
  }) => {
    await signIn(page);
    const face = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='5' height='7'/%3E"; // prettier-ignore
    const held = {
      ...SECRET_CARD,
      artUrl: face,
      firstPulledOn: "2026-08-01",
      count: 1,
      ownerCount: null,
    };
    server.set("getMySecrets", { cards: [held], pulled: 1 });
    const swap = (id: string, executedAt: string, secretCardId: string, name: string) => ({
      id,
      proposerId: ME.pid,
      recipientId: THEM.pid,
      proposerGave: [{ kind: "secret", secretCardId, name }],
      recipientGave: [{ kind: "roster", eventParticipantId: THEM.ep }],
      executedAt,
    });
    server.set("getTradeFeed", [
      swap("t1", "2026-08-17T20:00:00Z", SECRET_CARD.id, SECRET_CARD.name),
      swap("t2", "2026-08-16T20:00:00Z", "sc-unseen", "Loose Change"),
    ]);
    await page.goto("/players/trade");
    await page.getByRole("button", { name: /^feed$/i }).click();
    await expect(page.getByRole("heading", { name: "17 Aug 2026" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "16 Aug 2026" })).toBeVisible();
    const line = (name: string) => page.locator(".nf-swap-card").filter({ hasText: name });
    await expect(line(SECRET_CARD.name).locator("img")).toHaveAttribute("src", face);
    await expect(line("Loose Change").locator(`img[src="${face}"]`)).toHaveCount(0);
  });

  test("will not move a card until the accept is confirmed", async ({ page, server }) => {
    // The negative half, and the one that actually proves the sheet: the test
    // above would pass just as well with no confirmation at all.
    await signIn(page);
    server.set("getMyTradeOffers", { inbox: [INBOX_OFFER], outbox: [], recent: [] });

    await page.goto("/players/trade");
    await page.getByRole("button", { name: "Review trade" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Not yet" }).click();

    await expect(sheet).toBeHidden();
    // acceptTradeOffer is deliberately not in DEFAULT_RESPONSES, so calling it
    // would 500 and fail the test on its own — but say it out loud anyway.
    expect(server.calls.filter((c) => /acceptTradeOffer/.test(c))).toHaveLength(0);
  });

  test("an empty inbox says so and offers a way out of it", async ({ page, server }) => {
    // One 12px sentence and no way forward was §10's problem 7. The words under it count who can
    // be sent an offer and what there is to send, and the button is beside them.
    await signIn(page);
    await page.goto("/players/trade");

    await expect(page.getByRole("heading", { name: "No offers yet" })).toBeVisible();
    await expect(page.getByRole("button", { name: /start the first offer/i })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /make an offer/i })).toHaveCount(1);
    await openBuilder(page);
  });

  test("stacks the two trays at a phone width", async ({ page, server }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the stack is the phone layout");
    await signIn(page);
    server.set("getClaimRoster", [
      { id: ME.pid, name: ME.name, nickname: null, hasCode: true, claimed: true, reachable: true },
      {
        id: THEM.pid,
        name: THEM.name,
        nickname: null,
        hasCode: true,
        claimed: true,
        reachable: true,
      },
    ]);
    server.set("getTradeSpares", {
      blocked: [],
      participantId: ME.pid,
      roster: [{ copyId: MY_COPY, eventParticipantId: ME.ep, edition: "standard" }],
      secrets: [],
    });

    // Stated rather than inherited: the iPhone 13 preset is 390x664 in-page,
    // which is the viewport left under the browser's own chrome. The audit's
    // number is the whole device, and that is what this assertion is about.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/players/trade");
    await openBuilder(page);
    await pickPartner(page);

    // Scoped to the builder: an offer card carries sections with these same
    // names, and at 390 it is doing the same thing for the same reason.
    const builder = page.getByRole("dialog", { name: /make an offer/i });
    const give = await builder.getByRole("region", { name: "You give" }).boundingBox();
    const get = await builder.getByRole("region", { name: "You get" }).boundingBox();

    expect(give!.height, "the give tray measured as nothing").toBeGreaterThan(0);
    expect(
      get!.y,
      "the get tray sits beside the give tray rather than under it",
    ).toBeGreaterThanOrEqual(give!.y + give!.height);
  });

  test("the nav links here", async ({ page, server }) => {
    void server;
    await page.goto("/players");
    // Scoped to the nav rather than the page. Exactly one of the two bars is in
    // the accessibility tree at a given width — the other is display:none — so
    // this resolves to one tab in the phone and desktop projects alike.
    const trade = page.getByRole("navigation").getByRole("link", { name: /^trade$/i });
    await expect(trade).toBeVisible();
    await trade.click();
    await expect(page).toHaveTitle(/Trading Post/i);
  });
});
