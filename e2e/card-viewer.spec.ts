// The full-screen card viewer (§6, §9).
//
// The component test drives the gestures against a fake DOM; what only a real
// browser proves is the two things the audit actually asked for — that a tap on a
// tile puts the CARD on screen at the size of the phone rather than at the top of
// a stats page, and that getting out of it is one press of whatever a person
// reaches for first: Escape, the way back, or the phone's own back gesture.
import { expect, test } from "./fixtures";
import { SECRET_CARD } from "./fixtures";
import type { Locator, Page } from "@playwright/test";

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

/** Alice packed, in gold. Everyone else is still face-down. */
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

const COPY_A = "00000000-0000-4000-8000-0000000000a1";
const COPY_B = "00000000-0000-4000-8000-0000000000a2";

/** A drawn card, not a photograph: nobody's face belongs in this repository. */
const ART_URL = "https://card-art.test/alice.svg";
const ART_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1120" viewBox="0 0 800 1120">
  <defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#12345c"/><stop offset="1" stop-color="#b0413e"/></linearGradient></defs>
  <rect width="800" height="1120" fill="url(#g)"/>
  <circle cx="400" cy="400" r="210" fill="#e8c9a0"/><path d="M120 860 400 560l280 300z" fill="#1d7a6b"/>
  <rect y="860" width="800" height="260" fill="#0b0d12"/>
  <text x="400" y="1010" font-family="sans-serif" font-size="110" font-weight="900" text-anchor="middle" fill="#fff">ALICE ACE</text>
