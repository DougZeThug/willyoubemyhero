// Before/after screenshots for the software factory's polish runs.
//
// NOT a test of behaviour. It is skipped unless FACTORY_SHOTS is set, so the CI
// e2e job reports it as skipped and pays nothing for it. `.claude/factory/shots.mjs`
// runs it twice, once on the base commit ("before") and once on the branch
// ("after"), and lays the two sets side by side.
//
// It goes through the same playwright.config.ts as every other spec on purpose:
// that config points every Supabase variable at a dead local address, and server
// functions are stubbed in the browser (fixtures.ts), so a capture cannot reach
// the live project. Do not give this its own config.
//
// One browser context per capture, and the full-page shot taken last in it:
// Chromium drops the mobile device-metrics override after a fullPage screenshot,
// which would make every later control render at its desktop size.
import fs from "node:fs";
import path from "node:path";
import { devices, type Page } from "@playwright/test";
import {
  EVENT_ID,
  BUNDLE,
  expect,
  PLAYERS,
  FOIL_MODULE,
  packResponse,
  rosterSlot,
  SECRET_CARD,
  sealedPack,
  secretSlot,
  stubServerFns,
  tearPack,
  test,
  turnCard,
  type ServerFnMock,
  packRecap,
} from "./fixtures";
import { leagueDay } from "../src/lib/league-day";

const LABEL = process.env.FACTORY_SHOTS ?? "";
const OUT = process.env.FACTORY_SHOT_DIR ?? "";
const ONLY = (process.env.FACTORY_SHOT_SCENES ?? "").split(",").filter(Boolean);
const ONLY_VIEWPORTS = (process.env.FACTORY_SHOT_VIEWPORTS ?? "").split(",").filter(Boolean);

// Phone widths from the audit's own set, plus one desktop.
const VIEWPORTS = [
  { name: "320", width: 320, height: 844, phone: true },
  { name: "390", width: 390, height: 844, phone: true },
  { name: "430", width: 430, height: 932, phone: true },
  { name: "desktop", width: 1280, height: 800, phone: false },
];

// Only for scenes that list one in `viewports`: the smallest phone the pack page is
// expected to survive, and the width most Android phones have. Kept out of VIEWPORTS so
// existing scenes' file sets do not change.
const EXTRA_VIEWPORTS = [
  { name: "360x640", width: 360, height: 640, phone: true },
  { name: "412", width: 412, height: 915, phone: true },
  { name: "landscape", width: 740, height: 360, phone: true },
  { name: "320x568", width: 320, height: 568, phone: true },
  { name: "360", width: 360, height: 780, phone: true },
];

const MEMBER_KEY = "wwbh:member-token";

const OWNS = {
  cards: [
    { eventParticipantId: "ep-alice", pullCount: 2, edition: "gold", firstPulledAt: "2026-07-28T10:00:00Z" }, // prettier-ignore
    { eventParticipantId: "ep-bob", pullCount: 1, edition: "standard", firstPulledAt: "2026-07-28T10:00:00Z" }, // prettier-ignore
    { eventParticipantId: "ep-carol", pullCount: 1, edition: "silver", firstPulledAt: "2026-07-29T10:00:00Z" }, // prettier-ignore
  ],
  packsOpened: 2,
  firstPackOn: "2026-07-28",
};

async function asMember(page: Page) {
  await page.addInitScript(
    ([key, token]) => {
      localStorage.setItem(key, token);
      localStorage.setItem("wwbh:member-name", "Alice Ace");
    },
    [MEMBER_KEY, `m.p-alice.${Date.now() + 60 * 60_000}.signature`] as const,
  );
}

/**
 * A stored Supabase session, so useAuthUser() finds a user without the network.
 * The gate only renders for someone signed in who has not claimed a player. The
 * storage key is sb-<first label of the project host>-auth-token, and the
 * capture's dead host is 127.0.0.1; the far-future expiry keeps the client from
 * trying to refresh against it.
 */
async function asSignedInGuest(page: Page) {
  await page.addInitScript(() => {
    const user = {
      id: "00000000-0000-4000-8000-0000000000aa",
      aud: "authenticated",
      role: "authenticated",
      email: "jane.doe@example.com",
      app_metadata: {},
      user_metadata: {},
      created_at: "2026-01-01T00:00:00Z",
    };
    localStorage.setItem(
      "sb-127-auth-token",
      JSON.stringify({
        access_token: "capture.access.token",
        refresh_token: "capture-refresh",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 24 * 3600,
        user,
      }),
    );
  });
}

/**
 * Open the sort sheet. The page is server-rendered, so the Roster heading is on
 * screen before React hydrates; a click in that gap is silently lost. Retrying
 * until the sheet is actually there is steadier than guessing a delay.
 */
async function openSortSheet(page: Page) {
  await expect(async () => {
    await page.getByRole("button", { name: "Sort and filter", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Binder settings" })).toBeVisible({ timeout: 1_500 }); // prettier-ignore
  }).toPass({ timeout: 15_000 });
}

/**
 * A drawn card for the scene that needs art to light. Kept in this file rather than
 * shared with card-viewer.spec.ts, because shots.mjs copies only this spec onto the
 * base commit and an import the base does not have would fail its half of the run.
 */
const ART_URL = "https://card-art.test/alice.svg";
/** Never fetched: these scenes show what offers an introduction, not the film. */
const FILM_URL = "https://card-art.test/film.webp";
const ART_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1120" viewBox="0 0 800 1120">
  <defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#12345c"/><stop offset="1" stop-color="#b0413e"/></linearGradient></defs>
  <rect width="800" height="1120" fill="url(#g)"/>
  <circle cx="400" cy="400" r="210" fill="#e8c9a0"/><path d="M120 860 400 560l280 300z" fill="#1d7a6b"/>
  <rect y="860" width="800" height="260" fill="#0b0d12"/>
  <text x="400" y="1010" font-family="sans-serif" font-size="110" font-weight="900" text-anchor="middle" fill="#fff">ALICE ACE</text>
</svg>`;

/**
 * The same drawn card with depth. The maps are numbers rather than a picture: red is
 * how high the art stands (0 far away, about 128 the card's own surface), green the
 * same for the backdrop, blue where the frame and the nameplate cover everything. No
 * real card art or photo belongs in this file.
 */
const DEEP_URL = "https://card-art.test/deep.svg";
const MAPS_URL = "https://card-art.test/deep-maps.svg";
const BACKDROP_URL = "https://card-art.test/deep-backdrop.svg";
const BACK_URL = "https://card-art.test/back.svg";
const FAR_SCENE = `<rect width="800" height="1120" fill="#12345c"/>
  ${[80, 240, 400, 560, 720].map((x) => `<rect x="${x - 45}" y="90" width="90" height="780" fill="#b0413e"/>`).join("")}`;
const FIGURE = '<circle cx="400" cy="400" r="170"/><path d="M170 880 400 520l230 360z"/>';
const SURFACE = '<path fill-rule="evenodd" d="M0 0h800v1120H0zM45 45v815h710V45z"/>';
const drawing = (scale: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${800 * scale}" height="${1120 * scale}" viewBox="0 0 800 1120">${body}</svg>`;
const PICTURES: Record<string, string> = {
  [ART_URL]: ART_SVG,
  [DEEP_URL]: drawing(
    1,
    `${FAR_SCENE}<g fill="#e8c9a0">${FIGURE}</g><g fill="#0b0d12">${SURFACE}</g>
    <text x="400" y="1010" font-family="sans-serif" font-size="110" font-weight="900" text-anchor="middle" fill="#fff">ALICE ACE</text>`,
  ),
  [MAPS_URL]: drawing(
    2,
    `<rect width="800" height="1120" fill="rgb(10,10,0)"/><g fill="rgb(100,10,0)">${FIGURE}</g><g fill="rgb(128,10,255)">${SURFACE}</g>`,
  ),
  [BACKDROP_URL]: drawing(1, FAR_SCENE),
  [BACK_URL]: drawing(
    1,
    `<rect width="800" height="1120" fill="#12345c"/><path d="M60 60h680v1000H60z" fill="none" stroke="#e8c9a0" stroke-width="16"/>
    <path d="M400 250 640 560 400 870 160 560z" fill="#b0413e"/><circle cx="400" cy="560" r="110" fill="#e8c9a0"/>`,
  ),
};

type Scene = {
  name: string;
  /** Stub the data this scene needs, before the first navigation. */
  arrange?: (server: ServerFnMock) => void;
  /** Drive the page into the state to photograph, after it has loaded. */
  act?: (page: Page, server: ServerFnMock) => Promise<void>;
  /** Route to open. Defaults to the Vault. */
  path?: string;
  /** What proves the page has loaded. Defaults to the Vault's Roster heading and Alice link. */
  ready?: (page: Page) => Promise<void>;
  /** Names from EXTRA_VIEWPORTS to capture in addition to the default set. */
  viewports?: string[];
  /** The foil pack rather than the plain one the fixtures put in its place. Needs WebGL2. */
  foil?: boolean;
  /** False for a guest: no member token. Defaults to true. */
  member?: boolean;
  /** Hold the commissioner's token as well, for the controls only they see. */
  admin?: boolean;
  /** Seed a signed-in Supabase account that is not a member yet (the signup gate). */
  signedIn?: boolean;
  /**
   * Leave motion on. Everything else is captured with it reduced, so that two
   * renders of the same screen match; a scene that sets this will not match itself
   * exactly, and has to be compared by eye.
   */
  motion?: boolean;
};

const packReady = async (page: Page) => {
  await expect(sealedPack(page)).toBeVisible({ timeout: 40_000 });
};

// The stand, with the first card on it. Reduced motion is on in the context, so
// the tear is short, but the step counter is the thing that proves it is there.
const toStand = async (page: Page, cards = 3) => {
  await tearPack(page);
  await expect(page.getByTestId("stand-step")).toHaveText(`1 / ${cards}`, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: /reveal all/i })).toBeEnabled();
};

