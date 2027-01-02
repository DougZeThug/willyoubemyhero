import { test, expect, PLAYERS } from "./fixtures";
const scope = "00000000-0000-4000-8000-000000000123";
const label = "Annie Pham · Hero Art";
test("private wishlist opens directly, saves once and previews matching without sending", async ({
  page,
  server,
}) => {
  await page.addInitScript(
    ([id]) => {
      localStorage.setItem("wwbh:member-token", `m.${id}.${Date.now() + 3600000}.signature`);
    },
    [PLAYERS[0].pid],
  );
  let saved = false;
  const calls: string[] = [];
  const answer = ({ action }: { action: string }) => {
    calls.push(action);
    if (action === "search") return { choices: [{ label, key: scope }], cursor: null };
    if (action === "add") saved = true;
    return {
      scope,
      available: true,
      joined: false,
      live: true,
      items: saved ? [{ kind: "exact", key: scope, version: scope, label, roster: null }] : [],
    };
  };
  server.set("getWishlistState", answer);
  server.set("wishlistRequest", answer);
  await page.goto("/players/trade?wishlist=1");
  const sheet = page.getByRole("dialog", { name: "Wishlist" });
  await sheet.getByRole("button", { name: "Add cards" }).click();
  await sheet.getByRole("button", { name: "Find a card" }).click();
  await sheet.getByRole("searchbox").fill("Annie");
  await sheet.getByRole("button", { name: label }).click();
  await expect(sheet.getByText(`${label} saved.`, { exact: true })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Find a card" })).toBeVisible();
  await sheet.getByRole("button", { name: "Back", exact: true }).click();
  await expect(sheet.getByText(/My wishlist · 1 of 8/u)).toBeVisible();
  await sheet.getByRole("button", { name: "Find trades" }).click();
  await expect(sheet.getByText(/No offer is sent/u)).toBeVisible();
  await sheet.getByRole("button", { name: "Keep private" }).click();
  await expect(sheet.getByText(/Only you can see/u)).toBeVisible();
  expect(calls.filter((a) => a === "add")).toHaveLength(1);
  expect(calls).not.toContain("join");
  expect(calls).not.toContain("send");
});

test("the exact reciprocal pair stays editable through Review and Back without sending", async ({
  page,
  server,
}) => {
  const [me, other] = PLAYERS;
  await page.addInitScript(
    (id) => localStorage.setItem("wwbh:member-token", `m.${id}.${Date.now() + 3600000}.signature`),
    me.pid,
  );
  const calls: string[] = [];
  const sammi = {
    name: "Sammi Baker",
    tier: "rare",
    pullId: "rare",
    cardId: "sammi",
    viewerOwns: true,
    artUrl: null,
    lastCopy: false,
    collection: null,
  };
  const extra = { ...sammi, name: "Orbit", cardId: "orbit", pullId: "extra", lastCopy: true };
  const annie = {
    name: "Annie Pham",
    tier: "epic",
    pullId: "first",
    viewerOwns: false,
    artUrl: null,
    lastCopy: false,
    collection: null,
  };
  server.set(
    "getClaimRoster",
    PLAYERS.map((p) => ({ id: p.pid, name: p.name, reachable: true })),
  );
  server.set("getTradeSpares", ({ participantId }: { participantId: string }) => ({
    participantId,
    roster: [],
    blocked: [],
    ownedRoster: [],
    secrets:
      participantId === me.pid
        ? [sammi, { ...sammi, tier: "legendary", pullId: "best" }, extra]
        : [annie, { ...annie, pullId: "second" }],
  }));
  const answer = ({ action }: { action: string }) => {
    calls.push(action);
    if (action === "matches")
      return {
        leads: [
          { key: scope, name: other.name, give: sammi.name, get: label, notice: null, exact: true },
        ],
        cursor: null,
      };
    if (action === "review") return { last: [extra.pullId] };
    if (action === "prepare")
      return {
        recipientId: other.pid,
        name: other.name,
        give: {
          kind: "secret",
          copy: "rare",
          grade: "rare",
          keep: "legendary",
          label: sammi.name,
          held: 2,
        },
        want: { kind: "secret", copy: "first", grade: "epic", label },
      };
    if (action === "shortcuts") return [null];
    return { scope, items: [], joined: true, live: true, available: true };
  };
  server.set("getWishlistState", answer);
  server.set("wishlistRequest", answer);
  await page.goto("/players/trade?wishlist=1");
  await page.getByRole("button", { name: /See match with/u }).click();
  await expect(page.getByText(/Not yours yet/u).first()).toBeVisible();
  await page.getByRole("button", { name: "Build offer" }).click();
  const builder = page.getByRole("dialog", { name: "Make an offer" });
  await expect(builder.getByRole("region", { name: "You give" })).toContainText(sammi.name);
  await expect(builder.getByRole("region", { name: "You get" })).toContainText(annie.name);
  const tray = builder.getByRole("region", { name: "You give" });
  await tray.getByRole("button", { name: /add your cards/iu }).click();
  const picker = page.getByRole("dialog").last();
  await picker.getByRole("button", { name: /Orbit/u }).first().click();
  await picker.getByRole("button", { name: /^done$/iu }).click();
  await expect(tray).toContainText("Orbit");
  await builder.getByRole("button", { name: "Review", exact: true }).click();
  await expect(builder.getByRole("button", { name: "Send offer" })).toBeVisible();
  await expect(builder).toContainText("You will have no copy of Orbit left.");
  expect(calls).toContain("review");
  await page.goBack();
  await expect(builder.getByRole("button", { name: "Review", exact: true })).toBeVisible();
  await expect(tray).toContainText("Orbit");
  await page.goBack();
  await expect(page.getByRole("dialog", { name: "Wishlist" })).toBeVisible();
  expect(calls).not.toContain("send");
});
