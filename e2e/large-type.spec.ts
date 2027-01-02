// Text at twice its size on a small phone. Nothing may lie on anything else, and nothing may be
// cut: the unit tests have no layout, so this is only ever seen here.
import type { Locator, Page } from "@playwright/test";
import {
  BUNDLE,
  expect,
  packResponse,
  secretSlot,
  SECRET_CARD,
  tearPack,
  test,
  turnCard,
} from "./fixtures";

const NAME = "Kit Cobblestone Bridge Wardens";
const SET = "Sunday Club Combo Cards";

const large = (page: Page, size = "200%") =>
  page.addInitScript((to) => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.style.fontSize = to;
    });
  }, size);

const small = (page: Page) => page.setViewportSize({ width: 320, height: 568 });

const asMember = (page: Page, name = "Bartholomew Winterbottom") =>
  page.addInitScript(
    ({ token, name }) => {
      localStorage.setItem("wwbh:member-token", token);
      localStorage.setItem("wwbh:member-name", name);
    },
    { token: `m.p-alice.${Date.now() + 60 * 60_000}.signature`, name },
  );

/** Where it is on the page and not on the glass: a tap can scroll what it is about to hit. */
async function box(what: Locator) {
  await expect(what).toBeVisible();
  const at = await what.boundingBox();
  if (!at) throw new Error(`Could not measure ${what} after it became visible`);
  return { ...at, y: at.y + (await what.evaluate(() => window.scrollY)) };
}

test("the code and every name can be read whole on the way in", async ({ page, server }) => {
  server.set(
    "getClaimRoster",
    ["Daniel Merchant", "Daniel Merrick"].map((name, i) => ({
      id: `p-${i}`,
      name,
      nickname: null,
      hasCode: true,
      claimed: false,
      reachable: false,
    })),
  );
  await large(page);
  await small(page);
  await page.goto("/claim?with=code");
  const first = page.getByRole("button", { name: "Daniel Merchant" });
  const second = page.getByRole("button", { name: "Daniel Merrick" });
  // One under the other, because half of this phone has no room for either of them.
  expect((await box(second)).y).toBeGreaterThan((await box(first)).y);
  // All of it to be read, and not only there for a screen reader.
  const cut = (name: Locator) =>
    name.locator("span").first().evaluate((e) => Math.max(e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight)); // prettier-ignore
  for (const name of [first, second]) expect(await cut(name)).toBeLessThanOrEqual(0);
  const before = await box(second);
  await second.click();
  for (const name of [first, second]) expect(await cut(name)).toBeLessThanOrEqual(0);
  // The tick has a place of its own, so the name does not break anew under the thumb.
  expect((await box(second)).height).toBeCloseTo(before.height, 0);

  const code = page.getByLabel("Your code");
  await code.fill("WMWMWM");
  expect(await code.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
});

test("a long name over a turned card leaves the way back alone, and the card where it was", async ({
  page,
  server,
}) => {
  const card = { ...SECRET_CARD, name: NAME, collection: "sunday-club" };
  server.set("getSecretCollections", {
    collections: [{ id: "sunday-club", label: SET, description: null, sort_order: 0 }],
  });
  server.set("openPack", packResponse([secretSlot({ card })]));
  await large(page, "150%");
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/players/pack");
  await tearPack(page);
  const print = page.locator(".nf-pack-here");
  await expect(page.getByRole("heading", { name: "Who's inside?" })).toBeVisible();
  const before = await box(print);
  await turnCard(page);
  const name = page.getByRole("heading", { name: NAME });
  await expect(name).toBeVisible({ timeout: 15_000 });
  await expect(async () => {
    const top = await box(page.locator(".nf-pack-top"));
    expect((await box(name)).y).toBeGreaterThanOrEqual(top.y + top.height - 1);
    expect(Math.abs((await box(print)).y - before.y)).toBeLessThanOrEqual(2);
  }).toPass({ timeout: 5_000 });
});

/** How far past its own box, or past the glass, the words of each of these go. */
const past = (what: Locator) =>
  what.evaluateAll((all) =>
    all.map((e) => {
      const words = document.createRange();
      words.selectNodeContents(e);
      const at = words.getBoundingClientRect();
      const own = e.getBoundingClientRect();
      return Math.round(
        Math.max(at.right - Math.min(own.right, innerWidth), e.scrollHeight - e.clientHeight, 0),
      );
    }),
  );

for (const view of ["binder", "compact"])
  test(`every name on a shelf can be read whole, ${view}`, async ({ page, server }) => {
    server.set("getSecretCollections", {
      collections: [{ id: "sunday-club", label: SET, description: null, sort_order: 0 }],
    });
    const names = [NAME, "Ben", "Daniel Merchantson", "Sunday Porch Committee", "Loose Change"];
    server.set("getMySecrets", {
      pulled: names.length,
      cards: names.map((name, i) => ({
        ...SECRET_CARD,
        id: `${SECRET_CARD.id.slice(0, -1)}${i}`,
        name,
        collection: "sunday-club",
        firstPulledOn: "2026-08-01",
        count: 2,
        ownerCount: 1,
      })),
    });
    await asMember(page);
    await page.addInitScript(
      (to) => localStorage.setItem("wwbh:vault-layout", JSON.stringify({ view: to })),
      view,
    );
    await large(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/players");
    const written = page.locator(".nf-grid .nf-tile-name");
    await expect(page.locator(`.nf-grid[data-view="${view}"]`).first()).toBeVisible();
    await expect(written.first()).toBeVisible();
    expect(Math.max(...(await past(written)))).toBeLessThanOrEqual(1);
    // And the words that open the binder's tools are on the glass, each of them.
    expect(Math.max(...(await past(page.locator(".nf-tool"))))).toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      375,
    );
  });

test("the vault's tools stay on the line of its title, with the layout's sign where it fits", async ({
  page,
  server,
}) => {
  server.set("getMySecrets", {
    pulled: 1,
    cards: [{ ...SECRET_CARD, firstPulledOn: "2026-08-01", count: 1, ownerCount: 1 }],
  });
  await asMember(page);
  const title = page.getByRole("heading", { name: "My Vault" });
  const view = page.getByRole("button", { name: "View", exact: true });
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 700 });
    if (width === 320) await page.goto("/players");
    const [name, tool] = [await box(title), await box(view)];
    expect(tool.y, `${width}`).toBeLessThan(name.y + name.height);
    if (width === 390) await expect(view.locator("svg")).toBeVisible();
    else await expect(view.locator("svg")).toBeHidden();
  }
});

