// Scanning the code at a party, on a phone that has never been here and on one that has.
import { expect, LEAGUE_DAY, SECRET_CARD, test } from "./fixtures";

const LINK = "/party?pass=TESTC0DE99";

test("a phone nobody knows gets on the list by itself, and is offered a name", async ({
  page,
  server,
}) => {
  const promise = { day: LEAGUE_DAY, cards: 5, promised: 3 };
  server.set("checkInToParty", { ok: true, lateCardIds: [], promise });
  await page.goto(LINK);
  await expect(page.getByRole("heading", { name: "You're on the list" })).toBeVisible();
  // Told here, to somebody who is on it, and by the numbers the pack is set up with.
  await expect(page.getByText(/five cards, and at least three of them are from/)).toBeVisible();
  await expect(page.getByRole("link", { name: /collect as a friend/i })).toBeVisible();
  await page.getByRole("link", { name: "Open today's pack" }).click();
  await expect(page).toHaveURL(/\/players\/pack$/);
});

test("a code that was read out can be typed", async ({ page, server }) => {
  server.set("checkInToParty", { ok: true, lateCardIds: [], promise: null });
  await page.goto("/party");
  await expect(page.getByText("Check in to unlock party cards in your packs.")).toBeVisible();
  const go = page.getByRole("button", { name: "Put me on the list" });
  // What is typed before the page is awake is lost, and the button stays off.
  await expect(async () => {
    await page.getByRole("textbox", { name: "Party code" }).fill("testc0de99");
    await expect(go).toBeEnabled({ timeout: 1_000 });
  }).toPass();
  await go.click();
  await expect(page.getByRole("heading", { name: "You're on the list" })).toBeVisible();
  await expect(page).toHaveURL(/\/party\?pass=TESTC0DE99$/);
});

test("a pack that was opened too early is made good with cards turned over there", async ({
  page,
  server,
}) => {
  await page.addInitScript(
    (token) => {
      localStorage.setItem("wwbh:member-token", token);
      localStorage.setItem("wwbh:member-name", "Alice Ace");
    },
    `m.p-alice.${Date.now() + 60 * 60_000}.signature`,
  );
  const second = { ...SECRET_CARD, id: "secret-tess", name: "Tess The Tent" };
  server.set("checkInToParty", {
    ok: true,
    lateCardIds: [second.id, SECRET_CARD.id],
    promise: null,
  });
  const cards = [SECRET_CARD, second].map((card) => ({ ...card, count: 1 }));
  server.set("getMySecrets", { cards, pulled: 2 });
  await page.goto(LINK);
  const turn = page.getByRole("button", { name: "Turn them over" });
  await turn.click();
  const room = page.getByRole("dialog", { name: "Your card from the party" });
  for (const { name } of [second, SECRET_CARD]) {
    await expect(room.getByRole("heading", { name })).toBeVisible();
    await room.getByRole("button", { name: "Nice" }).click();
  }
  await expect(room).toBeHidden();
  await expect(turn).toBeFocused();
});