/** The event's own back, which is what the foil pack is printed with. */
const withBack = (server: ServerFnMock) => {
  server.set("getEventCardBack", { urls: { thumb: BACK_URL, medium: BACK_URL, large: BACK_URL } });
};

/** Half torn, with the finger still down: the plain pack springs shut when it lifts. */
const halfTorn = async (page: Page) => {
  // Tolerant: the before tree has no foil, nor does a browser with no WebGL2.
  await page
    .getByTestId("foil-pack")
    .waitFor({ timeout: 8_000 })
    .catch(() => undefined);
  const box = await sealedPack(page).boundingBox();
  if (!box) return;
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.15);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.12, { steps: 12 });
};

const toSummary = async (page: Page, cards = 3) => {
  await toStand(page, cards);
  await page.getByRole("button", { name: /reveal all/i }).click();
  await expect(packRecap(page)).toBeVisible({ timeout: 30_000 });
  // The record is below the fold on a phone, and it is what a capture is here to compare.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
};

/** Hold the open card at a lean once its depth is up, which is the only time depth shows. */
const leanLayered = async (page: Page) => {
  // Tolerant: the before tree has no depth, nor does a browser with no WebGL2.
  await page
    .locator("[data-layered] canvas")
    .waitFor({ timeout: 8_000 })
    .catch(() => undefined);
  const box = await page.getByTestId("card-viewer").locator(".holo-scene").first().boundingBox(); // prettier-ignore
  if (!box) return;
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.move(box.x + box.width * 0.88, box.y + box.height * 0.4, { steps: 4 });
};

const PACK = {
  path: "/players/pack",
  ready: packReady,
  viewports: ["320x568"],
  arrange: (server: ServerFnMock) => server.set("openPack", packResponse()),
};

/** What the server says on a day whose pack is not the ordinary three. */
const SPECIAL_STATUS = {
  claimed: true,
  day: leagueDay(),
  openedToday: false,
  dealable: true,
  secretsOwned: 0,
  resetsAt: null,
  packSize: 5,
  title: "Happy New Year",
  line: "Five cards, today only. At least one is from the party.",
  opensAt: null,
};
const SPECIAL_CARDS = ["Gary The Grill", "The Gazebo", "Sir Barks A Lot", "Bean D.Bag", "Dana (Lawn Chairs)"]; // prettier-ignore
const SPECIAL_PACK = {
  ...PACK,
  arrange: (server: ServerFnMock) => {
    server.set("getPackStatus", SPECIAL_STATUS);
    server.set(
      "openPack",
      packResponse(
        SPECIAL_CARDS.map((name, i) =>
          secretSlot({
            id: `special-${i}`,
            pullId: `pull-${i}`,
            card: { ...SECRET_CARD, id: `special-${i}`, name, artUrl: ART_URL },
          }),
        ),
      ),
    );
  },
};

/** The January pack as Admin lists it: five cards, one of them promised from the party. */
const LAUNCH_PACK = { day: "2999-01-01", cardCount: 5, promisedSet: "party", promisedCount: 1, sets: ["party", "pets"], title: "Happy New Year", heldUntil: "2999-01-01T05:01:00Z" }; // prettier-ignore
const launchPlan = (pack: object) => ({ ready: true, goesLiveAt: "2999-01-01T05:01:00Z", backUrl: BACK_URL, packs: [{ ...LAUNCH_PACK, ...pack }], films: { players: ["ep-alice"], secrets: 11 } }); // prettier-ignore

/** The switch, with cards waiting behind it, and the box that takes a zip of new ones. */
const CARD_LAUNCH = {
  name: "card-launch",
  admin: true,
  path: "/admin",
  arrange: (server: ServerFnMock) => {
    const row = (id: string, name: string, collection: string, hasIntro: boolean) => ({ ...SECRET_CARD, id, name, collection, active: true, weight: 100, hasArt: true, artUrl: ART_URL, hasDepth: true, hasIntro, waiting: true, ownerCount: 0 }); // prettier-ignore
    server.set("getCardLaunch", launchPlan({}));
    server.set("listSecretCards", {
      cards: [
        row("secret-gary", "Gary The Grill", "party", true),
        row("secret-gazebo", "The Gazebo", "pets", false),
        row("secret-barks", "Sir Barks A Lot", "pets", false),
      ],
      collections: [
        { id: "party", label: "Garden Party", accent: null, active: true },
        { id: "pets", label: "Garden Pets", accent: null, active: true },
        { id: "chairs", label: "Lawn Chairs", accent: null, active: true },
      ],
      participants: [],
      claimedMembers: 0,
      exhausted: false,
    });
    server.set("listCardPromptTemplates", { templates: [] });
    server.set("listCardPromptRuns", { runs: [] });
    server.set("listMemberClaims", []);
    server.set("getAwardTally", { tally: {}, totalVotes: 0 });
    server.set("getOwnershipAudit", { players: [], stranded: [] });
  },
  ready: async (page: Page) => {
    await openCards(page);
    await expect(page.getByText(/^3 cards are waiting/)).toBeVisible({ timeout: 40_000 });
  },
  act: async (page: Page) => {
    await page
      .getByRole("heading", { name: "Card Launch" })
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
  },
};

// The dust shop. Dust on is the commissioner's switch, carried on the event.
const DUST_ON = (server: ServerFnMock, balance: number) => {
  server.set("getActiveEvent", { ...BUNDLE.event, dust_enabled: true });
  server.set("getDustBalance", { balance });
};

const roster = (copyId: string, ep: string, edition: string, assertedBy = "server") => ({
  copyId,
  eventParticipantId: ep,
  edition,
  viewerOwns: true,
  assertedBy,
});

const secret = (
  pullId: string,
  name: string,
  tier: string,
  over: Record<string, unknown> = {},
) => ({
  pullId,
  name,
  artUrl: null,
  tier,
  collection: null,
  lastCopy: false,
  viewerOwns: true,
  ...over,
});

const spares = (rosterRows: unknown[], secrets: unknown[], ownedRoster = rosterRows) => ({
  participantId: "p-alice",
  ownedRoster,
  roster: rosterRows,
  secrets,
  blocked: [],
});

// A rich set, so every section has rows. The secret is a last copy filed into the
// longest-labelled shipped set ("Cornhole Collection"): the worst case for its meta line.
const RICH_ROSTER = [
  roster("00000000-0000-4000-8000-0000000000c1", "ep-alice", "gold"),
  roster("00000000-0000-4000-8000-0000000000c2", "ep-bob", "silver"),
  roster("00000000-0000-4000-8000-0000000000c3", "ep-carol", "standard", "client"),
];
const RICH_SECRETS = [
  secret("00000000-0000-4000-8000-0000000000a1", "Gary The Grill", "legendary", { collection: "cornhole", lastCopy: true }), // prettier-ignore
  secret("00000000-0000-4000-8000-0000000000a2", "Sir Barks A Lot", "rare", { collection: "pets" }),
];
const RICH_SPARES = spares(RICH_ROSTER, RICH_SECRETS);

