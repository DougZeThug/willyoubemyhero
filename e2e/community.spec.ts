// CI only. The three browser identities share only a synthetic server model.
// The database suite exercises the same journey against the real RPC.
import type { Page } from "@playwright/test";
import type { Choice, CommunityInput, Story } from "../src/lib/community";
import {
  test,
  expect,
  stubServerFns,
  LEAGUE_DAY,
  tearPack,
  turnCard,
  swipeNext,
  packRecap,
  packResponse,
  rosterSlot,
  secretSlot,
  SECRET_CARD,
} from "./fixtures";

const key = "07000000-0000-4000-8000-000000000001";
const headline = "Ryan Pham pulled a Mythic.";
async function identify(page: Page, name: string) {
  await page.addInitScript(
    (token) => localStorage.setItem("wwbh:member-token", token),
    `m.${name}.${Date.now() + 3600000}.signature`,
  );
}
test("a deliberate post, two responses and withdrawal across three member sessions", async ({
  page,
  context,
  server,
}) => {
  test.setTimeout(180000);
  const choices = new Map<string, Choice>();
  let visible = false,
    removed = false,
    posts = 0,
    previews = 0;
  const handler = (me: string) => (input: CommunityInput) => {
    const mine = me === "ryan";
    const count = (choice: Choice) => [...choices.values()].filter((c) => c === choice).length;
    const story = (): Story => ({
      key,
      kind: "mythic",
      day: LEAGUE_DAY,
      headline,
      mine,
      reaction: {
        choice: choices.get(me) ?? null,
        version: choices.size,
        cheer: count("cheer"),
        frame: count("frame"),
        sign: count("sign"),
      },
    });
    switch (input.action) {
      case "summary":
        return {
          scope: key,
          enabled: true,
          trades: false,
          reactions: true,
          privacy: mine,
          key: visible ? key : null,
          detail: visible ? (mine ? "2 reactions to your pull" : headline) : null,
        };
      case "preview":
        previews++;
        return !mine || removed
          ? null
          : { kind: "mythic", headline, token: visible ? null : key, posted: visible ? key : null };
      case "post":
        posts++;
        visible = true;
        return story();
      case "list":
        return {
          today: LEAGUE_DAY,
          stories: visible ? [story()] : [],
          head: null,
          next: null,
          newer: false,
        };
      case "react":
        if (!visible || mine) return null;
        if (input.choice) choices.set(me, input.choice);
        else choices.delete(me);
        return story();
      case "remove":
        visible = false;
        removed = true;
        return { ok: true };
      default:
        return null;
    }
  };
  // Separate storage contexts, with the same intercepted service.
  const browser = context.browser();
  if (!browser) throw new Error("The journey needs separate browser contexts");
  const cards = [
    rosterSlot("ep-alice"),
    rosterSlot("ep-bob"),
    secretSlot({ card: { ...SECRET_CARD, tier: "mythic" } }),
  ];
  const reader = async (name: string) => {
    const phone = await browser.newPage({
      baseURL: test.info().project.use.baseURL,
      reducedMotion: "reduce",
      viewport: { width: 390, height: 844 },
    });
    const mock = await stubServerFns(phone);
    mock.set("getCommunitySummary", handler(name));
    mock.set("communityRequest", handler(name));
    if (name === "ryan") {
      mock.set("getPackStatus", {
        claimed: true,
        day: LEAGUE_DAY,
        openedToday: true,
        dealable: true,
        secretsOwned: 0,
        resetsAt: `${LEAGUE_DAY}T04:00:00Z`,
      });
      mock.set("openPack", packResponse(cards, { fresh: false }));
    }
    await identify(phone, name);
    return phone;
  };
  const annie = await reader("annie"),
    third = await reader("third");
  try {
    await identify(page, "ryan");
    await page.emulateMedia({ reducedMotion: "reduce" });
    server.set("getCommunitySummary", handler("ryan"));
    server.set("communityRequest", handler("ryan"));
    server.set("openPack", packResponse(cards));
    await page.goto("/players/pack");
    await tearPack(page);
    for (let i = 0; i < 2; i++) {
      await turnCard(page);
      await swipeNext(page);
    }
    await expect(page.getByTestId("stand-step")).toHaveText("3 / 3");
    await annie.goto("/community");
    await expect(annie.getByText("Quiet week")).toBeVisible();
    expect(previews).toBe(0);
    await page.getByRole("button", { name: /reveal all/iu }).click();
    await expect(packRecap(page)).toBeVisible();
    const post = page.getByRole("button", { name: /Post highlight.*Preview/u });
    await post.click();
    await expect(page.getByRole("dialog").getByText(headline)).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(posts).toBe(0);
    await page.getByRole("button", { name: "Share pack" }).click();
    await expect(page.getByRole("dialog", { name: "Share this pack" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(posts).toBe(0);
    await post.click();
    server.delay("communityRequest", 350);
    await page.getByRole("dialog").getByRole("button", { name: "Post highlight" }).dblclick();
    await expect(page.getByRole("link", { name: /View in What’s Happening/u })).toBeVisible();
    expect(posts).toBe(1);
    const replay = await reader("ryan");
    try {
      await replay.goto("/players/pack");
      await tearPack(replay);
      await expect(replay.getByText("View in What’s Happening")).toHaveCount(0);
      await replay.getByRole("button", { name: /reveal all/iu }).click();
      await expect(replay.getByRole("link", { name: /View in What’s Happening/u })).toBeVisible();
      expect(posts).toBe(1);
    } finally {
      await replay.close();
    }
    const respond = async (phone: Page, label: string) => {
      await phone.getByRole("button", { name: /^(React|Frame it|Sign it) —/u }).click();
      await phone
        .getByRole("dialog")
        .getByRole("button", { name: new RegExp(label) })
        .click();
      await expect(phone.getByRole("dialog")).toHaveCount(0);
    };
    await annie.reload();
    await respond(annie, "Frame it");
    await third.goto("/community");
    await respond(third, "Cheer");
    await page.goto("/you");
    await page.getByText("2 reactions to your pull").click();
    await expect(page.getByText(/1 Cheer.*1 Frame it/u)).toBeVisible();
    await expect(page.getByRole("button", { name: /^React —/u })).toHaveCount(0);
    await respond(annie, "Sign it");
    await respond(annie, "Remove reaction");
    expect([...choices.values()]).toEqual(["cheer"]);
    await annie.getByRole("button", { name: /^React —/u }).click();
    await page.getByRole("button", { name: /^Remove —/u }).click();
    await page.getByRole("button", { name: "Remove highlight" }).click();
    await expect(page.getByText("Quiet week")).toBeVisible();
    await annie.getByRole("button", { name: /Frame it/u }).click();
    // The rejected save itself must drop the stale row, even before a reload.
    await expect(annie.getByText("Quiet week")).toBeVisible();
    await annie.reload();
    await expect(annie.getByText("Quiet week")).toBeVisible();
  } finally {
    await annie.close();
    await third.close();
  }
});
test("a direct guest visit has an exit and no community request", async ({ page, server }) => {
  await page.goto("/community");
  await expect(page.getByRole("link", { name: "Back to You" })).toHaveAttribute("href", "/you");
  expect(
    server.calls.some(
      (name) => name.includes("communityRequest") || name.includes("getCommunitySummary"),
    ),
  ).toBe(false);
});