test("a station's time and its gap to the field are both on the page", async ({ page, server }) => {
  const [first, second] = BUNDLE.splits;
  if (!first || !second) throw new Error("The station comparison needs two fixture splits");
  server.set("getEventBundle", {
    ...BUNDLE,
    stations: BUNDLE.stations.map((s) => ({ ...s, name: "Basketball", short_name: "Basketball" })),
    // A time with minutes in it is the widest there is, and one without stands above it.
    splits: [
      { ...first, segment_time_ms: 59_990 },
      { ...second, segment_time_ms: 101_320 },
    ],
  });
  await small(page);
  await page.goto("/players/ep-bob");
  const row = page.locator("li").filter({ hasText: "Basketball" });
  const caption = page.getByText(/A shorter bar is a faster station/);
  for (const [width, size] of [
    [320, "100%"],
    [320, "200%"],
    [360, "200%"],
    [390, "150%"],
    [390, "100%"],
  ] as const) {
    await page.setViewportSize({ width, height: 700 });
    await page.evaluate((to) => (document.documentElement.style.fontSize = to), size);
    const at = await row.first().evaluate((e) => {
      const of = [...e.children].map((it) => it.getBoundingClientRect()).filter((r) => r.width);
      return {
        left: Math.min(...of.map((r) => r.left)),
        right: Math.max(...of.map((r) => r.right)),
      };
    });
    expect(at.left, `${width} ${size}`).toBeGreaterThanOrEqual(0);
    expect(at.right, `${width} ${size}`).toBeLessThanOrEqual(width);
    // The words about the bars are there when the bars are.
    if (width === 390 && size === "100%") await expect(caption).toBeVisible();
    else await expect(caption).toBeHidden();
  }
});

