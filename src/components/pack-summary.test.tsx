// The pack's curtain call, the one screen showing all three cards. Pinned: each card's sentence
// (new, better, another, a spare's worth), secrets in their dealt slot, and both exits.
import { createElement, type ReactNode } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PackSummary } from "./pack-summary";
import type { StandSlot } from "@/lib/stand-view";
import { rarityStyle } from "@/lib/card-rarity";
import type { PackRosterSlot, PackSecretSlot } from "@/lib/pack";

// PackSummary renders two <Link>s and there is no router under a unit test.
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, ...rest }: { children: React.ReactNode; to: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

// Motion does not tick in jsdom and nothing here is about arrival, so plain tags.
vi.mock("motion/react", () => ({
  motion: new Proxy(
    {},
    {
      get:
        (_, tag: string) =>
        ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) =>
          createElement(tag, props, children),
    },
  ),
  AnimatePresence: ({ children }: { children?: ReactNode }) => children,
}));

// Held open per test so the Share button can be observed mid-render.
const shareMocks = vi.hoisted(() => ({
  exportCardPng: vi.fn<(node: unknown, name: string) => Promise<void>>(),
  waitForPaint: vi.fn<(node: unknown) => Promise<void>>(),
}));
vi.mock("@/lib/share-card", () => shareMocks);

const PACK = [
  { id: "ep-1", participant_id: "p-1", running_order: 1, bib_number: 1, selected_draft_position: null, participant: { name: "Alice Ace" } }, // prettier-ignore
  { id: "ep-2", participant_id: "p-2", running_order: 2, bib_number: 2, selected_draft_position: null, participant: { name: "Bob Blitz" } }, // prettier-ignore
  { id: "ep-3", participant_id: "p-3", running_order: 3, bib_number: 3, selected_draft_position: null, participant: { name: "Carol Crush" } }, // prettier-ignore
];

/** A roster slot, resolved the way the route resolves one. */
function roster(
  i: number,
  over: Omit<Partial<StandSlot>, "slot"> & { slot?: Partial<PackRosterSlot> } = {},
): StandSlot {
  const ep = PACK[i];
  const { slot, ...rest } = over;
  return {
    slot: {
      kind: "roster",
      id: ep.id,
      edition: "standard",
      heldBefore: 0,
      editionBefore: null,
      ...slot,
    },
    rarity: rarityStyle("base"),
    edition: slot?.edition === undefined ? "standard" : slot.edition,
    outcome: "new",
    copies: 1,
    sellValue: null,
    ep,
    ...rest,
  };
}

/** A secret slot, once the pack has been dealt. */
function secret(
  over: Omit<Partial<StandSlot>, "slot"> & { slot?: Partial<PackSecretSlot> } = {},
): StandSlot {
  const { slot, ...rest } = over;
  return {
    slot: {
      kind: "secret",
      id: "sec-1",
      card: { id: "sec-1", name: "Pickles", flavour: null, foil: "rosette", borderFx: "spin", collection: null, artUrl: null, backUrl: null, tier: "rare" }, // prettier-ignore
      duplicate: false,
      tierBefore: null,
      completedCollection: null,
      ...slot,
    },
    rarity: rarityStyle("base"),
    edition: null,
    outcome: "new",
    copies: 1,
    sellValue: null,
    ep: null,
    ...rest,
  };
}

const THREE = [roster(0), roster(1), roster(2)];

/** The pack with `first` dealt in the first slot and plain new cards after it. */
const leading = (first: StandSlot) => [first, roster(1), roster(2)];

function renderSummary(over: Partial<React.ComponentProps<typeof PackSummary>> = {}) {
  return render(
    <PackSummary
      slots={THREE}
      bundle={null}
      cards={undefined}
      revealed={[0, 1, 2]}
      pullCounts={undefined}
      universalBack={null}
      collected={3}
      total={13}
      eventYear={2026}
      streak={null}
      claimable={null}
      canClaim={false}
      claiming={false}
      claimError={null}
      onClaim={() => {}}
      {...over}
    />,
  );
}

/** One card's line on the receipt. */
const line = (i: number) =>
  within(screen.getByLabelText("Pack record")).getAllByRole("listitem")[i];
const stamps = () =>
  [...document.querySelectorAll(".nf-receipt-stamp")].map((stamp) => stamp.textContent);
const tallied = () => screen.getByTestId("pack-tally").textContent;

