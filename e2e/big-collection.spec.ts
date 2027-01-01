// A collector who has been at this for months: 119 different prints, four of them held twice.
//
// Every list here was drawn for nine cards and tested with nine, and each of them went wrong at a
// hundred in its own way. The unit tests hold the rules; what only a browser proves is that the
// screens join up: the short list to the price, the swap to a reload, the presentation to the card
// behind Details and back. None of it may write anything, so every test ends by saying so.
import { bigCollection, BIG_SETS } from "../src/test/big-collection";
import { BUNDLE, expect, test, type ServerFnMock } from "./fixtures";
import type { Locator, Page } from "@playwright/test";

const { secrets, spares, trophies } = bigCollection(119, "p-alice");
/** The cards of one made-up household, for a search that leaves five of the 119. */
const PORCH = ["Ada Porch", "Ben Porch", "Cy Porch", "Kit Moss", "Porch Lights"];

async function collector(page: Page, server: ServerFnMock) {
  const event = { ...BUNDLE.event, dust_enabled: true };
  server.set("getActiveEvent", event);
  server.set("getEventBundle", { ...BUNDLE, event });
  server.set("getSecretCollections", { collections: BIG_SETS });
  server.set("getCollectionTrophies", { trophies });
  server.set("getDustBalance", { balance: 40 });
  server.set("getTradeSpares", spares);
  server.set("getMySecrets", {
    pulled: spares.secrets.length,
    cards: secrets.map((card, i) =>
      i % 3 === 0 && i / 3 < PORCH.length
        ? { ...card, name: PORCH[i / 3]!, aliases: ["Porch Lights"] }
        : card,
    ),
  });
  server.set("getMyCardStats", { cards: [], packsOpened: 41, firstPackOn: "2025-10-28" });
  await page.addInitScript(
    (token) => {
      localStorage.setItem("wwbh:member-token", token);
      localStorage.setItem("wwbh:member-name", "Alice Ace");
    },
    `m.p-alice.${Date.now() + 60 * 60_000}.signature`,
  );
}

/** Alice, whose phone it is, and somebody to trade with. */
function twoToTrade(server: ServerFnMock) {
  server.set(
    "getClaimRoster",
    [
      ["p-alice", "Alice Ace"],
      ["p-bob", "Bob Blitz"],
    ].map(([id, name]) => ({ id, name, nickname: null, hasCode: true, claimed: true, reachable: true })), // prettier-ignore
  );
}

/** What the page asked the server to change. Reading, and keeping a session going, is no change. */
const writes = (server: ServerFnMock) =>
  server.calls.filter((name) => !/^(get|list|startGuestSession|renewMemberSession)/.test(name));

test("the Market starts with the four that can go, and says which copy stays", async ({
  page,
  server,
}) => {
  await collector(page, server);
  await page.goto("/players/shop");
  await page.getByRole("button", { name: "My stall" }).click();
  await page.getByRole("button", { name: "List a spare" }).first().click();

  const sheet = page.getByRole("dialog", { name: "List a spare" });
  await expect(sheet.getByText("4 spare copies, of 4 cards.")).toBeVisible();
  await expect(sheet.getByText("Last copy")).toHaveCount(0);
  const titles = sheet.getByRole("button", { name: /2 copies, 1 to spare/ });
  await expect(titles).toHaveCount(4);
  // The first of them without scrolling anything, where it used to be the 39th row.
  await expect(titles.first()).toBeInViewport();

  await sheet.getByRole("button", { name: new RegExp(secrets[38]!.name) }).click();
  await sheet.getByRole("button", { name: /Rare.*You keep Mythic/ }).click();
  // The price is asked for one print, in words: the set, the finish, and what stays behind.
  const price = page.getByRole("dialog", { name: "Set a price" });
  const said = new RegExp(`^${secrets[38]!.name} .+ · Rare You keep Mythic$`);
  const list = price.getByRole("button", { name: /^List for/ });
  await expect(list).toHaveAccessibleDescription(said);
  await expect(price.getByText(/^.+ · Rare$/)).toBeInViewport({ ratio: 1 });
  await expect(list).toBeInViewport({ ratio: 1 });
  // What a price can be is said as soon as something else stands there. "1e" is that too, though
  // the browser hands it over as nothing at all.
  const box = price.getByLabel("Your price in dust");
  for (const typed of ["0", "1.5", "10000", "1e"]) {
    await box.fill("");
    await expect(price.getByRole("alert")).toHaveCount(0);
    await box.pressSequentially(typed);
    await expect(box).toHaveAccessibleDescription("Enter a whole number from 1 to 9,999 dust.");
    await expect(price.getByRole("button", { name: "Name a price" })).toBeDisabled();
  }
  await box.fill("9999");
  await expect(price.getByRole("alert")).toHaveCount(0);
  await expect(price.getByRole("button", { name: "List for 9999 dust" })).toBeEnabled();
  // Shut from the keyboard, nothing has gone up, and the way in has the focus again.
  await page.keyboard.press("Escape");
  await expect(price).toHaveCount(0);
  await expect(page.getByRole("button", { name: "List a spare" }).first()).toBeFocused();
  expect(writes(server)).toEqual([]);
});

