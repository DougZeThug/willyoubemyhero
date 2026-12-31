// Leaving a screen and coming back to it as it was.
//
// The unit tests hold the pieces to what they remember. Only a browser has the thing it all
// hangs on, a real history: which entry a page is, what the phone's Back does, and that a link
// which says where it goes ends up there and not on a second copy of the screen.
import type { Page } from "@playwright/test";
import { BUNDLE, expect, SECRET_CARD, test } from "./fixtures";

const MEMBER_KEY = "wwbh:member-token";

async function asMember(page: Page) {
  await page.addInitScript(
    ([key, token]) => {
      localStorage.setItem(key, token);
      localStorage.setItem("wwbh:member-name", "Alice Ace");
    },
    [MEMBER_KEY, `m.p-alice.${Date.now() + 60 * 60_000}.signature`] as const,
  );
}

const OWNS_ALICE = {
  cards: [
    {
      eventParticipantId: "ep-alice",
      pullCount: 1,
      edition: "gold",
      firstPulledAt: "2026-07-28T10:00:00Z",
    },
  ],
  packsOpened: 1,
  firstPackOn: "2026-07-28",
};

/** The vault, awake, with something typed into its search. */
async function searchedFor(page: Page, name: string) {
  await page.goto("/players");
  // A tile is there once the page is: the header ships in the SSR html and answers nothing yet.
  await expect(page.getByRole("link", { name: /^Alice Ace/ })).toBeVisible();
  await page.getByRole("button", { name: "Find in your vault" }).click();
  await page.getByRole("searchbox").fill(name);
  await expect(page.getByRole("link", { name: /^(Alice Ace|Bob Blitz)/ })).toHaveCount(1);
}

test.describe("a search in the vault", () => {
  for (const [name, whose] of [
    ["Alice", "a card you have"],
    ["Bob", "a locked one"],
  ] as const) {
    test(`is still there after looking at ${whose}`, async ({ page, server }) => {
      await asMember(page);
      server.set("getMyCardStats", OWNS_ALICE);
      await searchedFor(page, name);
      const result = page.getByRole("link", { name: new RegExp(`^${name} `) });
      const there = async () => {
        await expect(page).toHaveURL(/\/players\/?$/);
        await expect(page.getByRole("searchbox")).toHaveValue(name);
        await expect(page.getByRole("link", { name: /^(Alice Ace|Bob Blitz)/ })).toHaveCount(1);
        // Back on the card that was opened, for whoever is on a keyboard.
        await expect(result).toBeFocused();
      };

      await result.click();
      await expect(page.getByTestId("card-viewer")).toBeVisible();
      // A name somebody typed is not for a link that may be sent to somebody else.
      expect(new URL(page.url()).search).not.toContain(name);
      await page.getByTestId("card-viewer").getByRole("button", { name: "Vault" }).click();
      await there();

      await result.click();
      await expect(page.getByTestId("card-viewer")).toBeVisible();
      await page.goBack();
      await there();

      // And clearing it leaves the binder as it was before.
      await page.getByRole("searchbox").fill("");
      await expect(page.getByRole("link", { name: /^(Alice Ace|Bob Blitz)/ })).toHaveCount(2);
    });
  }

  test("does not follow somebody to a vault they open afresh", async ({ page, server }) => {
    await asMember(page);
    server.set("getMyCardStats", OWNS_ALICE);
    await searchedFor(page, "Alice");
    await page.reload();
    await expect(page.getByRole("link", { name: /^Alice Ace/ })).toBeVisible();
    await expect(page.getByRole("searchbox")).toHaveCount(0);
  });
});

test.describe("the player code form", () => {
  for (const [from, label] of [
    ["/players/trade", "Back to Trade"],
    ["/players/shop", "Back to the Market"],
    ["/you", "Back to your pass"],
    ["/players", "Back to the vault"],
  ] as const) {
    test(`opened from ${from} goes back there`, async ({ page, server }) => {
      // The Market is only open with dust on.
      server.set("getActiveEvent", { ...BUNDLE.event, dust_enabled: true });
      await page.goto(from);
      const door = page.getByRole("link", { name: /I have a player code/ }).first();
      // Again until it takes: the link ships in the SSR html, before anything is listening. But
      // not from the far side of it, where there is no such link: a press that has worked can
      // still be told that it ran out of time.
      await expect(async () => {
        if (new URL(page.url()).pathname !== "/claim") await door.click({ timeout: 2_000 });
        await expect(page.getByRole("heading", { name: "Claim your player" })).toBeVisible({
          timeout: 2_000,
        });
      }).toPass();
      await page.getByRole("link", { name: label }).click();
      await expect(page).toHaveURL(new RegExp(`${from}/?$`));
    });
  }
});

