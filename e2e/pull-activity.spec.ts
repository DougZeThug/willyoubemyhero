// CI only. Every RPC and device permission is controlled by this browser context.
import type { Page } from "@playwright/test";
import { BUNDLE, EVENT_ID, expect, test, type ServerFnMock } from "./fixtures";

const day = "2027-03-15";
const latest = {
  key: "opaque-receipt",
  day,
  name: "Alex",
  count: 1,
  seen: false,
  cards: [{ kind: "roster", id: "ep-alice", eventId: EVENT_ID, edition: "gold", count: 2 }],
};
const summary = {
  eligible: true,
  indicator: true,
  showName: false,
  unread: true,
  today: day,
  latest,
  week: 1,
};
const activity = {
  today: day,
  since: "2027-01-01",
  total: 1,
  collectors: 1,
  week: 1,
  holders: 1,
  highest: null,
  moments: [latest],
  next: null,
};

async function prepare(page: Page, server: ServerFnMock, expired = false) {
  await page.addInitScript(
    (token) => {
      localStorage.setItem("wwbh:member-token", token);
      localStorage.setItem("wwbh:member-name", "Alice Ace");
    },
    `m.p-alice.${Date.now() + (expired ? -60000 : 3_600_000)}.signature`,
  );
  server.set("getPullSummary", summary);
  server.set("getPullHistory", activity);
  server.set("getPullMoment", latest);
  server.set("getMyCardStats", {
    cards: [
      {
        eventParticipantId: "ep-alice",
        pullCount: 2,
        edition: "gold",
        firstPulledAt: "2027-02-01T10:00:00Z",
      },
    ],
    packsOpened: 2,
    firstPackOn: "2027-02-01",
  });
}

const drawer = (page: Page) => page.getByRole("dialog", { name: /Who pulled you/i });
const camera = (page: Page) => page.getByRole("button", { name: /Who pulled you/i });
const acknowledged = (server: ServerFnMock) =>
  server.calls.some((call) => call.includes("acknowledgePulls"));

for (const dust of [true, false]) {
  test(`independent You cue with ${dust ? 5 : 4} tabs, Back and keyboard focus`, async ({
    page,
    server,
  }) => {
    await prepare(page, server);
    server.set("getActiveEvent", { ...BUNDLE.event, dust_enabled: dust });
    if (dust) server.set("getDustBalance", { balance: 245 });
    await page.goto("/you");
    await expect(camera(page)).toContainText("Alex pulled you today");
    const glyph = page.getByRole("link", { name: /You — new activity in Who pulled you/iu });
    await expect(glyph.locator(".nf-tab-dot")).toBeVisible();
    await expect(page.getByRole("navigation").getByRole("link")).toHaveCount(dust ? 5 : 4);
    expect(acknowledged(server)).toBe(false);
    server.set("acknowledgePulls", { ok: true });
    server.set("pullDevice", { status: "unavailable" });
    await camera(page).focus();
    await page.keyboard.press("Enter");
    await expect(drawer(page)).toBeVisible();
    await expect.poll(() => acknowledged(server)).toBe(true);
    await drawer(page)
      .getByRole("button", { name: /Pull alerts/ })
      .click();
    await expect(page.getByText(/Push alerts aren’t available/u)).toBeVisible();
    await page.goBack();
    await expect(drawer(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer(page)).toHaveCount(0);
    await expect(camera(page)).toBeFocused();
  });
}

test("a push destination opens the same protected copy and Back returns through history to You", async ({
  page,
  server,
}) => {
  await prepare(page, server);
  server.set("acknowledgePulls", { ok: true });
  await page.goto("/you?view=pulls");
  await drawer(page).getByRole("button", { name: "See my card" }).click();
  await expect(page.getByTestId("card-viewer")).toBeVisible();
  await expect(
    page.getByTestId("card-viewer").getByRole("heading", { name: /Alice Ace/iu }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/you\?view=pulls$/);
  await page.goBack();
  await expect(drawer(page).getByRole("button", { name: "See my card" })).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(/\/you$/);
  await expect(camera(page)).toBeVisible();
});

test("a failed pull read offers retry and a lost entitlement never reaches the viewer", async ({
  page,
  server,
}) => {
  await prepare(page, server);
  server.fail("getPullHistory", "simulated read failure");
  await page.goto("/you?view=pulls");
  const retry = drawer(page).getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  expect(acknowledged(server)).toBe(false);
  server.set("acknowledgePulls", { ok: true });
  server.recover("getPullHistory");
  server.set("getPullMoment", null);
  await retry.click();
  await drawer(page).getByRole("button", { name: "See my card" }).click();
  await expect(page.getByText(/isn’t available in your Vault/u)).toBeVisible();
  await expect(page.getByTestId("card-viewer")).toHaveCount(0);
  await page.getByRole("button", { name: "Back to pulls" }).click();
  await expect(drawer(page)).toBeVisible();
});

test("an expired deep link remains an ordinary You page", async ({ page, server }) => {
  await prepare(page, server, true);
  await page.goto("/you?view=pulls");
  await expect(page.getByRole("heading", { name: /Personal/i })).toBeVisible();
  await expect(drawer(page)).toHaveCount(0);
  await expect(camera(page)).toHaveCount(0);
  expect(server.calls.some((name) => name.includes("getPullHistory"))).toBe(false);
});

test("200% type, grouped pulls, separate anonymous pages and a reachable last action", async ({
  page,
  server,
}) => {
  await prepare(page, server);
  server.set("acknowledgePulls", { ok: true });
  server.set("pullDevice", { status: "unavailable" });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const grouped = { ...latest, name: "AlexandriaWinterbourneWellington", count: 2 };
  server.set("getPullHistory", { ...activity, total: 3, moments: [grouped], next: "fixture-tail" });
  await page.goto("/you?view=pulls");
  await page.addStyleTag({ content: "html {font-size:200% !important}" });
  const sheet = drawer(page);
  await expect(sheet.getByText(/Wellington pulled you twice/i)).toBeVisible();
  await sheet.getByRole("button", { name: /Show your card/ }).click();
  await expect(sheet.getByText("See my card")).toBeVisible();
  server.set("getPullHistory", {
    ...activity,
    moments: [{ ...latest, key: "fixture-tail", day: "2027-03-14", name: null, cards: [] }],
  });
  await sheet.getByRole("button", { name: "Show more" }).click();
  await expect(sheet.getByText("Someone pulled you", { exact: true })).toHaveCount(1);
  expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await sheet.getByRole("button", { name: /Pull alerts/ }).click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(sheet).toBeVisible();
});