// Five re-rollable cards, which is more than a small phone's sheet holds.
const MANY_ROSTER = [
  ...RICH_ROSTER,
  roster("00000000-0000-4000-8000-0000000000c4", "ep-dave", "bronze"),
  roster("00000000-0000-4000-8000-0000000000c5", "ep-alice", "silver"),
];
const MANY_SPARES = spares(MANY_ROSTER, RICH_SECRETS);

// Duplicates of two secrets plus a loose single: the grouped Sell list.
const DUPE_SECRETS = [
  secret("00000000-0000-4000-8000-0000000000d1", "Gary The Grill", "legendary", { collection: "cornhole" }), // prettier-ignore
  secret("00000000-0000-4000-8000-0000000000d2", "Gary The Grill", "rare", { collection: "cornhole" }), // prettier-ignore
  secret("00000000-0000-4000-8000-0000000000d3", "Gary The Grill", "common", { collection: "cornhole" }), // prettier-ignore
  secret("00000000-0000-4000-8000-0000000000d4", "Sir Barks A Lot", "epic", { collection: "pets" }),
  secret("00000000-0000-4000-8000-0000000000d5", "Sir Barks A Lot", "common", { collection: "pets" }), // prettier-ignore
  secret("00000000-0000-4000-8000-0000000000d6", "Loose Leaf", "rare", { collection: null }),
];
const DUPE_SPARES = spares(RICH_ROSTER, DUPE_SECRETS);

const SHOP = {
  path: "/players/shop",
  viewports: ["320x568"],
  ready: async (page: Page) => {
    await expect(page.getByRole("heading", { name: "Market", level: 1 })).toBeVisible({ timeout: 40_000 }); // prettier-ignore
  },
};

/** Behind the counter: the dust desk, and one of its sheets if it is named. */
const deskTo = async (page: Page, counter?: RegExp) => {
  const row = page.getByRole("button", { name: counter ?? /^sell a secret/i });
  // Hydration can lose an early click, so retry until the desk is really up.
  await expect(async () => {
    await page.getByRole("button", { name: "Dust desk", exact: true }).click();
    await expect(row).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 40_000 });
  if (!counter) return;
  await row.click();
  // Lines only exist once getTradeSpares has answered.
  await expect(page.getByRole("dialog").getByRole("listitem").first()).toBeVisible();
};

const LISTING_ITEM = (ep: string, edition: string) => ({ kind: "roster", eventParticipantId: ep, edition }); // prettier-ignore

const LISTINGS = (server: ServerFnMock) => {
  server.set("getMarketListings", {
    listings: [
      { id: "l-1", sellerId: "p-bob", price: 40, createdAt: "2026-08-30T00:00:00Z", item: LISTING_ITEM("ep-bob", "silver") }, // prettier-ignore
      { id: "l-2", sellerId: "p-carol", price: 120, createdAt: "2026-08-30T00:00:00Z", item: LISTING_ITEM("ep-alice", "gold") }, // prettier-ignore
    ],
    nudgeTopic: null,
  });
  server.set("getMyStall", {
    active: [
      { id: "l-3", sellerId: "p-alice", price: 75, createdAt: "2026-08-30T00:00:00Z", item: LISTING_ITEM("ep-carol", "standard"), status: "active", buyerId: null, resolvedAt: null }, // prettier-ignore
    ],
    recent: [],
  });
};

// Self contained: the factory copies just this spec to the comparison checkout.
function pullScene(kind: string): Scene {
  const name =
    kind === "anonymous" ? null : kind === "large" ? "AlexandriaWinterbourne" : "Ryan Pham";
  const today = "2027-01-03";
  const grouped = kind === "grouped" || kind === "card";
  const latest = {
    key: "fixture-head",
    day: today,
    name,
    seen: false,
    count: grouped ? 2 : 1,
    cards:
      kind === "anonymous"
        ? []
        : [{ kind: "roster", id: "ep-alice", eventId: EVENT_ID, edition: "gold", count: 2 }],
  };
  const moments =
    kind === "empty"
      ? []
      : kind === "anonymous"
        ? [latest]
        : [
            latest,
            {
              key: "fixture-before",
              day: "2027-01-02",
              name: null,
              seen: true,
              count: 1,
              cards: [],
            },
            {
              key: "fixture-first",
              day: "2027-01-01",
              name: "Annie Pham",
              seen: true,
              count: 2,
              cards: [],
            },
          ];
  const total = moments.reduce((sum, row) => sum + row.count, 0);
  return {
    name: `pull-${kind}`,
    path: "/you",
    viewports: ["320x568", "360x640", "412", "landscape"],
    arrange(server) {
      server.set("getPullSummary", {
        eligible: true,
        showName: false,
        indicator: true,
        unread: Boolean(total),
        today,
        latest: moments[0] ?? null,
        week: total,
      });
      server.set("getPullHistory", {
        since: "2027-01-01",
        today,
        total,
        collectors: moments.length,
        holders: 3,
        week: total,
        highest: null,
        moments,
        next: null,
      });
      server.set("getPullMoment", latest);
      server.set("getEventCardUrls", {
        "ep-alice": { front: { thumb: ART_URL, medium: ART_URL, large: ART_URL } },
      });
      if (kind !== "row" && total) server.set("acknowledgePulls", { ok: true });
      if (kind === "privacy" || kind === "denied") server.set("pullDevice", { status: "off" });
    },
    async ready(page) {
      await expect(page.getByRole("heading", { name: /Alice Ace/i })).toBeVisible({
        timeout: 30_000,
      });
    },
    async act(page) {
      if (kind === "large") await page.addStyleTag({ content: "html{font-size:200% !important}" });
      if (kind === "privacy" || kind === "denied")
        await page.evaluate(() => {
          Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
        });
      if (kind === "denied" || kind === "privacy")
        await page.evaluate(
          (permission) => {
            Object.defineProperty(window, "Notification", {
              configurable: true,
              value: { permission },
            });
          },
          kind === "denied" ? "denied" : "default",
        );
      const row = page.getByRole("button", { name: /Who pulled you/i });
      // The before build has only the pass.
      if (LABEL === "before" && !(await row.count())) return;
      await expect(row).toBeVisible();
      if (kind === "row") return;
      await row.click();
      const sheet = page.getByRole("dialog", { name: "Who pulled you" });
      await expect(sheet).toBeVisible();
      await expect(
        sheet.getByText(kind === "empty" ? /Your first appearance/ : /Latest pull/),
      ).toBeVisible();
      if (grouped) {
        await sheet.getByRole("button", { name: "Show your card" }).click();
        await expect(sheet.getByRole("button", { name: "See my card" })).toBeVisible();
      }
      if (kind === "card") {
        await sheet.getByRole("button", { name: "See my card" }).click();
        await expect(page.getByTestId("card-viewer")).toBeVisible();
      }
      if (kind === "privacy" || kind === "denied") {
        await sheet.getByRole("button", { name: /Pull alerts/ }).click();
        await expect(page.getByRole("button", { name: /Show my name/ })).toBeVisible();
        if (kind === "denied")
          await page.getByText(/Notifications are blocked/).scrollIntoViewIfNeeded();
        else await page.getByText("Not now", { exact: true }).scrollIntoViewIfNeeded();
      }
    },
  };
}

