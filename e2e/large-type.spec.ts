// Text at twice its size on a small phone. Nothing may lie on anything else, and nothing may be
// cut: the unit tests have no layout, so this is only ever seen here.
import type { Locator, Page } from "@playwright/test";
import {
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

const asMember = (page: Page) =>
  page.addInitScript(
    (token) => {
      localStorage.setItem("wwbh:member-token", token);
      localStorage.setItem("wwbh:member-name", "Bartholomew Winterbottom");
    },
    `m.p-alice.${Date.now() + 60 * 60_000}.signature`,
  );

/** Where it is on the page and not on the glass: a tap can scroll what it is about to hit. */
async function box(what: Locator) {
  await expect(what).toBeVisible();
  const at = (await what.boundingBox())!;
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
