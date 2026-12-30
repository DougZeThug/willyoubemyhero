// The round badge the install service leaves in the corner. It is somebody else's script on our
// page, so what is held here is only what we do to it: start it once, and keep it out of the way
// of a screen that has the device to itself.
import type { Page } from "@playwright/test";
import { BUNDLE, expect, test, type ServerFnMock } from "./fixtures";
import { bigCollection, BIG_SETS } from "../src/test/big-collection";

/** Three secrets (the first 18 prints are players), so a search can be looked at as a display. */
const cards = bigCollection(21, "p-alice").secrets.map((card, i) => ({
  ...card,
  name: ["Ben Porch", "Kit Porch", "Wren Porch"][i]!,
}));

/** What theirs does, as far as this goes: a badge of its own for every time it is started. */
const THEIRS = `(() => {
  window.__started = (window.__started ?? 0) + 1;
  const widget = document.createElement("div");
  widget.className = "progressier-widget progressier-right";
  widget.style.cssText = "position:fixed;z-index:2147483643";
  const icon = widget.appendChild(document.createElement("div"));
  icon.className = "progressier-widget-icon";
  icon.tabIndex = 0;
  icon.style.cssText = "position:fixed;right:20px;bottom:17px;width:65px;height:65px;background:#fff;border-radius:50%";
  document.body.append(widget);
})()`;

async function withTheirs(page: Page, server: ServerFnMock) {
  const event = { ...BUNDLE.event, dust_enabled: true };
  server.set("getActiveEvent", event);
  server.set("getEventBundle", { ...BUNDLE, event });
  server.set("getDustBalance", { balance: 40 });
  server.set("getSecretCollections", { collections: BIG_SETS });
  server.set("getMySecrets", { pulled: cards.length, cards });
  server.set("getMyCardStats", { cards: [], packsOpened: 3, firstPackOn: "2026-10-28" });
  await page.route(/progressier\.app/, (route) =>
    route.request().url().endsWith("/script.js")
      ? route.fulfill({ contentType: "text/javascript", body: THEIRS })
      : route.abort(),
  );
  await page.addInitScript(
    (token) => {
      localStorage.setItem("wwbh:member-token", token);
      localStorage.setItem("wwbh:member-name", "Alice Ace");
    },
    `m.p-alice.${Date.now() + 60 * 60_000}.signature`,
  );
}

const badge = (page: Page) => page.locator(".progressier-widget-icon");
const started = (page: Page) =>
  page.evaluate(() => (window as Window & { __started?: number }).__started);

test("is there once, however many screens somebody has been to", async ({ page, server }) => {
  await withTheirs(page, server);
  await page.goto("/players");
  await expect(badge(page)).toHaveCount(1);

  // "You" is the tab in the corner, where theirs puts it on a phone.
  const tabs = [/^You/, /^Trade/, /^Market/, /^Vault/];
  for (let step = 0; step < 10; step++) {
    const link = page.getByRole("link", { name: tabs[step % tabs.length] }).first();
    await link.click();
    await expect(link).toHaveAttribute("aria-current", "page");
  }
  await page.goBack();
  await expect(page).toHaveURL(/\/you$/);
  await expect(badge(page)).toHaveCount(1);
  await expect(badge(page)).toBeVisible();
  expect(await started(page)).toBe(1);
});

test("lies under whatever opens over the page", async ({ page, server }) => {
  await withTheirs(page, server);
  await page.goto("/players");
  await expect(badge(page)).toBeVisible();
  // An open sheet switches off taps on everything beside it. This asks what is seen on top.
  await badge(page).evaluate((icon) => (icon.style.pointerEvents = "auto"));
  const at = await badge(page).boundingBox();
  const onTop = () =>
    page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".progressier-widget"), [
      at!.x + at!.width / 2,
      at!.y + at!.height / 2,
    ] as const);
  expect(await onTop()).toBe(true);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await onTop()).toBe(false);
});

test("stays off full-screen art, and off the card's page over it", async ({ page, server }) => {
  await withTheirs(page, server);
  await page.goto("/players");
  // The collection is in, so the page is listening: a press before that is a press on a picture.
  await expect(page.getByRole("button", { name: /^Ben Porch/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "Find in your vault" }).click();
  await page.getByRole("searchbox").fill("porch");
  await expect(badge(page)).toBeVisible();
  const show = page.getByRole("button", { name: /^Show / }).first();
  await show.click();

  const stage = page.getByTestId("quiet-stage");
  await expect(stage).toBeVisible();
  await expect(badge(page)).toBeHidden();
  await stage.getByRole("button", { name: "Art only" }).click();
  await expect(stage).toHaveAttribute("data-bare", "art");
  await expect(badge(page)).toBeHidden();
  // The corner belongs to the screen: a tap there is the stage's own.
  const under = await page.evaluate(
    () =>
      !!document
        .elementFromPoint(window.innerWidth - 50, window.innerHeight - 50)
        ?.closest("[data-testid=quiet-stage]"),
  );
  expect(under).toBe(true);

  // One full screen over another: closing the upper one does not give the corner back.
  await page.mouse.click(5, 300);
  await page.getByRole("button", { name: "Details" }).click();
  await expect(page.getByTestId("card-viewer")).toBeVisible();
  await expect(badge(page)).toBeHidden();
  await page.goBack();
  await expect(stage).toBeVisible();
  await expect(badge(page)).toBeHidden();

  await page.goBack();
  await expect(stage).toBeHidden();
  await expect(badge(page)).toBeVisible();
  await expect(badge(page)).toHaveCount(1);
});