// The feed has no route on main. Pair the existing recap and pass, then
// keep the new states beside those comparisons in the same neutered browser.
function communityScene(): Scene {
  const day = leagueDay();
  const key = "00000000-0000-4000-8000-000000000123";
  const headline = "Ryan Pham pulled a Mythic.";
  const reaction = { cheer: 1, frame: 1, sign: 0, choice: null, version: 1 };
  const lead = { key, kind: "mythic", headline, day, mine: true, reaction };
  const summary = {
    scope: key,
    enabled: true,
    reactions: true,
    trades: true,
    privacy: true,
    key,
    detail: "2 reactions to your pull",
  };
  const older = (n: number) => new Date(Date.parse(day) - n * 86400000).toISOString().slice(0, 10);
  const syntheticKey = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const cursors = new Map([12, 24].map((n) => [syntheticKey(1000 + n), n]));
  const freshWeek = () =>
    Array.from({ length: 30 }, (_, i) => ({
      ...lead,
      key: syntheticKey(i + 1),
      mine: false,
      day: older(Math.floor(i / 5)),
      ...[
        { headline, kind: "mythic" },
        { headline: "Sammi Baker found a Hero Art card.", kind: "hero" },
        { headline: "Morgan O’Neil-Santos and Taylor Rivera-Weiss traded cards.", kind: "trade" },
        { headline: "Alice Ace completed the Pets set.", kind: "set" },
        { headline: "Annie Pham pulled a Legendary.", kind: "legendary" },
      ][i % 5],
    }));
  let week = freshWeek();
  let mode = "author";
  function answer({ action, cursor }: { action: string; cursor?: string }) {
    if (mode === "paused") return { ...summary, enabled: false, detail: null, key: null };
    if (action === "summary") return summary;
    if (action === "preview") return { ...lead, posted: null, token: key };
    if (action === "sharing")
      return { enabled: true, trades: true, optedIn: false, version: 0, stories: [lead] };
    if (action === "react") {
      const saved = { ...reaction, choice: "frame", frame: 2, version: 2 };
      Object.assign(week[0], { reaction: saved });
      return week[0];
    }
    const first = cursor ? cursors.get(cursor) : 0;
    if (first === undefined) throw new Error("Unknown fixture cursor");
    const stories =
      mode === "empty"
        ? []
        : mode === "quiet"
          ? [{ ...lead, day: older(4), mine: false }]
          : mode === "author"
            ? [lead]
            : week.slice(first, first + 12);
    return {
      today: day,
      stories,
      head: key,
      next: mode === "busy" && first + 12 < week.length ? syntheticKey(1000 + first + 12) : null,
      newer: false,
    };
  }
  return {
    ...PACK,
    name: "community",
    async ready(page) {
      await expect(sealedPack(page)).toBeVisible({ timeout: 90_000 });
    },
    arrange(server) {
      week = freshWeek();
      mode = "author";
      server.set(
        "openPack",
        packResponse([
          rosterSlot("ep-alice"),
          rosterSlot("ep-bob"),
          secretSlot({ card: { ...SECRET_CARD, tier: "mythic" } }),
        ]),
      );
      if (LABEL === "after") {
        server.set("getCommunitySummary", answer);
        server.set("communityRequest", answer);
      }
    },
    async act(page) {
      // A walkthrough includes several different routes and drawers.
      page.setDefaultTimeout(60_000);
      const check = expect.configure({ timeout: 60_000 });
      const dir = path.join(OUT, LABEL, "journey");
      fs.mkdirSync(dir, { recursive: true });
      const snap = async (name: string) => {
        await page.evaluate(() => document.fonts.ready);
        const original = page.viewportSize();
        if (!original) throw new Error("The factory needs an explicit viewport");
        // Exercise reflow on rotation and at large type without resetting the sheet.
        const sizes =
          original.width === 390
            ? [
                original,
                { width: 320, height: 568 },
                { width: 740, height: 360 },
                { width: 1280, height: 800 },
              ]
            : [original];
        for (const size of sizes) {
          await page.setViewportSize(size);
          if (name === "recap")
            await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          if (name === "return" || name === "paused")
            await page
              .getByRole("heading", { name: name === "return" ? "Clubhouse" : "Personal" })
              .evaluate((el) => {
                window.scrollBy(0, el.getBoundingClientRect().top - 92);
              });
          await page.waitForTimeout(300);
          const width = await page.evaluate(() => document.documentElement.scrollWidth);
          if (width > size.width) throw new Error(`${name} overflows by ${width - size.width}`);
          await page.screenshot({
            path: path.join(dir, `${name}-${size.width}.png`),
            animations: "disabled",
          });
        }
        await page.setViewportSize(original);
      };
      await toSummary(page);
      const post = page.getByRole("button", { name: /Post highlight.*Preview/u });
      if (LABEL === "after") await check(post).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await snap("recap");
      const dialog = page.getByRole("dialog");
      const close = async () => {
        await dialog.getByRole("button", { name: "Close", exact: true }).click();
        await check(dialog).toHaveCount(0);
      };
      if (LABEL === "after") {
        await post.click();
        await check(dialog).toBeVisible();
        await snap("preview");
        await close();
      }
      const you = async () => {
        await page.goto("/you");
        await check(page.getByRole("heading", { name: /Alice Ace/iu })).toBeVisible();
        await page
          .getByRole("heading", { name: "Personal" })
          .evaluate((el) => el.scrollIntoView({ block: "center" }));
      };
      await you();
      if (LABEL === "before") {
        await snap("return");
        return;
      }
      const entry = page.getByText("2 reactions to your pull");
      await check(entry).toBeVisible();
      await entry.scrollIntoViewIfNeeded();
      await snap("return");
      await entry.click();
      await check(page.getByText(/1 Cheer.*1 Frame it/u)).toBeVisible();
      await snap("author");
      await page.getByRole("button", { name: /^Remove —/u }).click();
      await check(dialog).toBeVisible();
      await snap("remove");
      await close();
      await page.getByRole("button", { name: "Community sharing" }).click();
      await check(dialog.getByText("Share completed trades")).toBeVisible();
      await snap("sharing");
      await close();
      const refresh = async (next: string) => {
        mode = next;
        await page.getByRole("button", { name: "Refresh", exact: true }).click();
        await page.evaluate(() => window.scrollTo(0, 0));
      };
      await refresh("empty");
      await check(page.getByText("Quiet week")).toBeVisible();
      await snap("empty");
      await refresh("quiet");
      await check(page.getByRole("button", { name: /^React —/u })).toBeVisible();
      await snap("quiet");
      await refresh("busy");
      await check(page.getByText("Show earlier")).toBeVisible();
      await snap("busy");
      const start = Date.now();
      await page
        .getByRole("button", { name: /^React —/u })
        .first()
        .click();
      await dialog.getByRole("button", { name: /Frame it/u }).click();
      const selected = page.getByRole("button", { name: /^Frame it —/u }).first();
      await check(selected).toBeVisible();
      console.log("Two automated taps to confirmation (ms)", Date.now() - start);
      await selected.click();
      await check(dialog.getByRole("button", { name: /Frame it/u })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await snap("selected");
      await close();
      await page.addStyleTag({ content: "html{font-size:200% !important}" });
      await page.evaluate(() => window.scrollTo(0, 0));
      await snap("large");
      await page.getByText("Show earlier").click();
      await check(
        page.getByRole("region", { name: "This week’s highlights" }).getByRole("listitem"),
      ).toHaveCount(23);
      week.splice(3, 1);
      await refresh("busy");
      await page.getByText("Show earlier").click();
      await check(page.getByText("That’s the week.")).toBeVisible();
      mode = "paused";
      await you();
      await check(page.getByText("Community sharing")).toBeVisible();
      await snap("paused");
      mode = "author";
      await you();
      await check(entry).toBeVisible();
      await entry.evaluate((el) => {
        window.scrollBy(0, el.getBoundingClientRect().top - 128);
      });
    },
  };
}

function wishlistScene(): Scene {
  const key = "00000000-0000-4000-8000-000000000111";
  let mode = "empty";
  const label = "Annie Pham · Hero Art";
  const outgoing = "Sammi Baker · Hero Art";
  const mine = {
    name: "Sammi Baker",
    cardId: SECRET_CARD.id,
    artUrl: ART_URL,
    pullId: "pull-today",
    tier: "legendary",
    viewerOwns: true,
    lastCopy: false,
  };
  const other = {
    name: "Annie Pham",
    artUrl: null,
    pullId: "annie",
    tier: "epic",
    viewerOwns: false,
    lastCopy: false,
  };
  const title = "Ryan Pham";
  const answer = ({ action }: { action: string }) => {
    if (mode === "off") return null;
    if (action === "search") return { choices: [{ key, label }], cursor: null };
    if (action === "receipt") return { key, slot: 2, count: 3, focus: key };
    if (action === "matches")
      return {
        leads: [
          {
            name: title,
            key,
            give: mode === "one" ? null : outgoing,
            get: label,
            exact: true,
            notice: null,
          },
        ],
        cursor: null,
      };
    if (action === "review") return { last: [] };
    if (action === "prepare")
      return mode === "stale"
        ? null
        : {
            recipientId: PLAYERS[1].pid,
            name: title,
            give: {
              kind: "secret",
              copy: "rare",
              grade: "rare",
              keep: "legendary",
              held: 2,
              label: outgoing,
            },
            want: { kind: "secret", copy: "annie", grade: "epic", label },
          };
    return {
      scope: key,
      live: true,
      available: true,
      fresh: mode === "new",
      joined: ["one", "new", "mutual", "stale"].includes(mode),
      items: Array.from({ length: mode === "full" ? 8 : mode === "empty" ? 0 : 2 }, (_, i) => ({
        label: [
          label,
          "Any Pets card I’m missing",
          "Any special card I’m missing",
          "Biscuit",
          "Scout",
          "Summer nights",
          "Bob Blitz · Roster",
          "Dragon",
        ][i],
        key: key.slice(0, -1) + String(i),
        version: key,
        roster: null,
        kind: i === 1 ? "set" : i === 2 ? "broad" : "exact",
      })),
    };
  };
  return {
    name: "wishlist",
    path: "/players/trade",
    arrange(server) {
      mode = "empty";
      server.set("getMyCardStats", { ...OWNS, cards: [] });
      if (LABEL === "after") {
        server.set("getWishlistState", answer);
        server.set("wishlistRequest", answer);
      }
      server.set(
        "getClaimRoster",
        PLAYERS.map((p) => ({
          id: p.pid,
          name: p.pid === PLAYERS[1].pid ? title : p.name,
          reachable: true,
        })),
      );
      server.set("getTradeSpares", {
        participantId: PLAYERS[0].pid,
        ownedRoster: [],
        roster: [],
        blocked: [],
        secrets: [
          mine,
          { ...mine, tier: "rare", pullId: "rare" },
          other,
          { ...other, pullId: "second" },
        ],
      });
      server.set(
        "openPack",
        packResponse([
          rosterSlot("ep-alice"),
          rosterSlot("ep-bob"),
          secretSlot({
            duplicate: true,
            tierBefore: "rare",
            card: { ...SECRET_CARD, tier: "legendary", name: "Sammi Baker" },
          }),
        ]),
      );
      server.set("getPullSummary", {
        eligible: true,
        showName: false,
        indicator: true,
        unread: false,
        today: leagueDay(),
        latest: null,
        week: 0,
      });
      server.set("takePullInvitation", { show: true });
      server.set("getCommunitySummary", {
        scope: key,
        enabled: true,
        reactions: true,
        trades: true,
        privacy: true,
        key,
        detail: null,
      });
      server.set("communityRequest", {
        key,
        kind: "legendary",
        day: leagueDay(),
        headline: "Alice Ace pulled a Legendary.",
        mine: true,
        reaction: { cheer: 0, frame: 0, sign: 0, choice: null, version: 1 },
        posted: null,
        token: key,
      });
    },
    async ready(page) {
      await expect(page.getByRole("button", { name: "Make an offer" })).toBeVisible({
        timeout: 90000,
      });
    },
    async act(page) {
      page.setDefaultTimeout(90000);
      const initialViewport = page.viewportSize();
      const dir = path.join(OUT, LABEL, "wishlist", String(initialViewport?.width));
      fs.mkdirSync(dir, { recursive: true });
      const snap = async (name: string) => {
        for (const [width, height, large] of [
          [390, 844, 0],
          [320, 568, 0],
          [740, 360, 0],
          [1280, 800, 0],
          [390, 844, 1],
        ]) {
          await page.setViewportSize({ width, height });
          await page.evaluate((big) => {
            document.documentElement.style.fontSize = big ? "200%" : "";
          }, large);
          await page.waitForTimeout(320);
          await page.screenshot({
            path: path.join(dir, `${name}-${width}${large ? "-large" : ""}.png`),
            animations: "disabled",
          });
        }
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "";
        });
      };
      const trade = async (next: string) => {
        mode = next;
        await page.goto(`/players/trade${next === "off" || next === "new" ? "" : "?wishlist=1"}`);
        await page.locator("h1").filter({ hasText: "Trading Post" }).first().waitFor();
        if (next === "off") await page.getByRole("button", { name: "Make an offer" }).waitFor();
        if (LABEL === "after" && next !== "off")
          await page
            .getByText(next === "new" ? "A card on your wishlist is available." : /My wishlist ·/u)
            .first()
            .waitFor();
      };
      for (const next of ["off", "empty", "private", "full", "new", "one", "stale", "mutual"]) {
        // One baseline Trading Post serves every state that main lacks.
        if (LABEL === "before" && next !== "off") continue;
        await trade(next);
        if (["mutual", "stale"].includes(next) && LABEL === "after") {
          await page.getByRole("button", { name: /See match with/u }).click();
          await page
            .getByText(next === "stale" ? /This trade changed/u : /You’ll review/u)
            .first()
            .waitFor();
        }
        await snap(next);
      }
      if (LABEL === "after") {
        await page.getByRole("button", { name: "Build offer" }).click();
        await page.getByRole("button", { name: "Review", exact: true }).waitFor();
      }
      if (LABEL === "after") await snap("draft");
      await page.goto("/players/ep-alice");
      await page
        .getByText(/You have not found this card/u)
        .first()
        .waitFor();
      await page
        .getByText(/You have not found this card/u)
        .first()
        .evaluate((el) => el.scrollIntoView({ block: "center" }));
      await snap("missing");
      await page.goto("/players/pack");
      await expect(sealedPack(page)).toBeVisible({ timeout: 90000 });
      await toSummary(page);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page
        .getByText("Sammi Baker", { exact: true })
        .last()
        .evaluate((el) => el.scrollIntoView({ block: "center" }));
      await snap("recap");
      await page
        .getByText("Let people know it was you")
        .first()
        .evaluate((el) => el.scrollIntoView({ block: "center" }));
      await snap("neighbors");
      await trade("private");
      if (initialViewport) await page.setViewportSize(initialViewport);
    },
  };
}