</svg>`;

const viewer = (page: Page) => page.getByTestId("card-viewer");

/** Where something ended up, once it has stopped moving. */
async function box(el: Locator) {
  await expect(el).toBeVisible();
  let at = await el.boundingBox();
  await expect
    .poll(async () => {
      const before = at;
      at = await el.boundingBox();
      return at !== null && before !== null && Math.abs(at.y - before.y) < 0.5;
    })
    .toBe(true);
  return at!;
}

// The tile by its link, not by its text: one tile carries the name three times
// over, and a text match resolves to all three.
const aliceTile = (page: Page) => page.getByRole("link", { name: /^Alice Ace/ }).first();

test.describe("the full-screen card viewer", () => {
  test("a tap on a roster tile shows the card, big, on an address Back can close", async ({
    page,
    server,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "mobile",
      "The size floor is a phone rule; the desktop project has a cap instead of a squeeze.",
    );
    await asMember(page);
    server.set("getMyCardStats", OWNS_ALICE);
    await page.goto("/players");

    await aliceTile(page).click();
    await expect(viewer(page)).toBeVisible();
    // The URL is the whole reason a roster card goes through the router: it is
    // what makes the phone's back gesture close the viewer.
    await expect(page).toHaveURL(/\/players\/ep-alice\?view=1$/);

    // §6's actual ask, measured: "as big as the phone allows". Both heights are
    // worth pinning, because a different constraint binds at each. Playwright's
    // iPhone 13 preset is 390x664 — the viewport left under the browser's own
    // chrome, and what `100svh` actually resolves to on the phone — where the
    // height clamp decides. The audit's "390x844" is the whole device, where the
    // column's width decides instead.
    const short = await page.getByTestId("card-viewer-card").boundingBox();
    expect(short, "the viewer rendered no card at all").not.toBeNull();
    expect(short!.width, "the svh clamp has taken more than its share").toBeGreaterThanOrEqual(280);

    await page.setViewportSize({ width: 390, height: 844 });
    const tall = await page.getByTestId("card-viewer-card").boundingBox();
    expect(tall!.width, "the audit's floor at its own viewport").toBeGreaterThanOrEqual(300);

    await page.goBack();
    await expect(viewer(page)).toBeHidden();
    await expect(page).toHaveURL(/\/players\/?$/);
  });

  test("Escape and the way back both close it", async ({ page, server }) => {
    await asMember(page);
    server.set("getMyCardStats", OWNS_ALICE);
    await page.goto("/players/ep-alice?view=1");
    await expect(viewer(page)).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(viewer(page)).toBeHidden();

    // Nothing behind a deep link to go back to, so closing lands in the vault.
    await expect(page).toHaveURL(/\/players\/?$/);

    await page.goto("/players/ep-alice?view=1");
    await viewer(page).getByRole("button", { name: "Vault" }).click();
    await expect(viewer(page)).toBeHidden();
  });

  test("Details drops to the stats page, and the page can go back up", async ({ page, server }) => {
    await asMember(page);
    server.set("getMyCardStats", OWNS_ALICE);
    await page.goto("/players/ep-alice?view=1");

    await page.getByRole("button", { name: /player details/i }).click();
    await expect(viewer(page)).toBeHidden();
    await expect(page).toHaveURL(/\/players\/ep-alice$/);
    // The details page's own controls, which is what the second step is for.
    // (Not a stat tile: the card's BACK carries the same words in a panel that is
    // in the DOM and turned away from the camera.)
    await expect(page.getByRole("button", { name: /view full screen/i })).toBeVisible();
    await expect(page.getByPlaceholder(/talk your talk/i)).toBeVisible();

    await page.getByRole("button", { name: /view full screen/i }).click();
    await expect(viewer(page)).toBeVisible();
  });

  test("a card nobody has packed opens face-down, with the way to unlock it", async ({
    page,
    server,
  }) => {
    await asMember(page);
    server.set("getMyCardStats", OWNS_ALICE);
    await page.goto("/players/ep-bob?view=1");

    await expect(viewer(page)).toBeVisible();
    // A pack, and not this card out of it: the deal is random.
    await expect(viewer(page).getByRole("link", { name: "Open today's pack" })).toBeVisible();
    await expect(viewer(page).getByText(/to see this card/i)).toHaveCount(0);
    // The tier of a card you have not packed is the one thing the face-down slot
    // exists to withhold — the same rule the vault's rarity sort goes to lengths
    // to keep.
    await expect(viewer(page).getByRole("button", { name: "Flip" })).toBeDisabled();
  });

  test('"Trade" arrives at the Trading Post with the card in mind', async ({ page, server }) => {
    await asMember(page);
    // Two copies, so there is a spare to offer — the button exists only then.
    server.set("getMyCardStats", {
      ...OWNS_ALICE,
      cards: [{ ...OWNS_ALICE.cards[0], pullCount: 2 }],
    });
    server.set("getClaimRoster", [
      {
        id: "p-alice",
        name: "Alice Ace",
        nickname: null,
        hasCode: true,
        claimed: true,
        reachable: true,
      },
      {
        id: "p-bob",
        name: "Bob Blitz",
        nickname: null,
        hasCode: true,
        claimed: true,
        reachable: true,
      },
    ]);
    // One stub answers for both sides; the handler is the same one either way.
    server.set("getTradeSpares", {
      participantId: "p-alice",
      ownedRoster: [],
      blocked: [],
      secrets: [],
      roster: [
        { copyId: COPY_A, eventParticipantId: "ep-alice", edition: "gold", viewerOwns: true },
        { copyId: COPY_B, eventParticipantId: "ep-alice", edition: "standard", viewerOwns: true },
      ],
    });
    server.set("createTradeOffer", { ok: true, offerId: "00000000-0000-4000-8000-000000000021" });

    await page.goto("/players/ep-alice?view=1");
    await viewer(page).getByRole("button", { name: "Trade a spare Alice Ace" }).click();

    // An intent opens the builder on arrival — otherwise it lands on an Offers
    // tab with the card it was carrying nowhere in sight.
    await expect(page).toHaveURL(/\/players\/trade\?make=1$/);
    // The intent, said out loud — somebody arrives here mid-thought.
    await expect(page.getByText(/Offering your spare Standard Alice Ace/i)).toBeVisible();

    // And staged the moment there is somebody to send it to. The PLAINEST spare:
    // you offered the card, not your gold copy of it.
    await page.getByRole("button", { name: /Bob Blitz/ }).click();
    await page.getByRole("button", { name: "Next" }).click();
    const giveTray = page.getByRole("region", { name: "You give" });
    await expect(giveTray).toContainText("1 / 4");
    // A standard copy prints no finish at all (editionLabel is null for 70% of
    // them), so "no gold tile is in the tray" is what says which copy went in.
    await expect(giveTray.getByText("Gold")).toHaveCount(0);

    // And the intent is SPENT once the builder has it. It used to be held for
    // the life of the route, which re-fired the effect that opens the builder
    // every time the builder closed: sending the offer below navigated the
    // `make` param away and the flow reopened on the spot with the same card
    // staged, and Cancel could not close it either.
    const getTray = page.getByRole("region", { name: "You get" });
    await getTray.getByRole("button", { name: /ask for/i }).click();
    // By its title, not `.last()`: the builder is itself a dialog, and it holds
    // buttons named after the same cards the picker does.
    const picker = page.getByRole("dialog", { name: /Bob Blitz's cards/i });
    await picker
      .getByRole("button", { name: /alice ace/i })
      .first()
      .click();
    await picker.getByRole("button", { name: /^done$/i }).click();

    await page.getByRole("button", { name: "Review" }).click();
    await page.getByRole("button", { name: /send offer/i }).click();

    await expect(page.getByText(/offer sent to Bob Blitz/i)).toBeVisible();
    await expect(page).toHaveURL(/\/players\/trade$/);
    await expect(page.getByRole("dialog", { name: /make an offer/i })).toBeHidden();
  });

  test("a secret opens the same viewer and never touches the URL", async ({ page, server }) => {
    await asMember(page);
    server.set("getMySecrets", {
      pulled: 2,
      cards: [
        {
          ...SECRET_CARD,
          borderFx: "none",
          collection: null,
          tier: "mythic",
          firstPulledOn: "2026-07-28",
          count: 2,
          ownerCount: 3,
        },
      ],
    });
    await page.goto("/players");

    await page
      .getByRole("button", { name: /^Gary The Grill/ })
      .first()
      .click();
    await expect(viewer(page)).toBeVisible();
    // The load-bearing assertion of this whole file: a secret card has no
    // address, because an address is shareable.
    await expect(page).toHaveURL(/\/players\/?$/);
    await viewer(page).getByText("Print details").click();
    await expect(viewer(page).getByText("2 copies")).toBeVisible();
    await expect(viewer(page).getByText("Held by 3 collectors")).toBeVisible();

    // And still no denominator anywhere, viewer included.
    await expect(page.locator("body")).not.toContainText(/of \d+ secrets/i);
    await expect(page.locator("body")).not.toContainText(/\d+ \/ \d+ secrets/i);

    await page.keyboard.press("Escape");
    await expect(viewer(page)).toBeHidden();
    await expect(page).toHaveURL(/\/players\/?$/);

    // The phone's own Back puts the card away as well, and not the vault with it.
    const tile = page.getByRole("button", { name: /^Gary The Grill/ }).first();
    await expect(tile).toBeFocused();
    await tile.click();
    await expect(viewer(page)).toBeVisible();
    await page.goBack();
    await expect(viewer(page)).toBeHidden();
    await expect(tile).toBeVisible();
    await expect(page).toHaveURL(/\/players\/?$/);
  });

  test("a player's card in two finishes shows both, over the card and over its page", async ({
    page,
    server,
  }) => {
    await asMember(page);
    const [mine] = OWNS_ALICE.cards;
    server.set("getMyCardStats", { ...OWNS_ALICE, cards: [{ ...mine, pullCount: 2 }] });
    const copy = { eventParticipantId: "ep-alice", assertedBy: "server", viewerOwns: true };
    const both = [
      { ...copy, copyId: COPY_A, edition: "gold" },
      { ...copy, copyId: COPY_B, edition: "standard" },
    ];
    server.set("getTradeSpares", {
      participantId: "p-alice",
      ownedRoster: both,
      roster: both,
      secrets: [],
      blocked: [],
    });
    await page.goto("/players/ep-alice?view=1");
    const card = page.getByRole("dialog", { name: "Alice Ace", exact: true });
    const line = page.getByRole("button", { name: /View both · Standard and Gold/ });
    await line.click();
    await page
      .getByRole("dialog", { name: "Alice Ace, Gold" })
      .getByRole("button", { name: "Next: Alice Ace, Standard" })
      .click();
    await expect(page.getByRole("dialog", { name: "Alice Ace, Standard" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(line).toBeFocused();
    await expect(page).toHaveURL(/view=1/);

    // And from the page under it, which is as still behind them as behind the viewer.
    await card.getByRole("button", { name: /Player details/ }).click();
    await expect(card).toBeHidden();
    await line.click();
    const looks = page.getByRole("dialog", { name: "Alice Ace, Gold" });
    await expect(looks).toBeVisible();
    await page.goBack();
    await expect(looks).toBeHidden();
    await expect(line).toBeFocused();
    await expect(page).toHaveURL(/\/players\/ep-alice$/);
  });

  // An installed app on a phone this tall has the widest card there is room for, and the arrows
  // stood on it. Under the card they share the row with the tools, and neither covers the other.
  for (const [width, height] of [
    [360, 780],
    [393, 852],
    [430, 932],
  ] as const) {
    test(`keeps the ways to the next card off the print at ${width}px`, async ({
      page,
      server,
    }) => {
      await page.setViewportSize({ width, height });
      await asMember(page);
      server.set("getSecretCollections", {
        collections: [{ id: "founders", slug: "founders", label: "Founders Cookout Commemorative Collection", size: null, accent: null }], // prettier-ignore
      });
      const card = { ...SECRET_CARD, collection: "founders", firstPulledOn: "2026-07-28", count: 2, ownerCount: 3 }; // prettier-ignore
      server.set("getMySecrets", {
        pulled: 2,
        cards: [card, { ...card, id: "s-2", name: "Lady Ladle" }],
      });
      await page.goto("/players");
      await page
        .getByRole("button", { name: /^Gary The Grill/ })
        .first()
        .click();
      const flip = await box(viewer(page).getByRole("button", { name: "Flip", exact: true }));
      const print = await box(viewer(page).locator(".holo-face").first());
      const arrows = viewer(page).locator(".nf-studio-prev, .nf-studio-next");
      await expect(arrows).not.toHaveCount(0);
      for (const arrow of await arrows.all()) {
        const at = await box(arrow);
        expect(Math.min(at.width, at.height)).toBeGreaterThanOrEqual(44);
        expect(at.y).toBeGreaterThanOrEqual(print.y + print.height);
        expect(Math.abs(at.y - flip.y)).toBeLessThan(2);
        expect(at.x + at.width <= flip.x || at.x >= flip.x + flip.width).toBe(true);
      }
    });
  }

  test("lights the card with WebGL once its art can be read", async ({ page, server }) => {
    // The one test with a real GPU context behind the light, or a software one:
    // everything about when it falls back is pinned in card-light.test.tsx.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.route(ART_URL, (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        headers: { "access-control-allow-origin": "*" },
        body: ART_SVG,
      }),
    );
    await asMember(page);
    server.set("getMyCardStats", OWNS_ALICE);
    server.set("getEventCardUrls", {
      "ep-alice": { front: { thumb: ART_URL, medium: ART_URL, large: ART_URL }, back: null },
    });
    await page.goto("/players/ep-alice?view=1");
    await expect(viewer(page)).toBeVisible();

    // Not every CI Chromium has one, and a card with no WebGL2 is meant to look
    // exactly as it did before the light existed.
    const webgl2 = await page.evaluate(
      () => document.createElement("canvas").getContext("webgl2") !== null,
    );
    test.skip(!webgl2, "This browser has no WebGL2.");

    const front = viewer(page).locator(".holo-face").first();
    await expect(front.locator("[data-live] canvas")).toBeVisible();
    await expect(front.locator(".holo-foil")).toHaveCount(0);
    await expect(front.locator(".card-edition")).toHaveCount(1);
  });

  // Twice, because it is drawn twice: by the page, and by the light, which draws a print with depth
  // over that one and has to put it in the same place.
  for (const lit of [false, true]) {
    test(`holds a print of another shape up whole, ${lit ? "in the light" : "to the last mark at its edge"}`, async ({
      page,
      server,
    }) => {
      // The light without a graphics card, on a phone's fine screen.
      if (lit) test.slow();
      // Two by three, with something right along the top and the bottom: trimmed to the card, a
      // thirtieth of it goes at either end, and all four of these with it.
      const marks = ["#f00", "#0f0", "#00f", "#ff0"];
      const art = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="800" height="1200" fill="#444"/>${marks
        .map(
          (fill, i) =>
            `<rect x="${i % 2 ? 620 : 80}" y="${i < 2 ? 0 : 1164}" width="100" height="36" fill="${fill}"/>`,
        )
        .join("")}</svg>`;
      await page.route(ART_URL, (route) =>
        route.fulfill({
          contentType: "image/svg+xml",
          headers: { "access-control-allow-origin": "*" },
          body: art,
        }),
      );
      // Depth that is flat, with the picture behind the card's surface all over: the light draws all of
      // it, and where it is on the print.
      await page.route("https://card-art.test/flat.svg", (route) =>
        route.fulfill({
          contentType: "image/svg+xml",
          headers: { "access-control-allow-origin": "*" },
          body: `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="800" height="1200" fill="#808000"/></svg>`,
        }),
      );
      await page.emulateMedia({ reducedMotion: lit ? "no-preference" : "reduce" });
      await asMember(page);
      server.set("getMySecrets", {
        pulled: 1,
        cards: [
          {
            ...SECRET_CARD,
            artUrl: ART_URL,
            ...(lit && {
              layers: {
                maps: "https://card-art.test/flat.svg",
                backdrop: "https://card-art.test/flat.svg",
              },
            }),
            borderFx: "none",
            collection: null,
            firstPulledOn: "2026-07-28",
            count: 1,
            ownerCount: 1,
          },
        ],
      });
      await page.goto("/players");
      await page
        .getByRole("button", { name: /^Gary The Grill/ })
        .first()
        .click();
      const face = viewer(page).locator(".holo-face").first();
      const at = await box(face);
      // The card has not changed its shape for it.
      expect(at.width / at.height).toBeCloseTo(5 / 7, 1);
      await expect(face.getByTestId("card-surround")).toHaveCount(2);

      if (lit) {
        const webgl2 = await page.evaluate(
          () => document.createElement("canvas").getContext("webgl2") !== null,
        );
        test.skip(!webgl2, "This browser has no WebGL2.");
        await expect(face.locator("[data-layered] canvas")).toBeVisible({ timeout: 20_000 });
        // The page's own print away, so what is there is the light's.
        await page.addStyleTag({ content: ".holo-face img { visibility: hidden }" });
      }

      const seen = async () => {
        const shot = (await page.screenshot({ clip: at, scale: "css" })).toString("base64");
        return page.evaluate(async (png) => {
          const blob = await (await fetch(`data:image/png;base64,${png}`)).blob();
          const bitmap = await createImageBitmap(blob);
          const { width: w, height: h } = bitmap;
          const on = new OffscreenCanvas(w, h).getContext("2d")!;
          on.drawImage(bitmap, 0, 0);
          // The print is 14/15 of the card's width; its marks are an eighth in from either side.
          const x = (part: number) => Math.round(w * (1 / 30 + (part * 14) / 15));
          return [0.1625, 0.8375].flatMap((across) =>
            [0.018, 0.982].map((down) => [
              ...on.getImageData(x(across), Math.round(h * down), 1, 1).data.slice(0, 3),
            ]),
          );
        }, shot);
      };
      await expect(async () => {
        const [red, blue, green, yellow] = await seen();
        expect(red![0]! - Math.max(red![1]!, red![2]!)).toBeGreaterThan(40);
        expect(blue![2]! - Math.max(blue![0]!, blue![1]!)).toBeGreaterThan(40);
        expect(green![1]! - Math.max(green![0]!, green![2]!)).toBeGreaterThan(40);
        expect(Math.min(yellow![0]!, yellow![1]!) - yellow![2]!).toBeGreaterThan(40);
      }).toPass({ timeout: 20_000 });
    });
  }
});