// Beside the shelf and under an empty one, "List a spare" opens over the stall and leaves the page
// as it does: there is no such button to go back to, and Tab began again at the top.
for (const shelf of ["empty", "full"] as const) {
  test(`"List a spare" has the focus again however it was left, from an ${shelf} shelf`, async ({
    page,
    server,
  }) => {
    await collector(page, server);
    const item = { kind: "secret", name: "Ben Porch", artUrl: null, tier: "rare", concealed: false }; // prettier-ignore
    const listing = { id: "l-1", sellerId: "p-bob", price: 120, createdAt: "2026-10-28T00:00:00Z", item }; // prettier-ignore
    server.set("getMarketListings", {
      listings: shelf === "empty" ? [] : [listing],
      nudgeTopic: null,
    });
    const list = page.getByRole("button", { name: "List a spare" });
    const sheet = page.getByRole("dialog");
    for (const way of ["pointer", "keyboard", "at once"]) {
      await page.goto("/players/shop");
      await expect(list).toHaveCount(1);
      if (way === "keyboard") await list.press("Enter");
      else await list.click();
      await expect(sheet).toBeVisible();
      if (way !== "at once") {
        // From the price step too. Its own Back is still a step and not the way out.
        await sheet.getByRole("button", { name: new RegExp(secrets[38]!.name) }).click();
        await sheet.getByRole("button", { name: /Rare.*You keep Mythic/ }).click();
        await sheet.getByRole("button", { name: "Back" }).click();
        await expect(page.getByRole("dialog", { name: "List a spare" })).toBeVisible();
        await sheet.getByRole("button", { name: /Rare.*You keep Mythic/ }).click();
        await expect(page.getByRole("dialog", { name: "Set a price" })).toBeVisible();
      }
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
      await expect(list).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "Back to cards" })).toBeFocused();
    }
    expect(writes(server)).toEqual([]);
  });
}

test("a full Showcase takes a searched card for a named one, and keeps it over a reload", async ({
  page,
  server,
}) => {
  await collector(page, server);
  await page.goto("/players");
  await page.getByRole("button", { name: "Edit showcase" }).click();
  const sheet = page.getByRole("dialog", { name: "Edit showcase" });
  await sheet.getByRole("searchbox").fill("Porch");
  const card = sheet.getByRole("button", { name: /Ben Porch/ });
  await expect(card).toBeEnabled();
  await card.click();
  // The three on the stage, each by its name. The sheet is called by the question it asks now.
  const off = page.getByRole("dialog").getByRole("button", { name: /^Take .* off$/ });
  await expect(off).toHaveCount(3);
  await off.nth(1).click();
  await sheet.getByRole("button", { name: /^Save display/ }).click();
  await expect(sheet).toHaveCount(0);

  await page.reload();
  await expect(page.locator(".nf-fan").getByRole("button", { name: /Ben Porch/ })).toBeVisible();
  expect(writes(server)).toEqual([]);
});

test("Details from the display on You goes back to it, and to You after that", async ({
  page,
  server,
}) => {
  await collector(page, server);
  await page.goto("/you");
  const look = page.getByRole("button", { name: /^Look at / });
  await look.first().scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  await look.first().click();

  const stage = page.getByTestId("quiet-stage");
  const details = page.getByTestId("card-viewer");
  await page.keyboard.press("ArrowRight");
  await expect(stage).toContainText("Card 2 of 3");
  const name = (await stage.getAttribute("aria-label")) ?? "";
  await page.getByRole("button", { name: "Details" }).click();
  await expect(details).toHaveAccessibleName(name);
  await details.getByRole("button", { name: "Back to 2 of 3" }).click();
  await expect(stage).toContainText("Card 2 of 3");
  // And the phone's own Back is the same way back, one step at a time.
  await page.getByRole("button", { name: "Details" }).click();
  await expect(details).toBeVisible();
  await page.goBack();
  await expect(stage).toHaveAccessibleName(name);
  await page.getByRole("button", { name: /^Next: / }).click();
  await expect(stage).toContainText("Card 3 of 3");
  await page.goBack();
  await expect(stage).toBeHidden();
  await expect(page).toHaveURL(/\/you$/);
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  expect(writes(server)).toEqual([]);
});

