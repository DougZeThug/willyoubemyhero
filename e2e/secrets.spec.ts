// A secret in the pack.
//
// Server functions are stubbed, so what is exercised here is everything the
// browser owns: that a secret takes an ordinary slot on the stand and gets its
// own production there, what survives a reload, what a duplicate and a better
// copy say, and — the point of the whole feature — that the vault shows only
// what you pulled and never hints at what you did not.
import {
  BEEN_BEFORE,
  test,
  expect,
  BUNDLE,
  DEFAULT_PACK_IDS,
  LEAGUE_DAY,
  leagueDayAt,
  packRecap,
  packResponse,
  PLAYERS,
  rosterSlot,
  SECRET_CARD,
  sealedPack,
  secretSlot,
  serverFnName,
  tearPack,
  type ServerFnMock,
  swipeNext,
  turnCard,
} from "./fixtures";
import type { Page } from "@playwright/test";

const MEMBER_KEY = "wwbh:member-token";

/** Sign the device in as a member, the way an already-claimed phone arrives. */
async function asMember(page: Page, participantId = "p-alice") {
  await page.addInitScript(
    ([key, token]) => {
      localStorage.setItem(key, token);
      localStorage.setItem("wwbh:member-name", "Alice Ace");
      localStorage.setItem("wwbh:was-member", "1");
    },
    [MEMBER_KEY, `m.${participantId}.${Date.now() + 60 * 60_000}.signature`] as const,
  );
}

/** A copy the vault holds, and what a member's own list says when these are all of them. */
const spareOf = (cardId: string, pullId: string, tier = "common") => ({ pullId, cardId, name: "", artUrl: null, tier, lastCopy: false, collection: null, viewerOwns: true }); // prettier-ignore
/** All of them, each saying whether it is the only one of its card, as the server has them say. */
const holding = (...mine: ReturnType<typeof spareOf>[]) => {
  const secrets = mine.map((s) => ({ ...s, lastCopy: mine.filter((o) => o.cardId === s.cardId).length === 1 })); // prettier-ignore
  return { participantId: "p-alice", ownedRoster: [], roster: [], secrets, blocked: [] };
};

/** Deal a pack with the secret in the middle slot. */
function withSecret(
  server: ServerFnMock,
  over: { slot?: Record<string, unknown>; status?: Record<string, unknown> } = {},
) {
  server.set("getPackStatus", {
    claimed: true,
    day: LEAGUE_DAY,
    openedToday: false,
    dealable: true,
    secretsOwned: 1,
    resetsAt: `${LEAGUE_DAY}T04:00:00Z`,
    ...(over.status ?? {}),
  });
  server.set(
    "openPack",
    packResponse([rosterSlot("ep-alice"), secretSlot(over.slot ?? {}), rosterSlot("ep-bob")]),
  );
  // And it is theirs: what the receipt says about a copy is what this list says.
  server.set("getTradeSpares", {
    ...holding(spareOf(SECRET_CARD.id, "pull-today")),
    ownedRoster: ["ep-alice", "ep-bob"].map((ep) => ({
      copyId: `copy-${ep}`,
      eventParticipantId: ep,
      edition: "standard",
      assertedBy: "server",
      source: "pull",
      pulledOn: LEAGUE_DAY,
      viewerOwns: true,
    })),
  });
}

/** Today's pack row out of IndexedDB, for the parts of it the server never sees. */
function packRow(page: Page) {
  return page.evaluate(
    () =>
      new Promise<{
        ids: string[];
        cards?: { kind: string; id: string }[];
        revealed: number[];
        pendingCompletions?: number[];
      } | null>((resolve) => {
        const open = indexedDB.open("wwbh-cards", 2);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("pack-state")) return resolve(null);
          const req = db.transaction("pack-state").objectStore("pack-state").get("today");
          req.onsuccess = () => resolve(req.result ?? null);
          req.onerror = () => resolve(null);
        };
        open.onerror = () => resolve(null);
      }),
  );
}

/** Run the whole reveal sequence: the stand turns the cards one at a time without the taps. */
async function revealAll(page: Page) {
  await page.getByRole("button", { name: /reveal all/i }).click();
}

/** The recap's line for each card, stamps and all. */
const packRecord = (page: Page) => page.getByRole("region", { name: "Pack record" });

const deals = (server: ServerFnMock) => server.calls.filter((c) => c.includes("openPack")).length;

