// The gold arrow at the end of the seam, grabbed where it is painted.
//
// By coordinate and never by element: the arrow stands half beside the pack, and the bug this is
// about was a drag that began on it and landed next to the button. An event sent straight to the
// button is one no finger can send.
import type { Page } from "@playwright/test";
import {
  expect,
  FOIL_MODULE,
  LEAGUE_DAY,
  sealedPack,
  serverFnName,
  test,
  type ServerFnMock,
} from "./fixtures";

type Box = { x: number; y: number; width: number; height: number };

const standStep = (page: Page) => page.getByTestId("stand-step");

const WIDTHS = [
  [320, 640],
  [393, 852],
  [430, 932],
] as const;

/** How often this page asked the server for its pack. */
function openings(page: Page) {
  const seen = { count: 0 };
  page.on("request", (r) => {
    if (serverFnName(r.url()).includes("openPack")) seen.count++;
  });
  return seen;
}

async function atThePack(page: Page) {
  await page.goto("/players/pack");
  await expect(sealedPack(page)).toBeVisible();
  await expect(page.getByTestId("collected-count")).not.toHaveText(/—/);
  await expect(page.getByRole("button", { name: "Tear open", exact: true })).toBeEnabled();
  const box = async (selector: string) => (await page.locator(selector).last().boundingBox())!;
  return { arrow: await box(".nf-grip > i"), pack: (await sealedPack(page).boundingBox())! };
}

async function drag(page: Page, from: number, y: number, to: number) {
  await page.mouse.move(from, y);
  await page.mouse.down();
  await page.mouse.move(to, y - 8, { steps: 10 });
  await page.mouse.up();
}

const middle = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const STARTS: [string, (arrow: Box, pack: Box) => number][] = [
  ["the middle of the arrow", (arrow) => middle(arrow).x],
  ["the outer left edge of the arrow", (arrow) => arrow.x + 2],
  ["the seam inside the pack", (_, pack) => pack.x + 24],
];

for (const [width, height] of WIDTHS) {
  for (const [where, start] of STARTS) {
    test(`tears from ${where} at ${width}px, for one opening`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const opened = openings(page);
      const { arrow, pack } = await atThePack(page);
      await drag(page, start(arrow, pack), middle(arrow).y, pack.x + pack.width * 0.97);
      await expect(sealedPack(page)).toBeHidden();
      await expect(standStep(page)).toHaveText("1 / 3");
      expect(opened.count).toBe(1);
    });
  }
}

test("a pull on the arrow that stops short opens nothing, and the next one does", async ({
  page,
}) => {
  const opened = openings(page);
  const { arrow, pack } = await atThePack(page);
  const { x, y } = middle(arrow);
  await drag(page, x, y, x + pack.width * 0.3);
  await expect(sealedPack(page)).toBeVisible();
  expect(opened.count).toBe(0);
  await drag(page, x, y, pack.x + pack.width * 0.97);
  await expect(sealedPack(page)).toBeHidden();
  await expect(standStep(page)).toHaveText("1 / 3");
  expect(opened.count).toBe(1);
});

// With a real finger, because a mouse has no swipe back. It used to land on the Vault.
test("a pull that starts beside the pack stays on the page", async ({ page, hasTouch }) => {
  test.skip(!hasTouch, "Only a finger swipes back.");
  await page.goto("/players");
  const { pack } = await atThePack(page);
  const finger = await page.context().newCDPSession(page);
  const touch = (
    type: "touchStart" | "touchMove" | "touchEnd",
    points: { x: number; y: number }[],
  ) => finger.send("Input.dispatchTouchEvent", { type, touchPoints: points });
  const y = pack.y + pack.height / 2;
  await touch("touchStart", [{ x: 8, y }]);
  for (let step = 1; step <= 12; step++) await touch("touchMove", [{ x: 8 + step * 26, y }]);
  await touch("touchEnd", []);
  // Long enough for a page to have gone, had it been going.
  await page.waitForTimeout(700);
  await expect(page).toHaveURL(/\/players\/pack$/);
  await expect(sealedPack(page)).toBeVisible();
});

test("quick taps on the arrow open one pack", async ({ page }) => {
  const opened = openings(page);
  const { arrow } = await atThePack(page);
  const { x, y } = middle(arrow);
  await page.mouse.click(x, y, { clickCount: 3, delay: 10 });
  await expect(standStep(page)).toHaveText("1 / 3");
  expect(opened.count).toBe(1);
});

test("the foil pack tears from the arrow's outer edge", async ({ page }) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.unroute(FOIL_MODULE);
  const opened = openings(page);
  await page.goto("/players/pack");
  // Not every CI Chromium has one.
  const webgl2 = await page.evaluate(
    () => document.createElement("canvas").getContext("webgl2") !== null,
  );
  test.skip(!webgl2, "This browser has no WebGL2.");
  await expect(page.getByTestId("foil-pack")).toBeVisible();
  await expect(page.getByTestId("collected-count")).not.toHaveText(/—/);
  const arrow = (await page.locator(".nf-grip > i").last().boundingBox())!;
  const pack = (await sealedPack(page).boundingBox())!;
  // The arrow nudges six pixels, so its painted edge is read a hand's breadth further in.
  await drag(page, arrow.x + 6, middle(arrow).y, pack.x + pack.width * 0.97);
  await expect(standStep(page)).toHaveText("1 / 3", { timeout: 30_000 });
  expect(opened.count).toBe(1);
});

test("a pack opened on another phone is replayed, and says so", async ({ page, server }) => {
  openedElsewhere(server);
  await page.goto("/players/pack");
  await expect(page.getByRole("heading", { name: "Already opened" })).toBeVisible();
  await expect(page.getByText("The same cards come out again.")).toBeVisible();
  await page.getByRole("button", { name: "Replay today's pack" }).click();
  await expect(standStep(page)).toHaveText("1 / 3");
});

function openedElsewhere(server: ServerFnMock) {
  server.set("getPackStatus", {
    claimed: true,
    day: LEAGUE_DAY,
    openedToday: true,
    dealable: true,
    secretsOwned: 0,
    resetsAt: new Date(Date.now() + 6 * 36e5).toISOString(),
  });
}