test("Details from the fourth of five goes back to the fourth of five", async ({
  page,
  server,
}) => {
  await collector(page, server);
  await page.goto("/players");
  // The collection is in, so the page is listening: a press before that is a press on a picture.
  await expect(page.getByRole("button", { name: "Edit showcase" })).toBeVisible();
  await page.getByRole("button", { name: "Find in your vault" }).click();
  await page.getByRole("searchbox").fill("porch");
  await page
    .getByRole("button", { name: /^Show / })
    .first()
    .click();

  const stage = page.getByTestId("quiet-stage");
  await expect(stage).toBeVisible();
  for (let step = 0; step < 3; step++) await page.keyboard.press("ArrowRight");
  await expect(stage).toContainText("Card 4 of 5");
  await page.getByRole("button", { name: "Details" }).click();
  const back = page.getByTestId("card-viewer").getByRole("button", { name: "Back to 4 of 5" });
  await back.click();
  await expect(stage).toContainText("Card 4 of 5");
  await page.keyboard.press("ArrowRight");
  await expect(stage).toContainText("Card 5 of 5");
  await page.goBack();
  await expect(stage).toBeHidden();
  await expect(page.getByRole("searchbox")).toHaveValue("porch");
  await expect(page.getByRole("button", { name: /^Show / }).first()).toBeFocused();
  expect(writes(server)).toEqual([]);
});

test("both finishes of a card can be looked at long after it was new, and Back is the search", async ({
  page,
  server,
}) => {
  await collector(page, server);
  await page.goto("/players");
  await expect(page.getByRole("button", { name: "Edit showcase" })).toBeVisible();
  // Nothing is new here any more, which used to be the only place that had this.
  await expect(page.getByTestId("new-since-strip")).toHaveCount(0);
  await page.getByRole("button", { name: "Find in your vault" }).click();
  const pair = secrets[38]!;
  await page.getByRole("searchbox").fill(pair.name);
  const tile = page.getByRole("button", { name: new RegExp(`^${pair.name}.*2 copies`) });
  await expect(page.locator(".nf-tile").filter({ hasText: pair.name })).toHaveCount(1);
  await tile.click();

  const card = page.getByRole("dialog", { name: pair.name, exact: true });
  await expect(card.getByRole("region", { name: "About the card" })).toContainText("Mythic");
  const both = card.getByRole("button", { name: /View both · Rare and Mythic/ });
  await both.click();
  const looks = page.getByRole("dialog", { name: `${pair.name}, Mythic` });
  const print = page.getByTestId("card-viewer").last().getByTestId("card-viewer-card");
  const size = async () => {
    const at = await print.boundingBox();
    return at && [Math.round(at.width), Math.round(at.height)];
  };
  await expect(looks).toBeVisible();
  const before = await size();
  await looks.getByRole("button", { name: `Next: ${pair.name}, Rare` }).click();
  const rare = page.getByRole("dialog", { name: `${pair.name}, Rare` });
  await expect(rare).toBeVisible();
  expect(await size()).toEqual(before);
  await expect(rare.getByRole("button", { name: /trade|sell|showcase/i })).toHaveCount(0);

  // The phone's own Back: the card, at the finish it had, and then the search with the tile.
  await page.goBack();
  await expect(rare).toBeHidden();
  await expect(both).toBeFocused();
  await expect(card.getByRole("region", { name: "About the card" })).toContainText("Mythic");
  await page.goBack();
  await expect(card).toBeHidden();
  await expect(page.getByRole("searchbox")).toHaveValue(pair.name);
  await expect(tile).toBeFocused();
  expect(writes(server)).toEqual([]);
});