describe("what each card was, on the receipt", () => {
  it("calls a roster card held zero times new", () => {
    renderSummary();
    expect(stamps()).toEqual(["New", "New", "New"]);
    expect(tallied()).toBe("3 new");
  });

  it("calls a card already held a spare, and keeps how many there are", () => {
    // held === 2 at deal time, so the copy on this screen is the third.
    renderSummary({ slots: leading(roster(0, { outcome: "duplicate", copies: 3 })) });
    expect(stamps()).toEqual(["Spare", "New", "New"]);
    expect(within(line(0)).getByText("Spare")).toHaveAttribute("title", "Spare · 3 held");
    expect(tallied()).toBe("2 new · 1 spare");
  });

  it("names the rung a better copy climbed to", () => {
    renderSummary({
      slots: leading(roster(0, { outcome: "upgrade", copies: 2, edition: "gold", slot: { edition: "gold" } })), // prettier-ignore
    });
    expect(within(line(0)).getByText("Upgrade")).toHaveAttribute("title", "Upgrade to Gold");
    expect(tallied()).toBe("2 new · 1 upgrade");
  });

  // A receipt says what happened, and a sale afterwards is one more line on it. Nothing it
  // said before turns into something else: least of all a sold spare into a first pull.
  it.each([
    ["a sold spare a spare", roster(0, { outcome: "duplicate", copies: 1 }), "Spare"],
    ["a sold upgrade the upgrade it was", roster(0, { outcome: "upgrade", copies: 2, slot: { edition: "gold" } }), "Upgrade"], // prettier-ignore
  ])("still calls %s", (_, slot, stamp) => {
    renderSummary({ slots: leading(slot), onSell: vi.fn(), sold: { 0: 40 } });
    expect(stamps()).toEqual([stamp, "New", "New"]);
    expect(within(line(0)).getByText("Sold · +40")).toBeInTheDocument();
  });

  it("gives nothing away about a card that is still face down", () => {
    renderSummary({ slots: [secret(), roster(1), roster(2)], revealed: [1] });
    expect(stamps()).toEqual(["New"]);
    expect(tallied()).toBe("1 new");
    expect(line(0)).toHaveTextContent(/^Still face down$/);
    expect(line(2)).toHaveTextContent(/^Still face down$/);
    const down = screen.getAllByRole("button", { name: "A card still face down" });
    expect(down).toHaveLength(2);
    for (const card of down) expect(card).toBeDisabled();
    expect(screen.queryByText("Pickles")).toBeNull();
  });

  it("says nothing for a card the route could not count", () => {
    // Silence beats a guess: assuming 1 would stamp New on a card this component
    // knows nothing about.
    renderSummary({ slots: THREE.map((s) => ({ ...s, copies: null })) });
    expect(stamps()).toEqual([]);
    expect(tallied()).toBe("");
  });

  it("names a secret's level, and counts it like any other card", () => {
    renderSummary({
      slots: [secret({ outcome: "duplicate", copies: 2, slot: { duplicate: true } }), roster(1), roster(2)], // prettier-ignore
    });
    expect(line(0)).toHaveTextContent(/Pickles.*Rare.*Spare/);
    expect(tallied()).toBe("2 new · 1 spare");
  });

  it("names the level an upgraded secret climbed to", () => {
    renderSummary({
      slots: [secret({ outcome: "upgrade", copies: 2, slot: { duplicate: true, tierBefore: "common" } })], // prettier-ignore
    });
    expect(within(line(0)).getByText("Upgrade")).toHaveAttribute("title", "Upgrade to Rare");
  });

  it("says which set a secret finished", () => {
    renderSummary({
      slots: [secret({ slot: { completedCollection: { slug: "pets", label: "Pets" } as never } })],
    });
    expect(line(0)).toHaveTextContent("Finished Pets");
  });
});

describe("a secret in its slot", () => {
  it("sits where it was dealt, not first, in the fan and on the receipt", () => {
    renderSummary({ slots: [roster(0), roster(1), secret()] });
    const names = screen.getAllByTestId("summary-card").map((c) => c.getAttribute("aria-label"));
    expect(names).toEqual(["Look at Alice Ace", "Look at Bob Blitz", "Look at Pickles"]);
    expect(line(0)).toHaveTextContent("Alice Ace");
    expect(line(2)).toHaveTextContent("Pickles");
  });
});