test("a name for sale stays in its own column, and is whole on the terms", async ({
  page,
  server,
}) => {
  const names = ["Bartholomew Winterbottom", "Sunday Porchwardens"];
  server.set("getActiveEvent", { ...BUNDLE.event, dust_enabled: true });
  server.set("getEventBundle", {
    ...BUNDLE,
    participants: BUNDLE.participants.map((p, i) => ({
      ...p,
      participant: { ...p.participant, name: names[i] ?? p.participant.name },
    })),
  });
  server.set("getDustBalance", { balance: 500 });
  server.set("getMarketListings", {
    listings: BUNDLE.participants.slice(0, 2).map((p, i) => ({
      id: `44444444-4444-4444-8444-44444444444${i}`,
      sellerId: "p-bob",
      price: 420,
      createdAt: "2026-08-30T00:00:00Z",
      item: { kind: "roster", eventParticipantId: p.id, edition: "gold" },
    })),
    nudgeTopic: null,
  });
  await asMember(page);
  await large(page);
  await small(page);
  await page.goto("/players/shop");
  const slot = page.locator(".nf-counter > li");
  await expect(slot).toHaveCount(2);
  expect(Math.max(...(await past(slot.locator("span"))))).toBeLessThanOrEqual(1);
  await slot.nth(1).getByRole("button").click();
  const terms = page.getByRole("dialog", { name: "Review purchase" });
  const name = terms.locator("p", { hasText: /^Sunday Porchwardens$/ });
  await expect(name).toBeVisible();
  expect(Math.max(...(await past(name)))).toBeLessThanOrEqual(1);
});

test("a card on your stall keeps its name, beside whatever can be done about it", async ({
  page,
  server,
}) => {
  const name = "Bartholomew Winterbottom";
  const [card] = BUNDLE.participants;
  if (!card) throw new Error("The stall needs a roster card in the event fixture");
  server.set("getActiveEvent", { ...BUNDLE.event, dust_enabled: true });
  server.set("getEventBundle", {
    ...BUNDLE,
    participants: BUNDLE.participants.map((p) => ({
      ...p,
      participant: { ...p.participant, name },
    })),
  });
  const line = (n: number, status: string) => ({
    id: `44444444-4444-4444-8444-44444444444${n}`,
    sellerId: "p-alice",
    price: 420,
    createdAt: "2026-08-30T00:00:00Z",
    item: { kind: "roster", eventParticipantId: card.id, edition: "gold" },
    status,
    buyerId: null,
    resolvedAt: status === "active" ? null : "2026-08-31T00:00:00Z",
  });
  server.set("getDustBalance", { balance: 245 });
  server.set("getMyStall", { active: [line(0, "active")], recent: [line(1, "cancelled")] });
  await asMember(page);
  await small(page);
  await page.goto("/players/shop");
  await page.getByRole("button", { name: "My stall" }).click();
  const rows = page.locator("li").filter({ hasText: name });
  await expect(rows).toHaveCount(2);
  const withdraw = rows.first().getByRole("button", { name: "Withdraw" });
  const said = rows.getByText(name, { exact: true });
  // At its own size the button stands beside the card, where it always was.
  expect((await box(withdraw)).y).toBeLessThan((await box(rows.first().getByText("420 dust"))).y);

  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  // It was down to nothing: the button took the line, and the name had what was left of it.
  expect((await box(said.first())).width).toBeGreaterThanOrEqual(130);
  expect(Math.max(...(await past(said)))).toBeLessThanOrEqual(1);
  const [button, row] = [await box(withdraw), await box(rows.first())];
  expect(button.x + button.width).toBeLessThanOrEqual(row.x + row.width + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("the price of a bonus pull and its button can both be brought whole onto the sheet", async ({
  page,
  server,
}) => {
  server.set("getActiveEvent", { ...BUNDLE.event, dust_enabled: true });
  server.set("getDustBalance", { balance: 245 });
  await asMember(page);
  await large(page);
  await small(page);
  await page.goto("/players/shop");
  await page.getByRole("button", { name: "Dust desk", exact: true }).click();
  const opener = page.getByRole("button", { name: /Bonus secret pull/ });
  await opener.click();
  const sheet = page.getByRole("dialog", { name: "Bonus secret pull" });
  const buy = sheet.getByRole("button", { name: /^Buy for/ });
  await expect(sheet.getByRole("heading")).toBeInViewport({ ratio: 1 });
  await buy.scrollIntoViewIfNeeded();
  await buy.evaluate((e) => e.scrollIntoView({ block: "end" }));
  // Not a strip of it under a title that stands still.
  await expect(buy).toBeInViewport({ ratio: 0.99 });
  const whole = await buy.evaluate((e) => {
    const container = e.closest(".overflow-y-auto");
    if (!container) throw new Error("The buy button needs a scrollable sheet");
    const button = e.getBoundingClientRect();
    const sheetBounds = container.getBoundingClientRect();
    return button.top >= sheetBounds.top - 1 && button.bottom <= sheetBounds.bottom + 1;
  });
  expect(whole).toBe(true);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(opener).toBeFocused();
});

test("a ten-letter surname stays together beside the mascot on phones", async ({ page }) => {
  const surname = "Westerdale";
  const name = `Kit ${surname}`;
  await asMember(page, name);
  await page.goto("/you");
  const pass = page.getByRole("region", { name: "Collector pass" });
  const heading = pass.getByRole("heading", { name, exact: true });
  await expect(heading).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 800 });
    const { lines, surnameLines } = await heading.evaluate((el, lastName) => {
      const text = el.firstChild;
      if (!(text instanceof Text) || !text.data.endsWith(lastName))
        throw new Error("Expected the pass heading to end with the surname");
      const range = document.createRange();
      range.selectNodeContents(text);
      const lines = Array.from(range.getClientRects(), (rect) => rect.right);
      range.setStart(text, text.length - lastName.length);
      return { lines, surnameLines: range.getClientRects().length };
    }, surname);
    expect(lines, `Name at ${width}px`).toHaveLength(2);
    expect(surnameLines, `Surname at ${width}px`).toBe(1);
    expect(Math.max(...lines)).toBeLessThanOrEqual((await box(pass.locator("img"))).x);
  }
});