test.describe("the Showcase", () => {
  test("holds one print up large with the rest of the app away, and Back puts it down", async ({
    page,
    server,
  }) => {
    await asMember(page);
    server.set("getMyCardStats", OWNS_ALICE);
    server.set("getMySecrets", { cards: [{ ...SECRET_CARD, count: 1 }], pulled: 1 });
    await searchedFor(page, "Alice");
    // A search puts the fan away, and its Show with it. The other way there is always there.
    await page.getByRole("button", { name: "View", exact: true }).click();
    await page.getByRole("button", { name: /^Showcase/ }).click();

    const stage = page.getByRole("dialog", { name: "Showcase" });
    await expect(stage).toBeVisible();
    const print = (await stage.getByTestId("card-viewer-card").boundingBox())!;
    const screen = page.viewportSize()!;
    // Nothing cut off on either side, and as wide as a phone lets it be.
    expect(print.x).toBeGreaterThanOrEqual(0);
    expect(print.x + print.width).toBeLessThanOrEqual(screen.width);
    expect(print.y + print.height).toBeLessThanOrEqual(screen.height);
    if (screen.width < 500 && screen.height > 650) expect(print.width).toBeGreaterThan(260);
    // Nobody is offered a way into the rest of the app over it.
    const reachable = () =>
      page
        .locator('a[href^="/players/trade"]')
        .evaluateAll((links) => links.filter((link) => !link.closest("[inert]")).length);
    await expect.poll(reachable).toBe(0);

    await stage.getByRole("button", { name: "Show Alice Ace" }).click();
    await expect(stage.getByRole("button", { name: "Show Alice Ace" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await page.goBack();
    await expect(stage).toHaveCount(0);
    await expect(page.getByRole("searchbox")).toHaveValue("Alice");
    await expect(page.getByRole("button", { name: "View", exact: true })).toBeFocused();
  });
});

/** Everything the page has said so far, a screenful for each frame that read differently. */
async function overheard(page: Page) {
  await page.addInitScript(() => {
    const said = ((window as unknown as { said: string[] }).said = []) as string[];
    const listen = () => {
      const words = document.body?.innerText ?? "";
      if (words !== said.at(-1)) said.push(words);
      requestAnimationFrame(listen);
    };
    requestAnimationFrame(listen);
  });
  return () => page.evaluate(() => (window as unknown as { said: string[] }).said);
}

test.describe("the first seconds of a visit", () => {
  // Whichever of the answers is the last one in, and none.
  for (const late of [null, "getEventBundle", "getMySecrets"] as const) {
    test(`never call a member a guest, ${late ?? "nothing"} being late`, async ({
      page,
      server,
    }) => {
      await asMember(page);
      server.set("getMyCardStats", OWNS_ALICE);
      server.set("getMySecrets", { cards: [{ ...SECRET_CARD, count: 1 }], pulled: 1 });
      if (late) server.delay(late, 1200);
      const said = await overheard(page);
      await page.goto("/players");
      await expect(page.getByRole("button", { name: "Show your Showcase" })).toBeVisible();
      await expect(page.getByRole("link", { name: /^Alice Ace/ })).toBeVisible();
      // Read as it was heard: the notice was there and gone within the first second.
      for (const words of await said()) expect(words).not.toMatch(/guest|saved on this device/i);
    });
  }

  test("call nobody a guest before there is anybody to ask", async ({ request }) => {
    // What the server sends is what everybody reads until the page wakes up.
    for (const at of ["/players", "/you"]) {
      const words = (await (await request.get(at)).text())
        .replace(/<(script|style)[\s\S]*?<\/\1>/g, "")
        .replace(/<[^>]+>/g, " ");
      expect(words, at).toMatch(/my vault|collector pass/i);
      expect(words, at).not.toMatch(/guest|saved on this device/i);
    }
  });

  test("tell a guest that they are one, once that is known", async ({ page, server }) => {
    void server;
    await page.goto("/you");
    const pass = page.getByRole("region", { name: "Collector pass" });
    await expect(pass.getByText("Guest pass")).toBeVisible();
    await expect(pass.getByRole("heading", { level: 1, name: "Guest" })).toBeVisible();
  });
});