test("a player leads to the team they both belong to, as big, and Back is the player again", async ({
  page,
  server,
}) => {
  await collector(page, server);
  // The team's card says who else can be found by it: somebody of the sets, and one of the roster.
  const cards = [
    { name: "Kit Moss", aliases: ["Porch Lights"] },
    { name: "Porch Lights", aliases: ["Kit Moss", "Alice Ace"] },
    { name: "Wren Cobble", aliases: [] },
  ].map((card, i) => ({ ...secrets[i], ...card }));
  server.set("getMySecrets", { pulled: 3, cards });
  server.set("getTradeSpares", { ...spares, secrets: [] });
  await page.goto("/players");
  await expect(page.getByRole("button", { name: "Edit showcase" })).toBeVisible();
  const tile = page.locator(".nf-tile").getByRole("button", { name: /^Kit Moss/ }).first(); // prettier-ignore
  await tile.click();

  const also = (who: string) => page.getByRole("dialog", { name: who, exact: true }).getByRole("button", { name: /^Also in your Vault/ }); // prettier-ignore
  const team = page.getByRole("dialog", { name: /^Porch Lights, / });
  const size = async () => {
    const at = await page.getByTestId("card-viewer-card").last().boundingBox();
    return at && [Math.round(at.width), Math.round(at.height)];
  };
  await expect(also("Kit Moss")).toContainText("Porch Lights");
  const before = await size();
  await also("Kit Moss").click();
  await expect(team).toBeVisible();
  await expect.poll(size).toEqual(before);
  await expect(team.getByRole("button", { name: /trade|sell|showcase|also/i })).toHaveCount(0);
  // Nothing in the address says what is up: a secret must not have one.
  const ids = cards.map((card) => card.id);
  expect(ids.some((id) => page.url().includes(String(id)))).toBe(false);
  await page.goBack();
  await expect(team).toBeHidden();
  await expect(also("Kit Moss")).toBeFocused();
  await page.goBack();
  await expect(tile).toBeFocused();

  // And from the roster's own page for a player, by the button on the screen.
  const held = { eventParticipantId: "ep-alice", pullCount: 1, firstPulledAt: "2026-07-28T12:00:00Z", edition: "standard" }; // prettier-ignore
  server.set("getMyCardStats", { cards: [held], packsOpened: 41, firstPackOn: "2025-10-28" });
  await page.goto("/players/ep-alice?view=1");
  await also("Alice Ace").click();
  await expect(team).toBeVisible();
  await team.getByRole("button", { name: "Back", exact: true }).click();
  await expect(team).toBeHidden();
  await expect(also("Alice Ace")).toBeFocused();
  expect(writes(server)).toEqual([]);
});

test("the binder is searched by the name of a set, like the Showcase", async ({ page, server }) => {
  await collector(page, server);
  await page.goto("/players");
  await expect(page.getByRole("button", { name: "Edit showcase" })).toBeVisible();
  await page.getByRole("button", { name: "Find in your vault" }).click();
  await page.getByRole("searchbox").fill("sunday club");
  const inSet = secrets.filter((card) => card.collection === "sunday-club");
  const copies = inSet.reduce((sum, card) => sum + card.count, 0);
  await expect(page.locator(".nf-tile")).toHaveCount(inSet.length);
  const found = `${inSet.length} prints in Sunday Club · ${copies} copies`;
  await expect(page.getByText(found)).toBeVisible();
  await expect(page.getByRole("heading", { name: /Sunday Club/ })).toBeVisible();
});

test("the last copies of a card are said to be that while they are chosen, and a player card keeps one", async ({
  page,
  server,
}) => {
  await collector(page, server);
  // And one player's card twice, in two finishes. Both sides of the table get this one answer.
  server.set("getTradeSpares", {
    ...spares,
    roster: ["gold", "standard"].map((edition) => ({
      copyId: `copy-${edition}`,
      eventParticipantId: "ep-alice",
      edition,
      assertedBy: "server",
      viewerOwns: true,
    })),
  });
  twoToTrade(server);
  await page.goto("/players/trade?make=1");
  await page.getByRole("button", { name: /^Bob Blitz/ }).click();
  await page.getByRole("button", { name: "Next" }).click();

  const pair = secrets[38]!;
  const give = page.getByRole("region", { name: "You give" });
  const next = page.getByRole("button", { name: "Review" });
  await give.getByRole("button", { name: "Add your cards" }).click();
  const sheet = page.getByRole("dialog", { name: "Your cards" });
  const says = sheet.getByRole("status");
  await sheet.getByRole("searchbox").fill(pair.name);
  const copies = sheet.getByRole("button", { name: new RegExp(`^${pair.name}`) });
  await expect(copies).toHaveCount(2);
  await copies.first().click();
  await expect(sheet.getByText("2 → 1 held")).toHaveCount(2);
  await expect(says).toBeEmpty();
  const under = await copies.nth(1).boundingBox();
  await copies.nth(1).click();
  await expect(sheet.getByText("2 → 0 held")).toHaveCount(2);
  await expect(says).toHaveText(`You will have no copy of ${pair.name} left.`);
  // What it says takes its room off the end of the list, and not out from under the thumb.
  expect(await copies.nth(1).boundingBox()).toEqual(under);

  // A player's card is another rule: of that one always stays.
  await sheet.getByRole("searchbox").fill("alice");
  for (const finish of [/Gold/, /^Alice Ace(?!.*Gold)/]) {
    await sheet.getByRole("button", { name: finish }).first().click();
  }
  await expect(says).toHaveText("Keep one copy of Alice Ace.");
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(give.getByText(`You will have no copy of ${pair.name} left.`)).toBeVisible();

  await page.getByRole("button", { name: /^Ask for/ }).click();
  const theirs = page.getByRole("dialog", { name: "Bob Blitz's cards" });
  await theirs.getByRole("searchbox").fill(secrets[0]!.name);
  await theirs.locator("button[aria-pressed]").last().click();
  await theirs.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Keep one copy of Alice Ace.")).toBeVisible();
  await expect(next).toBeDisabled();
  await give.getByRole("button", { name: "Remove Alice Ace" }).first().click();
  await next.click();
  // The secret's last copies may go, and Review has the same words for it.
  await expect(page.getByText(`You will have no copy of ${pair.name} left.`)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Does this look right?" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Send offer" })).toBeEnabled();
  expect(writes(server)).toEqual([]);
});