test("one card held up stands clear of the buttons, and the pass is whole", async ({
  page,
  server,
}) => {
  server.set("getSecretCollections", {
    collections: [{ id: "sunday-club", label: SET, description: null, sort_order: 0 }],
  });
  server.set("getMySecrets", {
    pulled: 1,
    cards: [
      {
        ...SECRET_CARD,
        collection: "sunday-club",
        firstPulledOn: "2026-08-01",
        count: 1,
        ownerCount: 1,
      },
    ],
  });
  await asMember(page);
  await large(page);
  await small(page);
  await page.goto("/you");

  const pass = page.getByRole("region", { name: "Collector pass" });
  await box(pass);
  // By the letters and not by their boxes: the pass cuts what goes past its edge.
  const past = await pass.evaluate((e) => {
    const edge = e.getBoundingClientRect().right;
    return [...e.querySelectorAll("h1, dt, dd")].filter((it) => {
      const words = document.createRange();
      words.selectNodeContents(it);
      return words.getBoundingClientRect().right > edge;
    }).length;
  });
  expect(past).toBe(0);

  await page.getByRole("button", { name: /^Look at / }).click();
  const stage = page.getByTestId("quiet-stage");
  const bar = await box(stage.getByRole("button", { name: "Back", exact: true }));
  await expect
    .poll(async () => (await box(stage.locator(".nf-quiet-card"))).y, { timeout: 5_000 })
    .toBeGreaterThanOrEqual(bar.y + bar.height - 1);
});

test("an offer can be answered to its last button", async ({ page, server }) => {
  const [me, them] = BUNDLE.participants;
  const print = (id: string, who: typeof me) => ({ kind: "roster", copyId: `00000000-0000-4000-8000-0000000000${id}`, eventParticipantId: who.id, edition: "standard" }); // prettier-ignore
  server.set("getMyTradeOffers", {
    inbox: [
      {
        id: "00000000-0000-4000-8000-000000000021",
        status: "pending",
        complete: true,
        proposerId: "p-bob",
        recipientId: "p-alice",
        createdAt: "2026-08-17T10:00:00Z",
        resolvedAt: null,
        proposerGives: [print("52", them)],
        recipientGives: [print("51", me)],
      },
    ],
    outbox: [],
    recent: [],
    nudgeTopic: null,
  });
  await asMember(page);
  await large(page);
  await small(page);
  await page.goto("/players/trade");
  await page.getByRole("button", { name: "Review trade" }).click();
  const sheet = page.getByRole("dialog", { name: "Confirm trade" });
  await expect(sheet.getByRole("heading").first()).toBeInViewport({ ratio: 1 });
  // The title kept its place, and took so much of it that both of these were under the screen.
  for (const name of ["Accept trade", "Not yet"]) {
    const button = sheet.getByRole("button", { name });
    await button.evaluate((e) => e.scrollIntoView({ block: "end" }));
    await expect(button).toBeInViewport({ ratio: 0.99 });
  }
  await sheet.getByRole("button", { name: "Not yet" }).click();
  await expect(sheet).toBeHidden();
});