async function openCards(page: Page) {
  await expect(page.getByRole("heading", { name: "Timing Console" })).toBeVisible({
    timeout: 40000,
  });
  const cards = page
    .getByRole("navigation", { name: "Admin tools" })
    .getByRole("button", { name: "Cards" });
  if (await cards.count()) await cards.click();
}
const managementScene: Scene = {
  name: "admin-home",
  path: "/admin",
  admin: true,
  signedIn: true,
  arrange(server) {
    CARD_LAUNCH.arrange(server);
    server.set("getWishlistManagement", {
      core: false,
      matching: false,
      notices: false,
      delivery: false,
      revision: EVENT_ID,
      trade: true,
      installed: true,
      pilot: [],
      members: [],
      prints: [],
      labels: [],
    });
  },
  ready: async (page) => {
    await expect(page.getByRole("heading", { name: "Timing Console" })).toBeVisible({
      timeout: 40000,
    });
  },
};
const SCENES: Scene[] = [
  managementScene,
  {
    ...managementScene,
    name: "admin-features",
    act: async (page) => {
      const button = page
        .getByRole("navigation", { name: "Admin tools" })
        .getByRole("button", { name: "Features" });
      if (await button.count()) {
        await button.click();
        await expect(page.getByRole("switch", { name: "Private wishlists" })).toBeVisible({
          timeout: 40000,
        });
      }
    },
  },
  {
    name: "wishlist-guest",
    member: false,
    path: "/players/trade",
    ready: async (page) => {
      await page
        .getByText(/Swap a spare for one/u)
        .first()
        .waitFor({ timeout: 90000 });
    },
  },
  wishlistScene(),
  communityScene(),
  ...["row", "named", "anonymous", "empty", "large", "denied", "grouped", "card", "privacy"].map(
    pullScene,
  ),
  { name: "vault" },
  {
    // Something they can afford beside something they cannot, and their own stall behind it.
    ...SHOP,
    name: "shop",
    arrange: (server) => {
      // 60, not 10: 10 cannot afford the 40 listing either, and one of the two
      // should read as buyable.
      DUST_ON(server, 60);
      server.set("getTradeSpares", RICH_SPARES);
      LISTINGS(server);
    },
    act: async (page) => {
      await expect(page.getByRole("region", { name: "Cards for sale" }).getByRole("button")).toHaveCount(2, { timeout: 40_000 }); // prettier-ignore
    },
  },
  {
    // The look before a purchase: what it costs, and what is left after it.
    ...SHOP,
    name: "shop-review",
    arrange: (server) => {
      DUST_ON(server, 60);
      server.set("getTradeSpares", RICH_SPARES);
      LISTINGS(server);
    },
    act: async (page) => {
      await page.getByRole("region", { name: "Cards for sale" }).getByRole("button", { name: /bob blitz/i }).click(); // prettier-ignore
      await expect(page.getByRole("dialog", { name: "Review purchase" })).toBeVisible();
    },
  },
  {
    ...SHOP,
    name: "shop-stall",
    arrange: (server) => {
      DUST_ON(server, 60);
      server.set("getTradeSpares", RICH_SPARES);
      LISTINGS(server);
    },
    act: async (page) => {
      const withdraw = page.getByRole("button", { name: "Withdraw" });
      await expect(async () => {
        await page.getByRole("button", { name: "My stall" }).click();
        await expect(withdraw).toBeVisible({ timeout: 1_500 });
      }).toPass({ timeout: 40_000 });
    },
  },
  {
    ...SHOP,
    name: "shop-desk",
    arrange: (server) => {
      DUST_ON(server, 140);
      server.set("getTradeSpares", RICH_SPARES);
    },
    act: async (page) => {
      await deskTo(page);
      await page.getByText(/where dust comes from/i).click();
    },
  },
  {
    // Duplicate secrets grouped by name in the sell list.
    ...SHOP,
    name: "shop-dupes",
    arrange: (server) => {
      DUST_ON(server, 140);
      server.set("getTradeSpares", DUPE_SPARES);
    },
    act: async (page) => {
      await deskTo(page, /^sell a secret/i);
    },
  },
  {
    // Short of dust with rows on screen: the re-roll that cannot be paid for.
    ...SHOP,
    name: "shop-broke",
    arrange: (server) => {
      DUST_ON(server, 20);
      server.set("getTradeSpares", RICH_SPARES);
    },
    act: async (page) => {
      await deskTo(page, /^re-roll a finish/i);
    },
  },
  {
    // More cards than fit on a sheet.
    ...SHOP,
    name: "shop-many",
    arrange: (server) => {
      DUST_ON(server, 140);
      server.set("getTradeSpares", MANY_SPARES);
    },
    act: async (page) => {
      await deskTo(page, /^re-roll a finish/i);
    },
  },
  {
    ...SHOP,
    name: "shop-burn-toast",
    arrange: (server) => {
      DUST_ON(server, 140);
      server.set("getTradeSpares", RICH_SPARES);
      server.set("millCardCopy", { ok: true, awarded: 40, balance: 180 });
    },
    act: async (page) => {
      await deskTo(page, /^burn a spare/i);
      await page.getByRole("dialog").getByRole("listitem").first().getByRole("button").click();
      await page.getByRole("button", { name: /^burn for \d+ dust$/i }).click();
      await expect(page.getByText(/^Burned .*\+40 dust$/)).toBeVisible();
    },
  },
  {
    ...SHOP,
    name: "shop-unclaimed",
    member: false,
    arrange: (server) => server.set("getActiveEvent", { ...BUNDLE.event, dust_enabled: true }),
    act: async (page) => {
      await expect(page.getByRole("heading", { name: "Sell spare cards for Dust" })).toBeVisible({
        timeout: 40_000,
      });
      await expect(page.getByRole("link", { name: /i have a player code/i })).toBeVisible();
    },
  },
  {
    ...SHOP,
    name: "shop-spares-error",
    arrange: (server) => {
      DUST_ON(server, 140);
      server.fail("getTradeSpares", "capture: simulated outage");
    },
    act: async (page) => {
      await deskTo(page);
      await page.getByRole("button", { name: /^burn a spare/i }).click();
      await expect(page.getByText(/Couldn't read your spares/)).toBeVisible({ timeout: 40_000 });
    },
  },
  {
    ...SHOP,
    name: "shop-list-drawer",
    arrange: (server) => {
      DUST_ON(server, 140);
      server.set("getTradeSpares", RICH_SPARES);
    },
    act: async (page) => {
      const list = page.getByRole("button", { name: "List a spare" }).first();
      await expect(async () => {
        await page.getByRole("button", { name: "My stall" }).click();
        await list.click({ timeout: 1_500 });
        await expect(page.getByRole("dialog")).toBeVisible({ timeout: 1_500 });
      }).toPass({ timeout: 40_000 });
      // The first card on the list; each line is a button.
      await page.getByRole("dialog").getByRole("listitem").first().getByRole("button").click();
      await expect(page.locator("#market-price")).toBeVisible();
    },
  },
  {
    ...SHOP,
    name: "shop-dust-off",
    // No arrange: the fixture event carries no dust_enabled, which is dust off.
    act: async (page) => {
      await expect(page.getByText(/has not switched dust on/i)).toBeVisible({ timeout: 40_000 });
      await expect(page.getByRole("link", { name: /back to the vault/i })).toBeVisible();
    },
  },
  {
    name: "vault-sort-sheet",
    act: async (page) => {
      await openSortSheet(page);
    },
  },
  {
    name: "vault-pinned",
    act: async (page) => {
      await page.getByRole("button", { name: "Add Alice Ace to your favorites" }).click();
      await page.getByRole("heading", { name: "Favorites" }).waitFor();
    },
  },
  {
    // WebGL light on the full-size card. Reduced motion switches it off, so motion
    // stays on here.
    name: "card-light",
    motion: true,
    path: "/players/ep-alice?view=1",
    arrange: (server) =>
      server.set("getEventCardUrls", {
        "ep-alice": { front: { thumb: ART_URL, medium: ART_URL, large: ART_URL }, back: null },
      }),
    ready: async (page) => {
      await expect(page.getByTestId("card-viewer").locator("img").first()).toBeVisible({ timeout: 40_000 }); // prettier-ignore
    },
    act: async (page) => {
      // Tolerant: the before tree has no light, nor does a browser with no WebGL2.
      await page
        .locator("[data-live] canvas")
        .waitFor({ timeout: 5_000 })
        .catch(() => undefined);
    },
  },
  {
    // Depth, held at a lean, which is the only time it shows.
    name: "card-layers",
    motion: true,
    path: "/players/ep-alice?view=1",
    arrange: (server) =>
      server.set("getEventCardUrls", {
        "ep-alice": {
          front: {
            thumb: DEEP_URL,
            medium: DEEP_URL,
            large: DEEP_URL,
            layers: { maps: MAPS_URL, backdrop: BACKDROP_URL },
          },
          back: null,
        },
      }),
    ready: async (page) => {
      await expect(page.getByTestId("card-viewer").locator("img").first()).toBeVisible({ timeout: 40_000 }); // prettier-ignore
    },
    act: async (page) => {
      await leanLayered(page);
    },
  },
  {
    // The commissioner's bar, with somebody in the queue to introduce.
    name: "introduce-button",
    admin: true,
    path: "/live",
    arrange: (server) => {
      const front = { thumb: ART_URL, medium: ART_URL, large: ART_URL, intro: FILM_URL };
      server.set("getEventBundle", {
        ...BUNDLE,
        participants: BUNDLE.participants.map((p) => ({ ...p, participation_status: "queued" })),
        runs: [],
        splits: [],
      });
      server.set("getEventCardUrls", {
        "ep-alice": { front, back: null },
        "ep-bob": { front, back: null },
        "ep-carol": { front, back: null },
      });
    },
    ready: async (page) => {
      await expect(page.getByRole("button", { name: /start timer/i })).toBeVisible({ timeout: 40_000 }); // prettier-ignore
    },
  },
  {
    // The chip that plays the film again. It needs WebGL2 and motion, as the film does.
    name: "introduction-chip",
    motion: true,
    path: "/players/ep-alice",
    arrange: (server) =>
      server.set("getEventCardUrls", {
        "ep-alice": {
          front: { thumb: ART_URL, medium: ART_URL, large: ART_URL, intro: FILM_URL },
          back: null,
        },
      }),
    ready: async (page) => {
      await expect(page.getByRole("heading", { name: /alice/i }).first()).toBeVisible({ timeout: 40_000 }); // prettier-ignore
    },
  },
  // One secret at each level, held at the same lean. Only the foil may differ.
  ...["common", "rare", "epic", "legendary", "mythic"].map((tier): Scene => ({
    name: `secret-${tier}`,
    motion: true,
    arrange: (server) =>
      server.set("getMySecrets", {
        pulled: 1,
        cards: [
          {
            ...SECRET_CARD,
            foil: "aurora",
            borderFx: "steady",
            artUrl: DEEP_URL,
            layers: { maps: MAPS_URL, backdrop: BACKDROP_URL },
            tier,
            firstPulledOn: "2026-07-28",
            count: 1,
            ownerCount: 1,
          },
        ],
      }),
    act: async (page) => {
      await page
        .getByRole("button", { name: /^Gary The Grill/ })
        .first()
        .click();
      await expect(page.getByTestId("card-viewer").locator("img").first()).toBeVisible({ timeout: 40_000 }); // prettier-ignore
      await leanLayered(page);
    },
  })),
  // The four controls under a secret with an introduction, at their widest once the card
  // is over and "Flip" says "Front". The button needs WebGL2 and motion, as the film does.
  ...[false, true].map((flipped): Scene => ({
    name: flipped ? "secret-introduction-flipped" : "secret-introduction",
    motion: true,
    viewports: ["360"],
    arrange: (server) =>
      server.set("getMySecrets", {
        pulled: 1,
        cards: [
          {
            ...SECRET_CARD,
            tier: "epic",
            artUrl: ART_URL,
            intro: FILM_URL,
            firstPulledOn: "2026-07-28",
            count: 1,
            ownerCount: 1,
          },
        ],
      }),
    act: async (page) => {
      await page
        .getByRole("button", { name: /^Gary The Grill/ })
        .first()
        .click();
      const viewer = page.getByTestId("card-viewer");
      await expect(viewer.locator("img").first()).toBeVisible({ timeout: 40_000 });
      if (flipped) await viewer.getByRole("button", { name: "Flip", exact: true }).click();
    },
  })),
  {
    // The commissioner's box for depth files and introductions, with some of each in.
    name: "secret-files",
    admin: true,
    path: "/admin",
    arrange: (server) => {
      const row = (id: string, name: string, hasDepth: boolean, hasIntro: boolean) => ({ ...SECRET_CARD, id, name, active: true, weight: 1, hasArt: true, artUrl: ART_URL, hasDepth, hasIntro, ownerCount: 0 }); // prettier-ignore
      server.set("listSecretCards", {
        cards: [
          row("secret-gary", "Gary The Grill", true, true),
          row("secret-gazebo", "The Gazebo", true, false),
          row("secret-barks", "Sir Barks A Lot", false, false),
        ],
        claimedMembers: 0,
        exhausted: false,
      });
      // Every panel of the console is mounted and asks at once.
      server.set("listCardPromptTemplates", { templates: [] });
      server.set("listCardPromptRuns", { runs: [] });
      server.set("listMemberClaims", []);
      server.set("getAwardTally", { tally: {}, totalVotes: 0 });
      server.set("getOwnershipAudit", { players: [], stranded: [] });
    },
    ready: async (page) => {
      await openCards(page);
      // Not until the list is in: there is no art to download before that.
      await expect(page.getByRole("button", { name: "Download art" })).toBeEnabled({ timeout: 40_000 }); // prettier-ignore
    },
    act: async (page) => {
      const download = page.getByRole("button", { name: "Download art" });
      await download.evaluate((el) => el.scrollIntoView({ block: "center" }));
    },
  },
  {
    // The only toast with an Undo action on a richColors (success) surface; the
    // pin toast above is the plain one.
    name: "trade-declined-toast",
    path: "/players/trade",
    ready: async (page) => {
      await expect(page.getByRole("button", { name: "Decline" })).toBeVisible({ timeout: 40_000 });
    },
    arrange: (server) => {
      server.set("getMyTradeOffers", {
        inbox: [
          {
            id: "00000000-0000-4000-8000-000000000021",
            status: "pending",
            proposerId: PLAYERS[1].pid,
            recipientId: PLAYERS[0].pid,
            createdAt: "2026-08-17T10:00:00Z",
            resolvedAt: null,
            complete: true,
            proposerGives: [
              { kind: "roster", copyId: "00000000-0000-4000-8000-000000000052", eventParticipantId: PLAYERS[1].ep, edition: "gold" }, // prettier-ignore
            ],
            recipientGives: [
              { kind: "roster", copyId: "00000000-0000-4000-8000-000000000051", eventParticipantId: PLAYERS[0].ep, edition: "standard" }, // prettier-ignore
            ],
          },
        ],
        outbox: [],
        recent: [],
      });
      server.set("declineTradeOffer", { ok: true });
    },
    act: async (page) => {
      await page.getByRole("button", { name: "Decline" }).click();
      await expect(page.getByText("Declined", { exact: true })).toBeVisible();
    },
  },
  {
    name: "vault-rearranging",
    act: async (page) => {
      await openSortSheet(page);
      await page.getByRole("button", { name: "Rearrange shelves" }).click();
      // The sheet closes itself; wait for the rearrange arrows to appear.
      await page
        .getByRole("button", { name: /move .* down/i })
        .first()
        .waitFor();
    },
  },
  {
    name: "vault-secrets-error",
    arrange: (server) => server.fail("getMySecrets", "capture: simulated outage"),
    // The query retries (3 times, with backoff) before it reports an error, and the
    // panel only exists once it has. Wait for the fourth failed call rather than
    // for a time: photographing earlier captures a loading screen in both trees.
    act: async (page, server) => {
      await expect(page.getByRole("link", { name: /^Alice Ace/ })).toBeVisible({ timeout: 40_000 });
      await expect
        .poll(() => server.calls.filter((call) => call.includes("getMySecrets")).length, {
          timeout: 40_000,
        })
        .toBeGreaterThanOrEqual(4);
      await page.waitForTimeout(800); // let React render the settled error
    },
  },
  { ...PACK, name: "pack-sealed" },
  {
    ...PACK,
    name: "pack-sealed-guest",
    member: false,
    signedIn: true,
    // The gate renders above the pack, only for a signed-in non-member.
    ready: async (page) => {
      await packReady(page);
      await expect(
        page.getByRole("heading", { name: /pick a trading name|what should friends call you/i }),
      ).toBeVisible();
    },
  },
  {
    ...PACK,
    name: "pack-sealed-guest-open",
    member: false,
    signedIn: true,
    ready: async (page) => {
      await packReady(page);
      await expect(
        page.getByRole("heading", { name: /pick a trading name|what should friends call you/i }),
      ).toBeVisible();
    },
    // The before tree has no such button (its card is always open), so this is
    // tolerant: click it only where it exists, then wait for the name input.
    act: async (page) => {
      const add = page.getByRole("button", { name: "Add name" });
      if (await add.count()) await add.click();
      await expect(page.getByPlaceholder("Your name")).toBeVisible();
    },
  },
  {
    ...PACK,
    name: "pack-foil",
    motion: true,
    foil: true,
    arrange: (server: ServerFnMock) => {
      PACK.arrange(server);
      withBack(server);
    },
    act: halfTorn,
  },
  {
    // A mythic part of the way up its light, which is all there is to see of it yet.
    ...PACK,
    name: "pack-climb",
    motion: true,
    foil: true,
    arrange: (server: ServerFnMock) => {
      server.set(
        "openPack",
        packResponse([
          secretSlot({ card: { ...SECRET_CARD, tier: "mythic" } }),
          rosterSlot("ep-alice"),
          rosterSlot("ep-bob"),
        ]),
      );
      withBack(server);
    },
    act: async (page) => {
      await toStand(page);
      await turnCard(page);
      // On top of the settle every shot has, this lands inside both trees' holds.
      await page.waitForTimeout(400);
    },
  },
  {
    ...PACK,
    name: "pack-stand",
    // Turned, because the way on only offers itself once the card is face-up.
    act: async (page) => {
      await toStand(page);
      await turnCard(page);
      await expect(page.getByRole("button", { name: "Next card" })).toBeEnabled();
    },
  },
  { ...PACK, name: "pack-summary", act: (page) => toSummary(page) },
  // A special day: five cards, and words of its own.
  { ...SPECIAL_PACK, name: "special-pack-sealed" },
  {
    ...SPECIAL_PACK,
    name: "special-pack-foil",
    motion: true,
    foil: true,
    arrange: (server: ServerFnMock) => {
      SPECIAL_PACK.arrange(server);
      withBack(server);
    },
    act: async (page) => {
      await halfTorn(page);
      await page.mouse.up();
      await tearPack(page);
      // The cards leaving the foil, all five of them.
      await page.waitForTimeout(700);
    },
  },
  {
    ...SPECIAL_PACK,
    name: "special-pack-stand",
    act: async (page) => {
      await toStand(page, 5);
      await turnCard(page);
      await expect(page.getByRole("button", { name: "Next card" })).toBeEnabled();
    },
  },
  { ...SPECIAL_PACK, name: "special-pack-summary", act: (page) => toSummary(page, 5) },
  {
    ...SPECIAL_PACK,
    name: "special-pack-share",
    act: async (page) => {
      await toSummary(page, 5);
      await page
        .getByRole("button", { name: /^share/i })
        .first()
        .click();
      await expect(page.getByRole("dialog").locator("img").first()).toBeVisible();
    },
  },
  {
    // The minute between the day turning over and its cards coming out.
    ...SPECIAL_PACK,
    name: "special-pack-early",
    arrange: (server: ServerFnMock) =>
      server.set("getPackStatus", {
        ...SPECIAL_STATUS,
        dealable: false,
        // The next 12:01 AM in New York, in winter: one that has passed would not be waited for.
        opensAt: `${leagueDay(new Date(Date.now() + 86_400_000))}T05:01:00Z`,
      }),
    ready: async (page) => {
      await expect(page.getByRole("heading", { name: "Almost time" })).toBeVisible({ timeout: 40_000 }); // prettier-ignore
    },
  },
  {
    // Past its time, and still nobody has added a card of the set it promises one from.
    ...SPECIAL_PACK,
    name: "special-pack-held",
    arrange: (server: ServerFnMock) =>
      server.set("getPackStatus", { ...SPECIAL_STATUS, dealable: false, held: true }),
    ready: async (page) => {
      await expect(page.getByRole("heading", { name: /^(Today's pack is delayed|Almost time|Nothing to rip yet)$/ })).toBeVisible({ timeout: 40_000 }); // prettier-ignore
    },
  },
  {
    // The same phone, never touched: the pack is ready and has the new reverse on its cards.
    ...SPECIAL_PACK,
    name: "special-pack-by-itself",
    arrange: (server: ServerFnMock) => {
      SPECIAL_PACK.arrange(server);
      server.set("getPackStatus", { ...SPECIAL_STATUS, dealable: false, opensAt: new Date(Date.now() - 5_000).toISOString() }); // prettier-ignore
    },
    ready: async (page) => {
      await expect(page.getByRole("heading", { name: "Almost time" })).toBeVisible({ timeout: 40_000 }); // prettier-ignore
    },
    act: async (page, server) => {
      withBack(server);
      server.set("getPackStatus", SPECIAL_STATUS);
      await toStand(page, 5);
    },
  },
  {
    // The set it promises one from is empty, which shuts it for everybody.
    ...CARD_LAUNCH,
    name: "card-launch-empty",
    arrange: (server: ServerFnMock) => {
      CARD_LAUNCH.arrange(server);
      server.set("getCardLaunch", launchPlan({ promisedSet: "chairs", sets: ["chairs", "pets"], heldUntil: "infinity" })); // prettier-ignore
    },
  },
  CARD_LAUNCH,
  {
    ...PACK,
    name: "pack-retry",
    arrange: (server: ServerFnMock) => server.fail("openPack", "capture: simulated dead spot"),
    act: async (page) => {
      await tearPack(page);
      await expect(page.getByTestId("pack-retry")).toBeVisible({ timeout: 20_000 });
    },
  },
  {
    ...PACK,
    name: "pack-dealing-slow",
    arrange: (server: ServerFnMock) => {
      server.set("openPack", packResponse());
      // Lands after the 3s line shows and before the 8s timeout hands over to retry.
      server.delay("openPack", 7_000);
    },
    act: async (page) => {
      await tearPack(page);
      await expect(page.getByTestId("pack-dealing")).toBeVisible({ timeout: 20_000 });
      // An explicit exception to the no-fixed-waits rule: the "Slow signal" line
      // exists only in the after tree, so there is nothing common to wait on. 4s
      // lands the shot after the 3s mark and before the 8s timeout.
      await page.waitForTimeout(4_000);
    },
  },
  {
    ...PACK,
    name: "pack-summary-claiming",
    arrange: (server: ServerFnMock) => {
      server.set("openPack", packResponse());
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
        ],
      });
      server.set("claimStreakMilestone", { ok: false });
      server.delay("claimStreakMilestone", 20_000);
    },
    act: async (page) => {
      await toSummary(page);
      const claim = page.getByTestId("streak-claim");
      await claim.click();
      await expect(claim).toBeDisabled();
      await expect(claim).toHaveText("Opening…");
      await claim.scrollIntoViewIfNeeded();
    },
  },
];

test.describe("factory screenshots", () => {
  test.skip(
    !LABEL || !OUT,
    "set FACTORY_SHOTS and FACTORY_SHOT_DIR (see .claude/factory/shots.mjs)",
  );

  for (const scene of SCENES.filter((s) => !ONLY.length || ONLY.includes(s.name))) {
    for (const vp of [
      ...VIEWPORTS,
      ...EXTRA_VIEWPORTS.filter((v) => scene.viewports?.includes(v.name)),
    ].filter((v) => !ONLY_VIEWPORTS.length || ONLY_VIEWPORTS.includes(v.name))) {
      // prettier-ignore
      test(`${scene.name} @ ${vp.name}`, async ({ browser }) => {
        // A scene that cannot reach its state should fail fast.
        test.setTimeout(["community","wishlist","admin-home","admin-features"].includes(scene.name) ? 480_000 : 60_000);
        const reducedMotion = scene.motion ? "no-preference" : "reduce";
        const context = await browser.newContext(
          vp.phone
            ? { ...devices["iPhone 13"], viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 2, reducedMotion } // prettier-ignore
            : { viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, reducedMotion },
        );
        const page = await context.newPage();
        // The capture's backend is deliberately dead, so the realtime channel never
        // connects and "Live feed down" pops in at an arbitrary moment, shifting the
        // layout between two otherwise identical renders. It says nothing about the
        // change under review, so keep it out of both trees' frames (compare.md says so).
        await page.addInitScript(() => {
          const hide = () => {
            for (const el of document.querySelectorAll<HTMLElement>("div")) {
              const text = el.textContent ?? "";
              if (text.length < 80 && text.includes("Live feed down")) el.style.display = "none";
            }
          };
          new MutationObserver(hide).observe(document, { childList: true, subtree: true });
        });
        await page.route("https://card-art.test/**", (route) =>
          route.fulfill({
            contentType: "image/svg+xml",
            headers: { "access-control-allow-origin": "*" },
            body: PICTURES[route.request().url()] ?? "",
          }),
        );
        const server = await stubServerFns(page);
        if (scene.foil) await page.unroute(FOIL_MODULE);
        if (scene.member !== false) await asMember(page);
        if (scene.admin) {
          await page.addInitScript(
            (token) => localStorage.setItem("wwbh:admin-token", token),
            `${scene.signedIn ? "a.00000000-0000-4000-8000-0000000000aa." : ""}${EVENT_ID}.${Date.now() + 60 * 60_000}.signature`,
          );
          // The console's own reads, which no other scene makes.
          server.allowUnmatched();
        }
        if (scene.signedIn) {
          await asSignedInGuest(page);
          // A signed-in session fires syncAccountSession, which has no stub; left
          // unmatched, the fixture's teardown aborts the run.
          server.allowUnmatched();
        }
        server.set("getMyCardStats", OWNS);
        scene.arrange?.(server);
        await page.goto(scene.path ?? "/players");
        if (scene.ready) await scene.ready(page);
        else {
          await expect(page.getByRole("heading", { name: "Roster" })).toBeVisible();
          // The heading is server-rendered, so it proves nothing about data. Photographing
          // on it alone caught a skeleton in one tree and a loaded page in the other.
          await expect(page.getByRole("link", { name: /^Alice Ace/ })).toBeVisible({ timeout: 40_000 });
        }
        // Shorter than the test timeout, so a failing step throws while the page is
        // still alive and the catch below can photograph it.
        page.setDefaultTimeout(10_000);
        try {
          await scene.act?.(page, server);
        } catch (error) {
          // Playwright only screenshots its own default page on failure, which here
          // is blank. Keep the frame from the context that actually failed.
          fs.mkdirSync(path.join(OUT, LABEL), { recursive: true });
          await page.screenshot({ path: path.join(OUT, LABEL, `FAILED-${scene.name}-${vp.name}.png`) }); // prettier-ignore
          throw error;
        }
        // Let entrance animations and image decodes settle; a half-faded frame
        // would read as a layout difference between before and after.
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(600);

        // Whether the real display face rendered. A fallback face is narrower, so
        // every width in the capture would be a little wrong — say so in the data.
        const fontOk = await page.evaluate(() => document.fonts.check('700 16px "Barlow Condensed"'));

        const dir = path.join(OUT, LABEL);
        fs.mkdirSync(dir, { recursive: true });
        // Frozen motion, so two renders of an unchanged screen match pixel for pixel and
        // a byte comparison between before and after means something.
        await page.screenshot({ path: path.join(dir, `${scene.name}-${vp.name}.png`), animations: "disabled" });
        // Last in this context — see the header.
        await page.screenshot({
          path: path.join(dir, `${scene.name}-${vp.name}-full.png`),
          fullPage: true,
          animations: "disabled",
        });
        const metaPath = path.join(dir, "meta.json");
        const meta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, "utf8")) : {};
        meta[`${scene.name}-${vp.name}`] = { fontOk };
        fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
        await context.close();
      });
    }
  }
});