test("four cards for one are read to the end of every name on the last look, at any size of text", async ({
  page,
  server,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await collector(page, server);
  const long = [
    "Professor Bartholomew Longbottom",
    "The Unbeatable Sunday Afternoon Club",
    "Wizard Whistleblower of the Porch",
    "Captain Constance Featherstone",
    "Her Grace the Duchess of Halftime",
  ];
  const named = long.map((name, i) => ({ ...spares.secrets[i], name }));
  server.set("getTradeSpares", { ...spares, secrets: named });
  twoToTrade(server);
  await page.goto("/players/trade?make=1");
  await page.getByRole("button", { name: /^Bob Blitz/ }).click();
  await page.getByRole("button", { name: "Next" }).click();
  const put = async (open: RegExp, names: string[]) => {
    await page.getByRole("button", { name: open }).click();
    const sheet = page.getByRole("dialog", { name: /cards$/ });
    for (const name of names) {
      await sheet.getByRole("searchbox").fill(name);
      await sheet.getByRole("button", { name: new RegExp(`^${name}`) }).click();
    }
    await sheet.getByRole("button", { name: "Done" }).click();
  };
  await put(/^Add your cards/, long.slice(0, 4));
  await put(/^Ask for/, long.slice(4));
  await page.getByRole("button", { name: "Review" }).click();
  await expect(page.getByRole("heading", { name: "Does this look right?" })).toBeFocused();

  const side = (name: string) => page.getByRole("region", { name });
  for (const text of ["100%", "200%"]) {
    await page.evaluate((size) => (document.documentElement.style.fontSize = size), text);
    for (const [i, name] of long.entries()) {
      const card = side(i < 4 ? "You give" : "You get").locator(".nf-tile-text > :first-child").filter({ hasText: name }); // prettier-ignore
      await card.scrollIntoViewIfNeeded();
      await expect(card).toBeInViewport();
      // All of it: nothing cut off after the third line, and no word broken in two.
      const cut = await card.evaluate((el) => {
        const line = el.firstChild as Text;
        const one = document.createRange();
        const words = [...line.data.matchAll(/\S+/g)].map((word) => {
          one.setStart(line, word.index);
          one.setEnd(line, word.index + word[0].length);
          return one.getClientRects().length;
        });
        return [el.scrollHeight > el.clientHeight + 1, Math.max(...words)];
      });
      expect(cut, `${name} at ${text}`).toEqual([false, 1]);
    }
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(wide).toBeLessThanOrEqual(0);
  }
  expect(writes(server)).toEqual([]);
});

test("the first cards to choose from are named without scrolling, until a title is wanted", async ({
  page,
  server,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await collector(page, server);
  await page.goto("/players");
  await page.getByRole("button", { name: "Edit showcase" }).click();
  const sheet = page.getByRole("dialog", { name: "Edit showcase" });
  const first = sheet.getByRole("button", { name: /^Put / }).first();
  // The names are part of the button, and Save is what the list ends at.
  const save = sheet.getByRole("button", { name: /^Save display/ });
  await expect(first).toBeVisible();
  await expect
    .poll(async () => {
      const [card, bar] = [await first.boundingBox(), await save.boundingBox()];
      return card && bar ? card.y + card.height < bar.y : null;
    })
    .toBe(true);

  const field = sheet.getByRole("textbox", { name: "What are they together?" });
  await expect(field).toHaveCount(0);
  await sheet.getByRole("button", { name: "Add a title" }).click();
  await expect(field).toBeFocused();
  await field.fill("The lawyers");
  await save.click();
  await expect(sheet).toHaveCount(0);

  // The sheet gives the focus back to its button. There is a title now, to be changed right there.
  await expect(page.getByRole("button", { name: "Edit showcase" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("The lawyers");
  await expect(field).not.toBeFocused();
  await expect(sheet.getByRole("button", { name: "Add a title" })).toHaveCount(0);
  expect(writes(server)).toEqual([]);
});

/** Where the faces are on the prints, as parts of a card: high and central, or low and aside. */
const FACES = [
  { x: 0.5, y: 0.25 },
  { x: 0.6, y: 0.14 },
  { x: 0.55, y: 0.47 },
];

/** The two badges that start out with an animal lying low on its card, and the middle of its eyes. */
const LOW = {
  pets: { id: "023e", x: 0.62, y: 0.53 },
  legacyPets: { id: "0457", x: 0.72, y: 0.52 },
};

test("the medal of a set has the part of the card in it where the face is", async ({
  page,
  server,
}) => {
  const art = "https://art.invalid/print.svg";
  await page.route(`${art}*`, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="700"/>',
    }),
  );
  await collector(page, server);
  server.set("getMySecrets", {
    pulled: spares.secrets.length,
    cards: [
      ...secrets.map((card) => ({ ...card, artUrl: art })),
      ...Object.entries(LOW).map(([collection, { id }]) => ({
        ...secrets[0],
        id,
        collection,
        artUrl: art,
      })),
    ],
  });
  server.set("getCollectionTrophies", {
    trophies: [
      ...trophies,
      ...Object.keys(LOW).map((set) => ({ ...trophies[0], collection: set, size: 1 })),
    ],
  });
  await page.goto("/you");
  const medals = page.locator(".nf-medals .nf-emblem");
  await expect(medals).toHaveCount(8);
  await medals.first().scrollIntoViewIfNeeded();
  await expect(medals.locator("img")).toHaveCount(8);
  for (const medal of await medals.all()) {
    const set = await medal.getAttribute("data-low");
    const low = set && set in LOW ? LOW[set as keyof typeof LOW] : null;
    const off = await medal.evaluate(
      (circle, faces) => {
        const img = circle.querySelector("img")!;
        const c = circle.getBoundingClientRect();
        const p = img.getBoundingClientRect();
        // Across, the picture is as wide as its box; down, the box ends before the card does.
        const from = (x: number, y: number) =>
          Math.hypot(
            p.left + x * p.width - (c.left + c.width / 2),
            p.top + y * 1.4 * p.width - (c.top + c.height / 2),
          ) /
          (c.width / 2);
        return {
          faces: faces.map((at) => from(at.x, at.y)),
          gap: Math.max(p.left - c.left, p.top - c.top, c.right - p.right, c.bottom - p.bottom),
        };
      },
      low ? [low] : FACES,
    );
    // Nought is the middle of the medal and one its rim.
    for (const at of off.faces) expect(at).toBeLessThan(low ? 0.15 : 0.85);
    // And no side of the circle is left without picture. Its own edge is two pixels.
    expect(off.gap).toBeLessThanOrEqual(2);
  }
});

test("the last card's tap and its scroll both stay with it", async ({ page, server }) => {
  await collector(page, server);
  const cardText = `Volume 97\n\nKnown for\n${"The third verse. The extra lap. Leaving last. ".repeat(40)}`;
  server.set("getMySecrets", {
    pulled: spares.secrets.length,
    cards: secrets.map((card) => ({ ...card, cardText })),
  });
  await page.goto("/players");
  const open = page.locator("section").getByRole("button", { name: /^Bean Ashby/ });
  await open.first().click();
  const viewer = page.locator(".nf-viewer");
  const name = viewer.getByRole("heading", { level: 2 });
  const turned = viewer.getByRole("button", { name: /^(Flip|Front)$/ });
  const tap = async () => {
    const card = (await viewer.getByTestId("card-viewer-card").boundingBox())!;
    await page.mouse.click(card.x + card.width / 2, Math.max(card.y, 60) + card.height / 3);
  };
  for (const step of [
    () => page.keyboard.press("ArrowRight"),
    () => page.keyboard.press("ArrowLeft"),
    () => viewer.getByRole("button", { name: /^Next: / }).click(),
    () => viewer.getByRole("button", { name: /^Previous: / }).click(),
  ]) {
    const was = await name.textContent();
    // Asked for while the tap is still waiting to see if it is a double one.
    await tap();
    await step();
    await expect(name).not.toHaveText(was!);
    // Longer than it waits.
    await page.waitForTimeout(500);
    await expect(turned).toHaveAttribute("aria-pressed", "false");
    await tap();
    await expect(turned).toHaveAttribute("aria-pressed", "true");
    await tap();
    await expect(turned).toHaveAttribute("aria-pressed", "false");
  }

  // And asked for while Page Down is still running: no frame of the next one is off its top.
  await viewer.locator("details").first().locator("summary").click();
  await page.keyboard.press("PageDown");
  await page.waitForTimeout(60);
  await page.keyboard.press("ArrowRight");
  const furthest = await viewer.evaluate(async (room) => {
    let most = 0;
    for (let i = 0; i < 30; i++) {
      await new Promise(requestAnimationFrame);
      most = Math.max(most, room.scrollTop);
    }
    return most;
  });
  expect(furthest).toBeLessThan(1);
  // Held no longer than that. A page that stayed shut would be worse than one a line down.
  await expect(viewer).not.toHaveAttribute("style", /overflow/);
});

test("the next card starts at its top, however it was asked for", async ({ page, server }) => {
  await collector(page, server);
  // More to read than either screen holds, so there is a place to be left at.
  const cardText = `Volume 97\n\nKnown for\n${"The third verse. The extra lap. Leaving last. ".repeat(40)}`;
  server.set("getMySecrets", {
    pulled: spares.secrets.length,
    cards: secrets.map((card) => ({ ...card, cardText })),
  });
  await page.goto("/players");
  const open = page.locator("section").getByRole("button", { name: /^Bean Ashby/ });
  await open.first().click();
  const viewer = page.locator(".nf-viewer");
  const print = viewer.getByTestId("card-viewer-card");
  const name = viewer.getByRole("heading", { level: 2 });
  const words = viewer.locator("details").first();
  const at = () => viewer.evaluate((room) => Math.round(room.scrollTop));
  /** Down among the words, with the card on its way out at the top. */
  const readOn = async () => {
    if (!(await words.evaluate((d: HTMLDetailsElement) => d.open)))
      await words.locator("summary").click();
    await viewer.evaluate((room) => void (room.scrollTop = 130));
    expect(await at()).toBe(130);
  };
  const box = async (what: Locator) => (await what.boundingBox())!;
  const throwLeft = async () => {
    const { x, y, width, height } = await box(print);
    const [px, py] = [x + width / 2, Math.max(y, 0) + height / 3];
    await page.mouse.move(px, py);
    await page.mouse.down();
    await page.mouse.move(px - 120, py, { steps: 4 });
    await page.mouse.up();
  };
  const ways = [
    () => viewer.getByRole("button", { name: /^Next: / }).click(),
    () => viewer.getByRole("button", { name: /^Previous: / }).click(),
    () => page.keyboard.press("ArrowRight"),
    () => page.keyboard.press("ArrowLeft"),
    throwLeft,
  ];
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    await page.emulateMedia({ reducedMotion });
    for (const step of ways) {
      const was = await name.textContent();
      await readOn();
      await step();
      await expect(name).not.toHaveText(was!);
      expect(await at()).toBe(0);
      await expect(words).not.toHaveAttribute("open");
      // The way out is all there, and so is the top of the card.
      expect((await box(viewer.getByRole("button", { name: "Vault" }))).y).toBeGreaterThanOrEqual(0); // prettier-ignore
      expect((await box(print)).y).toBeGreaterThanOrEqual(0);
    }
  }

  // Turned from the line that was being read, it is still a place to go on from.
  await readOn();
  await words.locator("summary").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(at).toBe(0);
  await expect(words.locator("summary")).toBeFocused();

  // A look at its other finish has a page of its own, and Back is where the reading was.
  await viewer.getByRole("button", { name: "Vault" }).click();
  await page
    .locator("section")
    .getByRole("button", { name: /2 copies/ })
    .first()
    .click();
  await readOn();
  await viewer.getByRole("button", { name: /^View both/ }).click();
  const [under, other] = [page.locator(".nf-viewer").first(), page.locator(".nf-viewer").last()];
  await other.getByRole("button", { name: /^Next: / }).click();
  const place = await under.evaluate((room) => Math.round(room.scrollTop));
  expect(place).toBeGreaterThan(100);
  await page.goBack();
  await expect(viewer).toHaveCount(1);
  expect(await at()).toBe(place);
  await expect(words).toHaveAttribute("open");
  expect(writes(server)).toEqual([]);
});

// With a real finger: a mouse has a wheel, and never felt that the card held on to the page.
test("a finger on the artwork scrolls to what the card says", async ({
  page,
  server,
  hasTouch,
}) => {
  test.skip(!hasTouch, "Only a finger scrolls by dragging.");
  await collector(page, server);
  const cardText = "Volume 97\n\nKnown for\nThe third verse. The extra lap. Leaving last.";
  server.set("getMySecrets", {
    pulled: spares.secrets.length,
    cards: secrets.map((card) => ({ ...card, cardText })),
  });
  await page.goto("/players");
  const open = page.locator("section").getByRole("button", { name: /^Bean Ashby/ });
  await open.first().click();
  const viewer = page.locator(".nf-viewer");
  const print = viewer.getByTestId("card-viewer-card");
  await viewer.getByText("What the card says").click();
  const at = () => viewer.evaluate((room) => Math.round(room.scrollTop));
  /** Once the last throw has run out: it goes on over anything the page is told meanwhile. */
  const put = async (top: number) => {
    await expect
      .poll(async () => {
        const before = await at();
        await page.waitForTimeout(120);
        return (await at()) - before;
      })
      .toBe(0);
    await viewer.evaluate((room, y) => void (room.scrollTop = y), top);
  };
  await put(0);

  const cdp = await page.context().newCDPSession(page);
  const drag = async (by: number, { rest = 0, step = 20 } = {}) => {
    const box = (await print.boundingBox())!;
    const from = { x: box.x + box.width / 2, y: by < 0 ? box.y + box.height * 0.7 : 180 };
    // Dated by hand. A slow machine takes longer over a move than a finger rests on a card.
    let timestamp = Date.now() / 1000;
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: y === undefined ? [] : [{ x: from.x, y }],
        timestamp,
      });
    await touch("touchStart", from.y);
    timestamp += rest / 1000;
    for (let i = 1; i <= 10; i++) {
      timestamp += step / 1000;
      await touch("touchMove", from.y + (by * i) / 10);
    }
    await touch("touchEnd");
  };

  await drag(-200);
  await expect.poll(at).toBeGreaterThan(100);
  await put(0);
  await drag(-200, { step: 90 });
  await expect.poll(at).toBeGreaterThan(100);
  // Back up the page the same way, and not out of the card.
  await put(120);
  await drag(90);
  await expect.poll(at).toBeLessThan(80);
  await expect(viewer).toBeVisible();
  // One that rests on the print first is there for the print.
  await put(0);
  await drag(-200, { rest: 450 });
  expect(await at()).toBe(0);
  // Down too, from the middle of the page: quick at the end of a rest is not a throw.
  await put(130);
  await drag(90, { rest: 400, step: 16 });
  expect(await at()).toBe(130);
  await expect(viewer).toBeVisible();
  await put(0);
  // And from the top, down is still the way out.
  await drag(200);
  await expect(viewer).toBeHidden();
});