describe("a card held up", () => {
  it("is the one that was tapped, and goes back down", async () => {
    renderSummary({ slots: [roster(0), secret(), roster(2)] });
    await userEvent.click(screen.getByRole("button", { name: "Look at Pickles" }));
    const dialog = await screen.findByRole("dialog", { name: "Pickles" });
    expect(dialog).toHaveAccessibleDescription("Rare");
    await userEvent.keyboard("{Escape}");
    // On its way, with the card still in it. The animation it leaves by never ends in jsdom.
    expect(dialog).toHaveAttribute("data-state", "closed");
  });
});

describe("when the next pack comes", () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    [
      "says when the next pack lands, from resetsAt, and drops 'come back tomorrow'",
      Date.parse("2026-09-04T18:00:00Z"),
      "2026-09-04T23:50:00Z",
      "6h",
    ],
    ["counts in minutes inside the hour", Date.parse("2026-09-04T18:00:00Z"), "2026-09-04T18:12:00Z", "12m"], // prettier-ignore
    // Local time: the fallback is the phone's midnight. 20:15 to 00:00 is 3h45m, rounded up.
    [
      "falls back to this device's next local midnight when the server has said nothing",
      new Date(2026, 8, 4, 20, 15, 0).getTime(),
      undefined,
      "4h",
    ],
  ])("%s", (_, now, resetsAt, wait) => {
    vi.useFakeTimers({ now });
    renderSummary({ resetsAt });
    expect(screen.getByText(`That's today's pack. Next pack in ${wait}`)).toBeInTheDocument();
    expect(screen.queryByText(/come back tomorrow/i)).toBeNull();
  });
});

describe("the busy labels", () => {
  // One 0.55 step, as 'Reveal all': under it the label is 'nothing at all in a garden'.
  it("dims 'Opening…' and 'Rendering…' at 0.55, not 0.4", async () => {
    const claimable = { days: 3, label: "Day 3", blurb: "", tierFloor: null, earned: true, claimed: false }; // prettier-ignore
    const streak = { current: 3, startedOn: "2026-09-02", lastOpenedOn: "2026-09-04", openedToday: true }; // prettier-ignore
    renderSummary({ streak, claimable, canClaim: true, claiming: true });
    const claim = screen.getByTestId("streak-claim");
    expect(claim).toHaveTextContent("Opening…");
    expect(claim).toBeDisabled();
    expect(claim.className).toContain("disabled:opacity-55");
    expect(claim.className).not.toContain("opacity-40");
  });

  it("shows 'Rendering…' on Share while the export is pending, disabled and dimmed at 0.55", async () => {
    let finish!: () => void;
    shareMocks.waitForPaint.mockResolvedValue(undefined);
    shareMocks.exportCardPng.mockReturnValue(new Promise<void>((r) => (finish = r)));
    renderSummary();
    const share = screen.getByRole("button", { name: /share pack/i });
    expect(share).toBeEnabled();
    await userEvent.click(share);
    const busy = await screen.findByRole("button", { name: /rendering/i });
    expect(busy).toBeDisabled();
    expect(busy.className).toContain("disabled:opacity-55");
    expect(busy.className).not.toContain("opacity-40");
    finish();
    await waitFor(() => expect(screen.getByRole("button", { name: /shared/i })).toBeEnabled());
  });
});

describe("the name under a card", () => {
  // §23 F6: the link measured 140x18, a third of the touch floor; the card is a flip button, so the
  // floor goes on the link.
  const FLOOR = "min-h-11";

  it("gives a roster name the touch floor on its link, and a secret's name no link at all", () => {
    renderSummary({ slots: [roster(0), roster(1), secret()] });
    const link = screen.getByRole("link", { name: /^Alice Ace/ });
    expect(link).toHaveAttribute("href", "/players/$id");
    expect(link.className).toContain(FLOOR);
    // There is no address for a secret, and one would name what somebody has pulled.
    expect(screen.queryByRole("link", { name: /Pickles/ })).toBeNull();
  });
});