test.describe("a secret in the pack", () => {
  test("a claimed member gets a secret in its slot, and the row files it as one", async ({
    page,
    server,
  }) => {
    await asMember(page);
    withSecret(server);
    await page.goto("/players/pack");
    await tearPack(page);
    await revealAll(page);

    await expect(packRecap(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(SECRET_CARD.name).first()).toBeVisible();
    await expect(page.getByTestId("pack-tally")).toHaveText("3 new prints in your Vault");

    // The row knows the shape of the pack — which slot was the secret — and the
    // roster ids alone are what `ids` still carries, for the claim and the
    // unrecorded row that name roster cards.
    const state = (await packRow(page))!;
    expect(state.cards?.map((c) => c.kind)).toEqual(["roster", "secret", "roster"]);
    expect(state.ids).toEqual(["ep-alice", "ep-bob"]);
    expect(state.ids).not.toContain(SECRET_CARD.id);
  });

  test("an unclaimed guest gets one too, not a wall", async ({ page, server }) => {
    // Guests are in the garden holding a beer as well, so they get a
    // server-minted identity and whatever the pack holds. What they never get
    // is a gate.
    withSecret(server);
    await page.goto("/players/pack");
    await tearPack(page);
    await revealAll(page);

    await expect(page.getByText(SECRET_CARD.name).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("link", { name: /claim your player/i })).toHaveCount(0);
  });

  test("says nothing about secrets on a pack without one", async ({ page }) => {
    // The default deal: three roster cards. Nothing on the screen may admit
    // that a secret could have been here — an empty slot announces a set.
    await page.goto("/players/pack");
    await tearPack(page);
    await revealAll(page);
    await expect(packRecap(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/not on the roster/i)).toHaveCount(0);
    await expect(page.getByText(/today's pack\. next pack/i)).toBeVisible();
  });

  test("re-reads the same pack after a reload rather than dealing again", async ({
    page,
    server,
  }) => {
    await asMember(page);
    withSecret(server);
    await page.goto("/players/pack");
    await tearPack(page);
    await revealAll(page);
    // The whole sequence, not just the secret's turn: a reload in the middle of
    // it tests a resume of a half-turned pack instead.
    await expect(packRecap(page)).toBeVisible({ timeout: 30_000 });
    const before = deals(server);
    expect(before).toBeGreaterThan(0);

    await page.reload();
    await expect(sealedPack(page)).toBeHidden();
    // A fresh load asks again — a secret's art is signed and expires — and the
    // server answers the same pack. What must not happen is the reveal
    // resetting: every card is still turned, on the finished pack.
    await expect.poll(() => deals(server)).toBeGreaterThan(before);
    await expect(packRecap(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(SECRET_CARD.name).first()).toBeVisible();
  });

  test("tapping try again after a failed deal actually deals", async ({ page, server }) => {
    await asMember(page);
    withSecret(server);
    server.fail("openPack", "offline");
    await page.goto("/players/pack");
    await tearPack(page);

    const retry = page.getByTestId("pack-retry");
    await expect(retry).toBeVisible({ timeout: 20_000 });

    server.recover("openPack");
    const before = deals(server);
    await retry.click();

    await expect.poll(() => deals(server)).toBeGreaterThan(before);
    await expect(page.getByTestId("stand-step")).toHaveText("1 / 3", { timeout: 20_000 });
  });

  test("keeps the set-complete ceremony across a reload before the card is turned", async ({
    page,
    server,
  }) => {
    // The most earned moment in the game, and it was being swallowed by a
    // refresh. The deal answers with the completed set at the TEAR, but the
    // ceremony deliberately waits until the secret has been turned over — you
    // see which card it was, and only then that it was the last one. Everything
    // in that gap lived in memory. The row now remembers that a ceremony is
    // owed, and the server repeats which set it was on every replay.
    test.slow();
    await asMember(page);
    withSecret(server, {
      slot: {
        completedCollection: {
          collection: "pets",
          label: "Pets Of The League",
          size: 9,
          completedOn: LEAGUE_DAY,
        },
      },
    });

    await page.goto("/players/pack");
    await tearPack(page);
    // The deal fires off the tear, so by here the completion has landed and been
    // parked against the secret's slot — and the card has not been turned.
    await expect.poll(async () => (await packRow(page))?.pendingCompletions).toEqual([1]);
    const beforeReload = deals(server);

    await page.reload();
    await expect(sealedPack(page)).toBeHidden();
    // Still owed, on a page that has only just asked again.
    await expect.poll(() => deals(server)).toBeGreaterThan(beforeReload);
    expect((await packRow(page))?.pendingCompletions).toEqual([1]);

    await revealAll(page);
    const ceremony = page.getByTestId("collection-complete");
    await expect(ceremony).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Pets Of The League/i).first()).toBeVisible();
    // Once. Two of these on top of each other is one nobody can read, which is
    // what marking the trophy at deal time exists to prevent.
    await expect(ceremony).toHaveCount(1);
    // And the row lets go of it, so tomorrow's reload does not replay it.
    await expect.poll(async () => (await packRow(page))?.pendingCompletions).toBeUndefined();
  });

  test("plays a set-complete ceremony a reload caught after the card was turned", async ({
    page,
    server,
  }) => {
    // The far side of the boundary the test above stops at. A reload BEFORE the
    // card is turned comes back to a `revealAt` that still has it to turn, so
    // the ceremony rides along. A reload in the beat AFTER — between the card
    // landing and the set closing behind it — comes back with the index already
    // in `revealed`, which is the very first thing `revealAt` refuses. Nothing
    // else would ever play it: the trophy is marked celebrated at deal time, on
    // purpose, so the global host stays out of this screen's way.
    test.slow();
    await asMember(page);
    const completedCollection = {
      collection: "pets",
      label: "Pets Of The League",
      size: 9,
      completedOn: LEAGUE_DAY,
    };
    withSecret(server, { slot: { completedCollection } });
    // The secret FIRST, so the card that owes the ceremony is the one the first
    // tap turns and the beat runs with nothing else in flight behind it.
    server.set(
      "openPack",
      packResponse([
        secretSlot({ completedCollection }),
        rosterSlot("ep-alice"),
        rosterSlot("ep-bob"),
      ]),
    );

    await page.goto("/players/pack");
    await tearPack(page);
    await expect.poll(async () => (await packRow(page))?.pendingCompletions).toEqual([0]);

    await turnCard(page);
    // The exact state the reload used to strand: the card face-up and persisted,
    // the ceremony it owes still owed. The window is the secret's burst plus
    // COMPLETION_BEAT_MS, so a tight poll lands inside it with room to spare.
    await expect
      .poll(
        async () => {
          const row = await packRow(page);
          return Boolean(row?.revealed.includes(0) && row?.pendingCompletions?.includes(0));
        },
        { intervals: Array.from({ length: 60 }, () => 100), timeout: 20_000 },
      )
      .toBe(true);

    const beforeReload = deals(server);
    await page.reload();
    await expect(sealedPack(page)).toBeHidden();
    await expect.poll(() => deals(server)).toBeGreaterThan(beforeReload);

    // No tap left to give: the card came back face-up.
    const ceremony = page.getByTestId("collection-complete");
    await expect(ceremony).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Pets Of The League/i).first()).toBeVisible();
    await expect(ceremony).toHaveCount(1);
    // And the row lets go, so the next reload does not replay it.
    await expect.poll(async () => (await packRow(page))?.pendingCompletions).toBeUndefined();
  });

  test("a duplicate reads as a spare, not a failure", async ({ page, server }) => {
    await asMember(page);
    withSecret(server, {
      slot: { duplicate: true, tierBefore: "common" },
      status: { secretsOwned: 9 },
    });
    await page.goto("/players/pack");
    await tearPack(page);
    await revealAll(page);

    await expect(packRecap(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("pack-tally")).toHaveText("2 new prints in your Vault");
    await expect(page.getByText("And 1 spare")).toBeVisible();
    const line = packRecord(page).getByRole("listitem").filter({ hasText: SECRET_CARD.name });
    await expect(line.getByText("Spare", { exact: true })).toBeVisible();
  });

  test("stamps a first pull NEW, secret included", async ({ page, server }) => {
    await asMember(page);
    withSecret(server);
    await page.goto("/players/pack");
    await tearPack(page);
    await revealAll(page);

    await expect(packRecap(page)).toBeVisible({ timeout: 30_000 });
    // Every card in the pack is a first here — the server says so on each slot.
    await expect(packRecord(page).getByText("New", { exact: true })).toHaveCount(3);
    await expect(packRecord(page).getByText("Spare", { exact: true })).toHaveCount(0);
  });

  test("counts a duplicate secret rather than just stamping it", async ({ page, server }) => {
    await asMember(page);
    withSecret(server, {
      slot: { duplicate: true, tierBefore: "common" },
      status: { secretsOwned: 9 },
    });
    // The number behind the stamp. The slot's own `duplicate` flag is the
    // predicate; this is where the count comes from, and the route invalidates
    // it on the deal so it answers with this copy already in it. Three rather
    // than two, deliberately: the route floors a duplicate's count at 2 while
    // this query is still in the air, so stubbing 2 would pass whether or not
    // the count was ever read. Out of the same list of copies as the prices.
    server.set("getMySecrets", {
      pulled: 1,
      cards: [{ ...SECRET_CARD, firstPulledOn: LEAGUE_DAY, count: 3, ownerCount: 1 }],
    });
    const mine = ["pull-1", "pull-2", "pull-today"];
    server.set("getTradeSpares", holding(...mine.map((id) => spareOf(SECRET_CARD.id, id))));
    await page.goto("/players/pack");
    await tearPack(page);
    await revealAll(page);

    await expect(packRecap(page)).toBeVisible({ timeout: 30_000 });
    await expect(packRecord(page).getByTitle("Spare · 3 held")).toHaveCount(1);
  });

  test("names the rung a better copy climbed to", async ({ page, server }) => {
    // A duplicate that beats the copy you hold is neither a first nor just
    // another one. The stamp says so, and names the NEW rung — for a secret's
    // level and a roster card's finish alike.
    await asMember(page);
    server.set(
      "openPack",
      packResponse([
        rosterSlot("ep-alice", { edition: "gold", heldBefore: 1, editionBefore: "standard" }),
        secretSlot({ duplicate: true, tierBefore: "common", card: { ...SECRET_CARD, tier: "rare" } }), // prettier-ignore
        rosterSlot("ep-bob"),
      ]),
    );
    server.set("getMySecrets", {
      pulled: 1,
      cards: [{ ...SECRET_CARD, tier: "rare", firstPulledOn: LEAGUE_DAY, count: 2, ownerCount: 1 }], // prettier-ignore
    });
    await page.goto("/players/pack");
    await tearPack(page);
    await revealAll(page);

    await expect(packRecap(page)).toBeVisible({ timeout: 30_000 });
    await expect(packRecord(page).getByTitle("Upgrade to Gold")).toHaveText("Upgrade");
    await expect(packRecord(page).getByTitle("Upgrade to Rare")).toHaveText("Upgrade");
    await expect(packRecord(page).getByText("Spare", { exact: true })).toHaveCount(0);
  });

  test("sells a duplicate straight off the summary, once it has asked", async ({
    page,
    server,
  }) => {
    // Today's pull, sold the day it landed: the whole point of the button. The
    // dialog is the only thing between a thumb and a card leaving the vault, so
    // it has to appear first and the sale must not go out until it is answered.
    await asMember(page);
    server.set("getActiveEvent", { ...BUNDLE.event, dust_enabled: true });
    server.set("getDustBalance", { balance: 0 });
    withSecret(server, { slot: { duplicate: true, tierBefore: "common" } });
    server.set("getMySecrets", {
      pulled: 1,
      cards: [{ ...SECRET_CARD, firstPulledOn: LEAGUE_DAY, count: 2, ownerCount: 1 }],
    });
    const [today, older] = [spareOf(SECRET_CARD.id, "pull-today"), spareOf(SECRET_CARD.id, "older", "rare")]; // prettier-ignore
    server.set("getTradeSpares", holding(older, today));
    server.set("sellSecretCard", {
      ok: true,
      awarded: 15,
      tier: "common",
      secretCardId: SECRET_CARD.id,
      balance: 15,
    });
    await page.goto("/players/pack");
    await tearPack(page);
    await revealAll(page);
    await expect(packRecap(page)).toBeVisible({ timeout: 30_000 });

    const act = packRecord(page).getByRole("button", {
      name: `Trade or sell, ${SECRET_CARD.name}`,
    });
    const price = packRecord(page).getByRole("button", { name: "Sell for 15" });
    // The trade is the first of the two, and neither has gone anywhere by itself.
    const askToSell = async () => {
      await act.click();
      const choice = page.getByRole("dialog", { name: /^Trade or sell/ });
      await expect(choice.getByRole("button")).toHaveText(["Trade this spare", "Sell for 15 dust"]);
      await choice.getByRole("button", { name: /^Sell for 15 dust/ }).click();
    };
    const dialog = page.getByRole("alertdialog");
    const [keep, sell] = ["Keep it", "Sell for 15 dust"].map((name) => dialog.getByRole("button", { name })); // prettier-ignore
    await askToSell();
    await expect(dialog).toContainText(`Sell ${SECRET_CARD.name}?`);
    await expect(dialog).toContainText("You’ll keep your Rare. This sale is final.");
    await expect(keep!).toBeFocused();
    // Left alone, whoever pressed it is back where they were.
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(act).toBeFocused();

    // The rare one has gone on the other phone, and then the garden's signal goes too.
    server.set("getTradeSpares", holding(today));
    await askToSell();
    await expect(dialog).toContainText("This is your last copy.");
    await keep!.click();
    // No spare any more, so there is only the sale left to ask for.
    await expect(price).toBeFocused();
    await expect(act).toHaveCount(0);
    server.fail("getTradeSpares", "down");
    await price.click();
    await expect(dialog).toContainText("Couldn’t check which copies you would keep");
    await expect(sell!).toHaveCount(0);
    server.recover("getTradeSpares");
    await dialog.getByRole("button", { name: "Try again" }).click();
    expect(server.calls.filter((c) => c.includes("sellSecretCard"))).toHaveLength(0);

    await sell!.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Sold · +15")).toBeVisible();
    await expect(packRecord(page).getByRole("button", { name: SECRET_CARD.name })).toBeFocused();
    expect(server.calls.filter((c) => c.includes("sellSecretCard"))).toHaveLength(1);
  });

  test("sets the copies of an upgrade side by side, and lets go of the one that was chosen", async ({
    page,
    server,
  }) => {
    await asMember(page);
    server.set("getActiveEvent", { ...BUNDLE.event, dust_enabled: true });
    server.set("getDustBalance", { balance: 0 });
    // The better of the two, where a card is offered by its plainest copy anywhere else.
    withSecret(server, {
      slot: { duplicate: true, tierBefore: "common", card: { ...SECRET_CARD, tier: "rare" } },
    });
    server.set("getMySecrets", {
      pulled: 2,
      cards: [{ ...SECRET_CARD, tier: "rare", firstPulledOn: LEAGUE_DAY, count: 2, ownerCount: 1 }], // prettier-ignore
    });
    const mine = holding(spareOf(SECRET_CARD.id, "pull-today", "rare"), spareOf(SECRET_CARD.id, "older")); // prettier-ignore
    server.set("getTradeSpares", {
      ...mine,
      secrets: mine.secrets.map((s) => ({ ...s, name: SECRET_CARD.name })),
    });
    server.set("getClaimRoster", [{ id: "p-bob", name: "Bob Blitz", nickname: null, hasCode: true, claimed: true, reachable: true }]); // prettier-ignore
    await page.goto("/players/pack");
    await tearPack(page);
    await revealAll(page);
    await expect(packRecap(page)).toBeVisible({ timeout: 30_000 });

    const act = packRecord(page).getByRole("button", { name: /^Compare copies/ });
    const copies = page.getByRole("dialog", { name: /^Compare copies/ });
    const [older, dealt] = ["Common", "Rare"].map((finish) => copies.getByRole("listitem").filter({ has: page.getByText(finish, { exact: true }) })); // prettier-ignore
    // By the keyboard: the choice opens on the first of them, and Escape goes back to the line.
    await act.focus();
    await page.keyboard.press("Enter");
    await expect(copies.getByRole("button", { name: `Trade the Common, ${SECRET_CARD.name}` })).toBeFocused(); // prettier-ignore
    await expect(older!).toContainText("Without it you keep Rare");
    await expect(dealt!).toContainText("Without it you keep Common");
    await page.keyboard.press("Escape");
    await expect(copies).toHaveCount(0);
    await expect(act).toBeFocused();

    await act.click();
    // Polled, because it grows in.
    for (const option of await page.getByRole("dialog").getByRole("button").all())
      await expect.poll(async () => (await option.boundingBox())!.height).toBeGreaterThanOrEqual(44); // prettier-ignore
    await dealt!.getByRole("button", { name: /^Trade the Rare/ }).click();
    await expect(page).toHaveURL(/\/players\/trade\?make=1$/);
    await expect(page.getByText(`Offering your Rare ${SECRET_CARD.name}`)).toBeVisible();
    await page.getByRole("button", { name: /Bob Blitz/ }).click();
    await page.getByRole("button", { name: "Next" }).click();
    const giving = page.getByRole("region", { name: "You give" });
    await expect(giving).toContainText("1 / 4");
    await expect(giving).toContainText("Rare");
    await expect(giving).toContainText("2 → 1 held");
    await expect(giving).toContainText("You keep Common");

    await page.goBack();
    await expect(packRecap(page)).toBeVisible();
    // On the line they left it from, and not at the top of a page they had read already.
    await expect(act).toBeFocused();
    await expect(act).toBeInViewport();
    expect(server.calls.filter((c) => /createTradeOffer|sellSecretCard/.test(c))).toHaveLength(0);

    // The plainer one goes, by its own id, and the line goes on being about the better one.
    server.set("sellSecretCard", { ok: true, awarded: 15, tier: "common", secretCardId: SECRET_CARD.id, balance: 15 }); // prettier-ignore
    await act.click();
    await older!.getByRole("button", { name: /^Sell the Common for 15 dust/ }).click();
    const question = page.getByRole("alertdialog");
    await expect(question).toContainText("Common");
    await expect(question).toContainText("You’ll keep your Rare. This sale is final.");
    const sale = page.waitForRequest((r) => !!r.postData()?.includes("secretPullId"));
    await question.getByRole("button", { name: "Sell for 15 dust" }).click();
    const sent = (await sale).postData()!;
    expect(sent).toContain('"older"');
    // What the question had said would stay goes along, for the database to hold the sale to.
    expect(sent).toMatch(/"agreed"[\s\S]*"keeps"/);
    await expect(question).toBeHidden();
    await expect(packRecord(page).getByText("Common sold · +15")).toBeVisible();
    await expect(packRecord(page).getByText("Upgrade", { exact: true })).toBeVisible();
  });

  test("prices only what is still theirs when a finished pack is opened again", async ({
    page,
    server,
  }) => {
    // Three spares when it was opened. By now the second phone has traded two of them away, and
    // what is left of each is another copy at another level.
    await asMember(page);
    server.set("getActiveEvent", { ...BUNDLE.event, dust_enabled: true });
    server.set("getDustBalance", { balance: 0 });
    const ids = ["sec-a", "sec-b", "sec-c"];
    const names = ["Bean Ashby", "Dana Brook", "Kit Cobble"];
    withSecret(server);
    server.set(
      "openPack",
      packResponse(
        ids.map((id, i) => {
          const card = { ...SECRET_CARD, id, name: names[i]! };
          return { ...secretSlot({ duplicate: true, tierBefore: "rare", card }), id, pullId: `pull-${id}` }; // prettier-ignore
        }),
      ),
    );
    server.set("getMySecrets", {
      pulled: 6,
      cards: ids.map((id, i) => ({ ...SECRET_CARD, id, name: names[i]!, tier: "rare", firstPulledOn: LEAGUE_DAY, count: 2, ownerCount: 1 })), // prettier-ignore
    });
    const older = ids.map((id) => spareOf(id, `older-${id}`, "rare"));
    server.set("getTradeSpares", holding(...older, ...ids.map((id) => spareOf(id, `pull-${id}`))));
    await page.goto("/players/pack");
    await tearPack(page);
    await revealAll(page);
    await expect(packRecap(page)).toBeVisible({ timeout: 30_000 });
    const prices = packRecord(page).getByRole("button", { name: /^Trade or sell/ });
    await expect(prices).toHaveCount(3);
    // Each says which card it is for, and still does after a look at one of them.
    const each = async () => {
      for (const [i, name] of names.entries())
        await expect(prices.nth(i)).toHaveAccessibleName(`Trade or sell, ${name}, Common`);
    };
    await each();
    await packRecord(page).getByRole("button", { name: /^Dana Brook/ }).click(); // prettier-ignore
    await page.getByRole("button", { name: "Details" }).click();
    await expect(page.getByTestId("card-viewer")).toBeVisible();
    await page.goBack();
    await page.goBack();
    await expect(packRecord(page).getByRole("button", { name: /^Dana Brook/ })).toBeFocused();
    await each();

    server.set("getTradeSpares", holding(...older, spareOf("sec-a", "pull-sec-a")));
    await page.reload();
    await expect(packRecap(page)).toBeVisible({ timeout: 30_000 });
    await expect(prices).toHaveCount(1);
    await expect(packRecord(page).getByText("No longer in your Vault")).toHaveCount(2);
    // What they were is still what they were.
    await expect(packRecord(page).getByText("Spare", { exact: true })).toHaveCount(3);
    await expect(packRecord(page).getByText(/Common/)).toHaveCount(3);

    // And a read that fails takes the prices away without saying that anything has gone.
    server.fail("getTradeSpares", "down");
    await page.reload();
    await expect(packRecord(page).getByText("Can’t check right now")).toHaveCount(3);
    await expect(prices).toHaveCount(0);
    server.recover("getTradeSpares");
    await packRecord(page).getByRole("button", { name: "Try again" }).click();
    await expect(prices).toHaveCount(1);
  });

  test("keeps its place in the recap through a card's details, and shows the copy it held", async ({
    page,
    server,
  }) => {
    await asMember(page);
    const ids = ["sec-a", "sec-b", "sec-c"];
    const names = ["Bean Ashby", "Dana Brook", "Kit Cobble"];
    withSecret(server);
    const card = (i: number, tier: string) => ({ ...SECRET_CARD, id: ids[i]!, name: names[i]!, tier }); // prettier-ignore
    server.set(
      "openPack",
      packResponse(
        ids.map((id, i) => ({
          ...secretSlot({ duplicate: true, tierBefore: "rare", card: card(i, "common") }),
          id,
          pullId: `pull-${id}`,
        })),
      ),
    );
    // The common one of the second has gone, and an older rare one is still there.
    server.set("getMySecrets", {
      pulled: 5,
      cards: ids.map((_, i) => ({ ...card(i, "rare"), levels: i === 1 ? ["rare"] : ["rare", "common"], firstPulledOn: "2026-05-01", count: i === 1 ? 1 : 2, ownerCount: 1 })), // prettier-ignore
    });
    server.set(
      "getTradeSpares",
      holding(
        ...ids.map((id) => spareOf(id, `older-${id}`, "rare")),
        spareOf("sec-a", "pull-sec-a"),
        spareOf("sec-c", "pull-sec-c"),
      ),
    );
    await page.goto("/players/pack");
    await tearPack(page);
    await revealAll(page);
    await expect(packRecap(page)).toBeVisible({ timeout: 30_000 });
    const draws = () => server.calls.filter((c) => c.includes("openPack")).length;
    const drawn = draws();

    await packRecord(page).getByRole("button", { name: /Dana Brook/ }).click(); // prettier-ignore
    const stage = page.getByTestId("quiet-stage");
    const details = page.getByTestId("card-viewer");
    await expect(stage).toContainText("Card 2 of 3");
    await page.getByRole("button", { name: "Details" }).click();
    // The common one, as it was dealt, and nothing to do with a copy that has left.
    await expect(details).toHaveAccessibleName("Dana Brook");
    const facts = details.getByRole("region", { name: "About the card" });
    await expect(facts.getByText("Common", { exact: true }).first()).toBeVisible();
    await expect(facts.getByText("Rare", { exact: true })).toHaveCount(0);
    await expect(details.getByText("No longer in your Vault")).toBeVisible();
    for (const name of [/favorites/, /Showcase/, /^Trade/, /edition note/i])
      await expect(details.getByRole("button", { name })).toHaveCount(0);

    await details.getByRole("button", { name: "Back to 2 of 3" }).click();
    await expect(stage).toContainText("Card 2 of 3");
    await page.getByRole("button", { name: "Next: Kit Cobble" }).click();
    await expect(stage).toContainText("Card 3 of 3");
    // The phone's own way, out of the next one's details and then out of the recap's stage.
    await page.getByRole("button", { name: "Details" }).click();
    await expect(details.getByRole("button", { name: /^Trade a spare/ })).toBeVisible();
    // Beside its better copy and back: the common one again, at the button that led there.
    const both = details.getByRole("button", { name: /^View both/ });
    await both.click();
    await page.getByRole("button", { name: "Next: Kit Cobble, Rare" }).click();
    await expect(page.getByRole("dialog", { name: "Kit Cobble, Rare" })).toBeVisible();
    await page.goBack();
    await expect(both).toBeFocused();
    await expect(facts.getByText("Common", { exact: true }).first()).toBeVisible();
    await page.goBack();
    await expect(stage).toContainText("Card 3 of 3");
    await page.goBack();
    await expect(stage).toBeHidden();
    await expect(packRecap(page)).toBeVisible();
    await expect(packRecord(page).getByRole("button", { name: /Dana Brook/ })).toBeFocused();
    await expect(page).toHaveURL(/\/players\/pack$/);
    expect(draws()).toBe(drawn);
  });

  test("reads the same words on a card in the recap as in the Vault, on the copy it dealt", async ({
    page,
    server,
  }) => {
    await asMember(page);
    withSecret(server);
    const ids = ["sec-a", "sec-b", "sec-c"];
    const names = ["Bean Ashby", "Dana Brook", "Kit Cobble"];
    const card = (i: number, tier: string) => ({ ...SECRET_CARD, id: ids[i]!, name: names[i]!, tier }); // prettier-ignore
    server.set(
      "openPack",
      packResponse(
        ids.map((id, i) => ({
          ...secretSlot({ duplicate: true, tierBefore: "rare", card: card(i, "common") }),
          id,
          pullId: `pull-${id}`,
        })),
      ),
    );
    // Words on the first two, the third is all art. The second one's dealt copy has left.
    const words = [
      { people: ["Bean Ashby", "Kit Moss"], cardText: "Never knowingly early.\nPLAYER TYPE: Late" },
      { people: ["Dana Brook"], cardText: "Brings the good chairs." },
      {},
    ];
    server.set("getMySecrets", {
      pulled: 5,
      cards: ids.map((_, i) => ({ ...card(i, "rare"), ...words[i], levels: i === 1 ? ["rare"] : ["common", "rare"], firstPulledOn: "2026-05-01", count: i === 1 ? 1 : 2, ownerCount: 1 })), // prettier-ignore
    });
    server.set(
      "getTradeSpares",
      holding(
        ...ids.map((id) => spareOf(id, `older-${id}`, "rare")),
        spareOf("sec-a", "pull-sec-a"),
        spareOf("sec-c", "pull-sec-c"),
      ),
    );
    await page.goto("/players/pack");
    await tearPack(page);
    await revealAll(page);
    await expect(packRecap(page)).toBeVisible({ timeout: 30_000 });

    const stage = page.getByTestId("quiet-stage");
    const details = page.getByTestId("card-viewer");
    const drawer = details.getByRole("group").filter({ hasText: "What the card says" });
    /** The first card's words, all of them, and its names. */
    const readable = async () => {
      await expect(details).toHaveAccessibleName("Bean Ashby");
      await expect(details.getByText("Bean Ashby & Kit Moss")).toBeVisible();
      await details.getByText("What the card says").click();
      await expect(drawer).toContainText("Never knowingly early.");
      await expect(drawer).toContainText("Late");
      return drawer.innerText();
    };

    // From its line, and from the fan above it. Common both times, with a Rare one in the Vault.
    const read: string[] = [];
    const ways = [
      packRecord(page).getByRole("button", { name: /^Bean Ashby/ }),
      page.getByRole("button", { name: "Look at Bean Ashby" }),
    ];
    for (const way of ways) {
      await way.click();
      await expect(stage).toContainText("Card 1 of 3");
      await page.getByRole("button", { name: "Details" }).click();
      read.push(await readable());
      const facts = details.getByRole("region", { name: "About the card" });
      await expect(facts.getByText("Common", { exact: true }).first()).toBeVisible();
      await page.goBack();
      await page.goBack();
      await expect(way).toBeFocused();
    }

    // Neither a copy that has left nor a card with nothing to read has a heading over nothing.
    for (const name of [/^Dana Brook/, /^Kit Cobble/]) {
      await packRecord(page).getByRole("button", { name }).click();
      await page.getByRole("button", { name: "Details" }).click();
      await expect(details.getByText("Print details")).toBeVisible();
      await expect(details.getByText("What the card says")).toHaveCount(0);
      await expect(details).not.toContainText("good chairs");
      await page.goBack();
      await page.goBack();
    }

    await page.goto("/players");
    await page.locator("section").getByRole("button", { name: /^Bean Ashby.* copies/ }).click(); // prettier-ignore
    read.push(await readable());
    expect(new Set(read).size).toBe(1);
  });

  test("the fan gives nothing away, whatever the pack holds", async ({ page, server }) => {
    await asMember(page);
    withSecret(server);
    await page.goto("/players/pack");
    await tearPack(page);

    // Three identical backs. A secret used to fly out wearing the rainbow bezel;
    // now the first the person hears of it is the light behind the card.
    await expect(page.locator('[data-testid="opening-card"]')).toHaveCount(3);
    await expect(page.locator('[data-testid="opening-card"] .holo-prism-edge')).toHaveCount(0);
  });

  test("says so when there is nothing to deal, and still offers the way out", async ({
    page,
    server,
  }) => {
    await asMember(page);
    server.set("openPack", { ok: false, reason: "unavailable" });
    await page.goto("/players/pack");
    await tearPack(page);
    await expect(page.getByText(/nothing to deal today/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("link", { name: "See my Vault" })).toBeVisible();
  });

  /**
   * Walking onto a secret by hand.
   *
   * By hand rather than through "Reveal all", because the automatic run turns
   * cards without the taps and this is about what a thumb sees: the secret is
   * an ordinary step in the sequence, face down like any other, and turns into
   * itself.
   */
  test("steps onto a secret in the middle of the pack like any other card", async ({
    page,
    server,
  }) => {
    await asMember(page);
    withSecret(server);
    // Both, not just the status: the nav asks for the day's status on every
    // screen now, so that answer can land before the route has even asked for
    // the event.
    const ready = Promise.all(
      ["getPackStatus", "getEventBundle"].map((fn) =>
        page.waitForResponse(
          (r) => r.url().includes("/_serverFn/") && serverFnName(r.url()).includes(fn),
        ),
      ),
    );
    await page.goto("/players/pack");
    await ready;
    await page.waitForTimeout(100);
    await tearPack(page);

    const step = page.getByTestId("stand-step");
    await expect(step).toHaveText("1 / 3");

    await turnCard(page);
    await swipeNext(page);

    // The secret's step, in the words every card gets. What it is is the turn's news to
    // break, so no ring, no name and no word for it is on the screen before that.
    await expect(step).toHaveText("2 / 3");
    await expect(page.getByRole("heading", { name: "Who's inside?" })).toBeVisible();
    await expect(page.locator(".secret-seal")).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText(/secret/i);
    await expect(page.getByRole("button", { name: /secret/i })).toHaveCount(0);
    await turnCard(page);
    await expect(page.getByText(SECRET_CARD.name).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".secret-seal")).toHaveCount(0);

    // And on past it, to the last roster card, with nothing owed after that.
    await swipeNext(page);
    await expect(step).toHaveText("3 / 3");
    await turnCard(page);
    await swipeNext(page);
    await expect(packRecap(page)).toBeVisible({ timeout: 15_000 });
    expect((await packRow(page))?.ids).toEqual(["ep-alice", "ep-bob"]);
  });
});

test.describe("the vault's secret shelf", () => {
  test("shows what you pulled, with no total and no empty slots", async ({ page, server }) => {
    await asMember(page);
    // Filed into a real set rather than left on the unsorted pile, because the one
    // marker this page is allowed — see below — only ever appears on a set.
    server.set("getSecretCollections", {
      collections: [{ id: "pets", label: "Pets", accent: "mint" }],
    });
    server.set("getMySecrets", {
      pulled: 3,
      cards: [
        {
          ...SECRET_CARD,
          collection: "pets",
          firstPulledOn: "2026-07-28",
          count: 1,
          ownerCount: 3,
        },
        {
          ...SECRET_CARD,
          id: "secret-gazebo",
          name: "The Gazebo",
          collection: "pets",
          firstPulledOn: "2026-07-27",
          count: 2,
          ownerCount: 1,
        },
      ],
    });
    await page.goto("/players");

    // A set says how many of it you have found, and never out of how many.
    const shelf = page.locator("section").filter({
      has: page.getByRole("heading", { name: "Pets", exact: true }),
    });
    await expect(page.getByRole("button", { name: "Pets 2 found" })).toBeVisible();
    await expect(shelf.getByText(SECRET_CARD.name).first()).toBeVisible();
    await expect(shelf.getByRole("button", { name: /2 copies/ })).toContainText("×2");

    // A count of PEOPLE is allowed and is stated here deliberately, so the
    // distinction below is a rule rather than an accident.
    await expect(shelf.getByText("Held by 3 collectors")).toBeVisible();

    // The one marker the page is allowed, and only in this exact shape: ONE tile
    // at the end of an open set, whatever is left in it. Two of them would be a
    // count of what is missing; a number on it would be the set size outright.
    await expect(page.getByRole("img", { name: "Unknown cards remain" })).toHaveCount(1);

    // The load-bearing assertion: nowhere on this page is there a denominator, a
    // silhouette, or a "???" slot. An unpulled secret is not missing — it is
    // unknown, and the page must not admit it exists. The marker above says a set
    // is unfinished and nothing whatsoever about by how much, which is why it can
    // sit inside these three.
    const body = page.locator("body");
    await expect(body).not.toContainText(/of \d+ secrets/i);
    await expect(body).not.toContainText(/\?\?\?/);
    await expect(body).not.toContainText(/\d+ \/ \d+ secrets/i);
  });

  test("drops the marker once the set is finished", async ({ page, server }) => {
    // Completion is the one moment the size is known, and the plaque already says
    // it. A horizon after that would be pointing past the end of the shelf.
    await asMember(page);
    server.set("getSecretCollections", {
      collections: [{ id: "pets", label: "Pets", accent: "mint" }],
    });
    server.set("getMySecrets", {
      pulled: 1,
      cards: [
        {
          ...SECRET_CARD,
          collection: "pets",
          firstPulledOn: "2026-07-28",
          count: 1,
          ownerCount: 3,
        },
      ],
    });
    server.set("getCollectionTrophies", {
      trophies: [
        {
          participantId: "p-alice",
          collection: "pets",
          label: "Pets",
          size: 1,
          completedOn: "2026-07-28",
          via: "pull",
        },
      ],
    });
    await page.goto("/players");

    await expect(page.getByRole("heading", { level: 2, name: "1 complete set" })).toBeVisible();
    await expect(page.getByRole("img", { name: "Unknown cards remain" })).toHaveCount(0);
  });

  test("fits two shelves of one card each on a phone, caption beside the print", async ({
    page,
    server,
  }) => {
    // Somebody's first pack is often three cards from three sets. A guest's, because a member's
    // shelf also ends in the mystery slot and is a page of two.
    await page.setViewportSize({ width: 360, height: 740 });
    server.set("getMySecrets", {
      pulled: 2,
      cards: ["pets", "wags"].map((collection, i) => ({
        ...SECRET_CARD,
        id: `lone-${i}`,
        name: ["Gary The Grill", "The Honourable Bartholomew Longfellow"][i],
        collection,
        firstPulledOn: "2026-07-28",
        count: 1,
        ownerCount: 1,
      })),
    });
    await page.addInitScript(([key, token]) => localStorage.setItem(key, token), [
      "wwbh:guest-token",
      `g.lone.${Date.now() + 60 * 60_000}.signature`,
    ] as const);
    await page.goto("/players");
    const lone = page.locator(".nf-grid[data-lone]");
    await expect(lone).toHaveCount(2);
    await page
      .getByRole("heading", { level: 2, name: /pets/i })
      .evaluate((el) => el.scrollIntoView({ block: "start" }));

    const seen = await page.evaluate(() => {
      const dock = [...document.querySelectorAll("nav")]
        .map((nav) => nav.getBoundingClientRect())
        .find((r) => r.height > 0 && r.top > window.innerHeight / 2);
      return {
        floor: dock?.top ?? window.innerHeight,
        shelves: [...document.querySelectorAll(".nf-grid[data-lone]")].map((grid) => {
          const print = grid.querySelector(".nf-sleeve")!.getBoundingClientRect();
          const name = grid.querySelector(".nf-tile-name")!.getBoundingClientRect();
          return { bottom: grid.getBoundingClientRect().bottom, beside: name.left >= print.right };
        }),
        sideways: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    expect(seen.shelves.map((shelf) => shelf.beside)).toEqual([true, true]);
    expect(seen.shelves[1]!.bottom).toBeLessThanOrEqual(seen.floor);
    expect(seen.sideways).toBe(false);
  });

  test("keeps the words under a first pair of prints clear of the pack on the dock", async ({
    page,
    server,
  }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    server.set("getMySecrets", {
      pulled: 2,
      cards: ["Gary The Grill", "The Gazebo"].map((name, i) => ({
        ...SECRET_CARD,
        id: `pair-${i}`,
        name,
        firstPulledOn: "2026-07-28",
        count: 1,
        ownerCount: 5,
      })),
    });
    // Just after the pack, which is when somebody looks: the ticket is down to one line.
    server.set("getPackStatus", {
      claimed: true,
      day: LEAGUE_DAY,
      openedToday: true,
      dealable: true,
      secretsOwned: 2,
      resetsAt: new Date(Date.now() + 6 * 3_600_000).toISOString(),
    });
    await page.addInitScript(([key, token]) => localStorage.setItem(key, token), [
      "wwbh:guest-token",
      `g.pair.${Date.now() + 60 * 60_000}.signature`,
    ] as const);
    await page.goto("/players");
    const words = page
      .locator(".nf-tile")
      .filter({ hasText: "The Gazebo" })
      .locator(".nf-tile-meta");
    await expect(words).toContainText("Held by 5 collectors");
    // Until its own letters are there the ticket is a line taller than anybody will see it.
    await page.evaluate(() => document.fonts.ready);
    const [text, pack] = await Promise.all([
      words.boundingBox(),
      page.locator(".nf-dock .nf-tab-pack").boundingBox(),
    ]);
    // The rarity used to sit behind it, half read.
    expect(text!.y + text!.height).toBeLessThanOrEqual(pack!.y);
  });

  test("keeps the trophy case above the sets it is the answer to", async ({ page, server }) => {
    // The default shelf order, on the only surface that can actually see it.
    // The unit test next door pins the merge; this pins the decision (§13).
    await asMember(page);
    server.set("getMySecrets", {
      pulled: 1,
      cards: [{ ...SECRET_CARD, firstPulledOn: "2026-07-28", count: 1, ownerCount: 1 }],
    });
    server.set("getCollectionTrophies", {
      trophies: [
        {
          participantId: "p-alice",
          collection: "pets",
          label: "Legacy Pets",
          size: 4,
          completedOn: "2026-07-28",
          via: "pull",
        },
      ],
    });
    await page.goto("/players");

    const headings = page.getByRole("heading", { level: 2 });
    await expect(headings.filter({ hasText: "1 complete set" })).toBeVisible();
    // The shelves arrive one request at a time, so the order is only read once both are up.
    await expect(headings.filter({ hasText: /^Secrets$/ })).toBeVisible();
    const order = await headings.allTextContents();
    // Not at the start: the ticket's emblem has the set's initials while no card of it is here.
    const sets = order.findIndex((text) => text.includes("1 complete set"));
    expect(sets).toBeGreaterThanOrEqual(0);
    expect(sets).toBeLessThan(order.indexOf("Secrets"));
    // And the roster last, so the sets you are collecting lead the page.
    expect(order.indexOf("Roster")).toBe(order.length - 1);
  });

  test("says nothing at all to someone who has pulled none", async ({ page }) => {
    await asMember(page);
    // Default stub: { cards: [], pulled: 0 }.
    await page.goto("/players");
    await expect(page.getByText(/secrets? pulled/i)).toBeHidden();
    // Not even a heading. "Secrets" with an empty shelf under it announces that
    // a set exists, which is the one thing withheld.
    await expect(page.getByText(/^secrets$/i)).toBeHidden();
  });

  test("tells a member on a new phone where their collection went", async ({ page }) => {
    // The breadcrumb outlives the token on purpose: without it, a member who
    // reinstalled watches their secrets vanish with no explanation.
    await page.addInitScript(() => localStorage.setItem("wwbh:was-member", "1"));
    await page.goto("/players");
    await expect(page.getByText(/under your name, not on this phone/i)).toBeVisible();
  });

  test("puts a cue on the pack button while today's pack is unopened", async ({ page, server }) => {
    await asMember(page);
    server.set("getMyCardStats", BEEN_BEFORE);
    server.set("getPackStatus", {
      claimed: true,
      day: LEAGUE_DAY,
      openedToday: false,
      dealable: true,
      secretsOwned: 1,
      resetsAt: `${LEAGUE_DAY}T04:00:00Z`,
    });
    await page.goto("/players");
    // Scoped to the page: the dock's pack wears the same cue.
    const hero = page.getByRole("main").getByRole("link", { name: "Daily pack" });
    await expect(hero).toBeVisible();
    await expect(hero.getByTestId("pack-waiting-dot")).toBeVisible();
  });

  test("leaves the pack button alone once it is opened", async ({ page, server }) => {
    await asMember(page);
    server.set("getMyCardStats", BEEN_BEFORE);
    server.set("getPackStatus", {
      claimed: true,
      day: LEAGUE_DAY,
      openedToday: true,
      dealable: true,
      secretsOwned: 2,
      resetsAt: `${LEAGUE_DAY}T04:00:00Z`,
    });
    await page.goto("/players");
    const hero = page.getByRole("main").getByRole("link", { name: "Replay today's pack" });
    await expect(hero).toBeVisible();
    await expect(hero.getByTestId("pack-waiting-dot")).toHaveCount(0);
  });
});

/**
 * The Today card's three states, in a browser.
 *
 * The pack row is seeded straight into IndexedDB from an init script — the same
 * trick the pack journeys use — because that row IS the state: the vault only
 * ever reads it, and there is no other way to arrive on a half-open pack without
 * playing one through.
 */
test.describe("the vault's Today card", () => {
  /** Write a pack row for today, as this device. */
  async function seedPack(page: Page, revealed: number[]) {
    await page.addInitScript(
      ([turned, dayKey, ids]) => {
        const open = indexedDB.open("wwbh-cards", 2);
        open.onupgradeneeded = () => {
          const db = open.result;
          for (const name of ["collected", "card-meta", "pack-state"]) {
            if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
          }
        };
        open.onsuccess = () => {
          const req = open.result
            .transaction("pack-state", "readwrite")
            .objectStore("pack-state")
            .put(
              {
                dayKey,
                ids,
                cards: (ids as string[]).map((id) => ({ kind: "roster", id })),
                revealed: turned,
                cursor: (turned as number[]).length,
                // No identity, which counts as this device's — the row shape a
                // pack written before per-person packs has, and the one an init
                // script can write without knowing the minted device id.
              },
              "today",
            );
          // Signal the hook so it re-reads after the write lands, removing the
          // race between this async put and usePackProgress's first read.
          req.onsuccess = () => window.dispatchEvent(new Event("wwbh:pack-state-changed"));
        };
      },
      // The league day, computed here with the same formula the app uses: the
      // row is keyed on it, and a device-local date would be yesterday's or
      // tomorrow's for part of every day.
      [revealed, leagueDayAt(new Date()), DEFAULT_PACK_IDS] as const,
    );
  }

  test("offers the pack while it is still sealed", async ({ page, server }) => {
    await asMember(page);
    server.set("getMyCardStats", BEEN_BEFORE);
    await page.goto("/players");
    await expect(page.getByRole("main").getByRole("link", { name: "Daily pack" })).toBeVisible();
  });

  test("asks somebody new who they know, and leads them to their first pack", async ({ page }) => {
    await page.goto("/players");
    const invitation = page.getByRole("region", { name: "Who do you know in here?" });
    // Names to look at. The list a screen reader gets is the roster under it.
    await expect(invitation.locator(".nf-invite-names")).toBeVisible();
    await expect(invitation.getByRole("listitem", { includeHidden: true })).toHaveCount(
      PLAYERS.length,
    );
    await expect(invitation.getByRole("listitem")).toHaveCount(0);
    // One thing to do up here. The shelf has nothing on it to arrange yet.
    await expect(page.getByRole("button", { name: /sort and filter/i })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Daily pack" })).toHaveCount(0);
    await invitation.getByRole("link", { name: /open your first pack/i }).click();
    await expect(page).toHaveURL(/\/players\/pack$/);
  });

  // The pack on the dock stands up over the page, and it had the middle of this button.
  test("keeps the way to the roster clear of the dock on a short phone", async ({ page }) => {
    for (const size of [
      { width: 320, height: 568 },
      { width: 360, height: 600 },
    ]) {
      // prettier-ignore
      await page.setViewportSize(size);
      await page.goto("/players");
      const all = page.getByRole("button", { name: /^see all/i });
      await expect(all).toBeVisible();
      for (const down of [0.15, 0.5, 0.85]) {
        const hit = await all.evaluate((el, part) => {
          const box = el.getBoundingClientRect();
          const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height * part);
          return at?.closest("a, button")?.textContent;
        }, down);
        expect(hit, `${size.width}x${size.height} at ${down}`).toMatch(/^See all/);
      }
    }
  });

  test("draws a dark ring on the gold ticket for a keyboard", async ({ page }) => {
    await page.goto("/players");
    const open = page.getByRole("link", { name: /open your first pack/i });
    await open.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(open).toBeFocused();
    const ring = await open.evaluate((el) => {
      const at = getComputedStyle(el);
      return { style: at.outlineStyle, color: at.outlineColor };
    });
    expect(ring.style).toBe("solid");
    // Lightness first: the ticket is at 0.76 and up, the mint of every other ring at 0.87.
    expect(Number(/^oklch\(([\d.]+)/.exec(ring.color)?.[1])).toBeLessThan(0.3);
  });

  test("asks somebody to finish a pack they walked away from", async ({ page }) => {
    await seedPack(page, [0]);
    await page.goto("/players");
    const ticket = page.getByRole("link", { name: "Finish pack" });
    await expect(ticket).toBeVisible();
    await expect(ticket).toHaveAccessibleDescription(/2 cards left/);
  });

  test("counts down to the next one once today's is spent", async ({ page, server }) => {
    await asMember(page);
    // A day that resets far enough ahead that the countdown is stable however
    // long the run takes.
    // asMember is required so that usePackStatus is enabled (gated on actor) and
    // the stubbed resetsAt is actually used; without it the countdown falls back
    // to nextLocalMidnight which can be under an hour on CI and the regex fails.
    await asMember(page);
    server.set("getPackStatus", {
      claimed: true,
      day: LEAGUE_DAY,
      openedToday: true,
      dealable: true,
      secretsOwned: 1,
      resetsAt: new Date(Date.now() + 6 * 3_600_000).toISOString(),
    });
    await seedPack(page, [0, 1, 2]);
    await page.goto("/players");
    await expect(page.getByText(/^next pack in \d+h$/i)).toBeVisible();
    // Nothing left to open, so what the ticket leads to is what was in it.
    const main = page.getByRole("main");
    await expect(main.getByRole("link", { name: "Daily pack" })).toHaveCount(0);
    await expect(main.getByRole("link", { name: "View recap" })).toBeVisible();
  });

  test("draws the streak ladder and claims a rung without leaving home", async ({
    page,
    server,
  }) => {
    await asMember(page);
    server.set("getMyCardStats", BEEN_BEFORE);
    server.set("getStreakStatus", {
      kind: "member",
      current: 3,
      startedOn: "2026-07-26",
      lastOpenedOn: "2026-07-28",
      openedToday: true,
      today: "2026-07-28",
      canClaim: true,
      milestones: [
        { days: 3, label: "Three Days", blurb: "A bonus secret, on the house.", tierFloor: null, earned: true, claimed: false }, // prettier-ignore
        { days: 7, label: "One Week", blurb: "Seven days straight. Rare or better.", tierFloor: "rare", earned: false, claimed: false }, // prettier-ignore
      ],
    });
    // Deliberately absent from DEFAULT_RESPONSES, so nothing reaches the payout
    // unless a test means it to.
    server.set("claimStreakMilestone", {
      ok: true,
      milestone: 3,
      streak: 3,
      startedOn: "2026-07-26",
      duplicate: false,
      card: SECRET_CARD,
    });

    await page.goto("/players");
    await expect(page.getByRole("button", { name: /^day 3 of your streak/i })).toBeVisible();
    await page.getByRole("button", { name: "Claim day 3 reward" }).click();
    // The same ceremony the pack summary opens, from a surface the stand is long
    // gone from.
    await expect(page.getByTestId("milestone-reveal")).toBeVisible({ timeout: 20_000 });
  });

  test("offers the reward that starts the streak over after every other one", async ({
    page,
    server,
  }) => {
    await asMember(page);
    server.set("getMyCardStats", BEEN_BEFORE);
    server.set("getStreakStatus", {
      kind: "member",
      current: 60,
      startedOn: "2026-05-30",
      lastOpenedOn: "2026-07-28",
      openedToday: true,
      today: "2026-07-28",
      canClaim: true,
      milestones: [
        { days: 7, label: "One Week", blurb: "", tierFloor: "rare", earned: true, claimed: false },
        { days: 30, label: "Thirty Days", blurb: "", tierFloor: "legendary", earned: true, claimed: false }, // prettier-ignore
        { days: 60, label: "Sixty Days", blurb: "", tierFloor: "mythic", earned: true, claimed: false }, // prettier-ignore
      ],
    });

    await page.goto("/players");
    await expect(page.getByRole("button", { name: "Claim day 30 reward" })).toBeVisible();
    await expect(page.getByText("2 more after this one.")).toBeVisible();

    // The ladder behind the streak offers the same one, and says why it is not the big one.
    await page.getByRole("button", { name: /^day 60 of your streak/i }).click();
    const ladder = page.getByRole("dialog", { name: "Your streak" });
    await expect(ladder.getByRole("button", { name: "Claim day 30 reward" })).toBeVisible();
    await expect(ladder.getByText(/collected last/i)).toBeVisible();
  });
});