test("a sheet can be worked and left with a keyboard, back to where it was opened", async ({
  page,
  server,
}) => {
  await collector(page, server);
  const by = async (name: RegExp, dialog: RegExp) => {
    const button = page.getByRole("button", { name }).first();
    await button.focus();
    await page.keyboard.press("Enter");
    const sheet = page.getByRole("dialog", { name: dialog });
    // On the sheet and not on the page under it, and not in a field, which brings a phone's
    // keyboard up. The next Tab is the first thing in it.
    await expect(sheet).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(sheet.locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(button).toBeFocused();
  };
  await page.goto("/players");
  // There once the cards are, and a key pressed any earlier has nobody to hear it.
  await expect(page.getByRole("button", { name: "Edit showcase" })).toBeVisible();
  await by(/^View$/, /^View$/);
  await by(/^Sort and filter$/, /settings$/);
  // Off the trading table the sheet lies over the table and not over the page, and goes back to it.
  twoToTrade(server);
  await page.goto("/players/trade");
  const offer = page.getByRole("button", { name: "Make an offer" });
  await expect(page.getByRole("button", { name: /your last copy$/ }).first()).toBeVisible();
  await offer.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: /Bob Blitz/ }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await by(/^Add your cards$/, /^Your cards$/);
  await page.keyboard.press("Escape");
  await expect(offer).toBeFocused();
  expect(writes(server)).toEqual([]);
});