describe("what a spare is worth", () => {
  const worth = () =>
    screen.queryAllByText(/^Sell for \d+$/).filter((el) => !el.closest(".sr-only"));

  it("prices a spare roster copy", () => {
    renderSummary({ slots: leading(roster(0, { outcome: "duplicate", copies: 2, sellValue: 40 })), onSell: vi.fn() }); // prettier-ignore
    expect(worth()).toHaveLength(1);
    expect(worth()[0]).toHaveTextContent("Sell for 40");
  });

  it("prices a duplicate secret", () => {
    renderSummary({
      slots: [secret({ outcome: "duplicate", copies: 2, sellValue: 30, slot: { duplicate: true, pullId: "pull-1" } })], // prettier-ignore
      onSell: vi.fn(),
    });
    expect(worth()[0]).toHaveTextContent("Sell for 30");
  });

  it("stays quiet when the route offers no price", () => {
    // Covers all three of the route's gates at once — a first copy, a guest, and
    // dust switched off all reach this component as nothing at all.
    renderSummary({ slots: [roster(0), secret({ outcome: "duplicate", copies: 2, slot: { duplicate: true } })] }); // prettier-ignore
    expect(worth()).toHaveLength(0);
  });
});

describe("selling from the summary", () => {
  const spare = () => roster(0, { outcome: "duplicate", copies: 2, sellValue: 40 });

  it("names no sum nobody can collect", () => {
    renderSummary({ slots: leading(spare()) });
    expect(screen.queryByText("Sell for 40")).toBeNull();
  });

  it("asks before it sells, and sells on yes", async () => {
    const onSell = vi.fn(async () => null);
    renderSummary({ slots: leading(spare()), onSell });

    await userEvent.click(screen.getByRole("button", { name: "Sell for 40" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Sell Alice Ace?");
    expect(dialog).toHaveTextContent("+40 dust. You'll still have 1.");
    expect(onSell).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Sell for 40" }));
    expect(onSell).toHaveBeenCalledWith(0);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it.each([
    // Dealt as a third copy, then an older one was traded away: selling leaves one.
    [
      "quotes the live holding over the count recorded at the deal",
      2,
      "+40 dust. You'll still have 1.",
    ],
    ["does not guess at what is left while the live holding is unknown", null, "+40 dust."],
  ] satisfies [string, number | null, string][])("%s", async (_, held, quote) => {
    const dealt = roster(0, { outcome: "duplicate", copies: 3, held, sellValue: 40 });
    renderSummary({ slots: leading(dealt), onSell: vi.fn(() => Promise.resolve(null)) });

    await userEvent.click(screen.getByRole("button", { name: "Sell for 40" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(quote);
    expect(dialog.textContent?.includes("still have")).toBe(held !== null);
  });

  it("sells nothing on no", async () => {
    const onSell = vi.fn(async () => null);
    renderSummary({ slots: leading(spare()), onSell });

    await userEvent.click(screen.getByRole("button", { name: "Sell for 40" }));
    await userEvent.click(await screen.findByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onSell).not.toHaveBeenCalled();
  });

  it("keeps the question open with the refusal beside it", async () => {
    const onSell = vi.fn(async () => "Already gone — it left your vault");
    renderSummary({ slots: leading(spare()), onSell });

    await userEvent.click(screen.getByRole("button", { name: "Sell for 40" }));
    await userEvent.click(await screen.findByRole("button", { name: "Sell for 40" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Already gone");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("offers a secret only when the pack carried the row to sell", () => {
    // A slot stored by an older build has no pullId, and nothing to sell by.
    const onSell = vi.fn(async () => null);
    const dupe = { outcome: "duplicate" as const, copies: 2, sellValue: 30 };
    const { unmount } = renderSummary({
      slots: [secret({ ...dupe, slot: { duplicate: true } })],
      onSell,
    });
    expect(screen.queryByRole("button", { name: "Sell for 30" })).toBeNull();
    unmount();
    renderSummary({ slots: [secret({ ...dupe, slot: { duplicate: true, pullId: "pull-1" } })], onSell }); // prettier-ignore
    expect(screen.getByRole("button", { name: "Sell for 30" })).toBeInTheDocument();
  });

  it("says what a sold card fetched instead of offering it again", () => {
    renderSummary({
      slots: leading(roster(0, { outcome: "duplicate", copies: 1 })),
      onSell: vi.fn(),
      sold: { 0: 40 },
    });
    expect(screen.getByText("Sold · +40")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sell for/i })).toBeNull();
  });
});

describe("the way out", () => {
  it("leads home, with sharing under it, and says what is collected", () => {
    renderSummary({ collected: 7, total: 13 });
    const home = screen.getByRole("link", { name: /see my vault/i });
    expect(home).toHaveAttribute("href", "/players");
    expect(home).toHaveClass("nf-btn-lg");
    expect(screen.getByRole("button", { name: /share pack/i })).toHaveClass("nf-btn w-full");
    expect(screen.getByTestId("collected-count")).toHaveTextContent("7 / 13");
  });
});
