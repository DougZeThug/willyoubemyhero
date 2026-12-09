// Where the pack ends up, and what it says about what you just pulled.
//
// The summary is the curtain call: it is the only screen that lays all three
// cards out at once, and until the ribbons landed it was also the screen that
// said the least about them. What is pinned here is the sentence each card gets
// — new, better than yours, or another one, and what a spare is worth — that a
// secret sits in the slot it was dealt in, plus the two exits, because a payoff
// nobody can leave is not a payoff.
import { createElement, type ReactNode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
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

// Motion does not tick in jsdom, and every assertion here is about what the
// markup says rather than how it arrives. Rendering the plain tags keeps a
// spring's settle out of the test entirely.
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
  const ep = PACK[i] ?? null;
  const { slot, ...rest } = over;
  return {
    slot: {
      kind: "roster",
      id: ep!.id,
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

describe("the NEW / ×N / ↑ ribbon", () => {
  it("calls a roster card held zero times NEW", () => {
    renderSummary();
    expect(screen.getAllByRole("img", { name: "New card" })).toHaveLength(3);
  });

  it("counts a roster card already held twice as the third copy", () => {
    // held === 2 at deal time, so the copy on this screen is the third.
    renderSummary({
      slots: [roster(0, { outcome: "duplicate", copies: 3 }), roster(1), roster(2)],
    });
    expect(screen.getByRole("img", { name: "You now hold 3 of this card" })).toBeInTheDocument();
    expect(screen.getAllByRole("img", { name: "New card" })).toHaveLength(2);
  });

  it("names the rung a better copy climbed to", () => {
    renderSummary({
      slots: [roster(0, { outcome: "upgrade", copies: 2, slot: { edition: "gold" } }), roster(1), roster(2)], // prettier-ignore
    });
    expect(screen.getByRole("img", { name: /^Upgraded to Gold/ })).toHaveTextContent("↑ Gold");
  });

  it("does not call a sold minimal duplicate NEW", () => {
    // Held one, pulled a second, sold one: the route hands the ribbon the holding
    // AFTER the sale, which is 1 — and 1 is what NEW means. The card was a
    // duplicate; "New card" over it is false.
    renderSummary({
      slots: [roster(0, { outcome: "duplicate", copies: 1 }), roster(1), roster(2)],
      onSell: vi.fn(),
      sold: { 0: 40 },
    });
    expect(screen.getByRole("img", { name: "You now hold 1 of this card" })).toHaveTextContent(
      "×1",
    );
    expect(screen.getAllByRole("img", { name: "New card" })).toHaveLength(2);
  });

  it("drops the climb from a sold upgrade", () => {
    // The sale takes the copy that made the climb, so "Upgraded to Gold" would be
    // describing a card that has left the collection.
    renderSummary({
      slots: [roster(0, { outcome: "upgrade", copies: 2, slot: { edition: "gold" } }), roster(1), roster(2)], // prettier-ignore
      onSell: vi.fn(),
      sold: { 0: 40 },
    });
    expect(screen.queryByRole("img", { name: /^Upgraded to/ })).toBeNull();
    expect(screen.getByRole("img", { name: "You now hold 2 of this card" })).toBeInTheDocument();
  });

  it("says nothing over a card the sequence has not turned yet", () => {
    // A column still waiting on its reveal is a card mid-ceremony, and its
    // ribbon would answer ahead of the flip.
    renderSummary({ revealed: [] });
    expect(screen.queryByRole("img", { name: /new card|you now hold/i })).toBeNull();
  });

  it("shows nothing for a card the route could not count", () => {
    // Silence beats a guess: assuming 1 would stamp NEW on a card this component
    // knows nothing about.
    renderSummary({ slots: THREE.map((s) => ({ ...s, copies: null })) });
    expect(screen.queryByRole("img", { name: /new card|you now hold/i })).toBeNull();
  });

  it("calls a secret that is not a duplicate NEW", () => {
    renderSummary({ slots: [roster(0), secret(), roster(2)] });
    expect(screen.getAllByRole("img", { name: "New card" })).toHaveLength(3);
  });

  it("counts a duplicate secret", () => {
    renderSummary({
      slots: [roster(0), secret({ outcome: "duplicate", copies: 2, slot: { duplicate: true } }), roster(2)], // prettier-ignore
    });
    expect(screen.getByRole("img", { name: "You now hold 2 of this card" })).toBeInTheDocument();
    expect(screen.getByText(/already yours/i)).toBeInTheDocument();
  });

  it("names the level an upgraded secret climbed to", () => {
    renderSummary({
      slots: [secret({ outcome: "upgrade", copies: 2, slot: { duplicate: true, tierBefore: "common" } })], // prettier-ignore
    });
    expect(screen.getByRole("img", { name: /^Upgraded to Rare/ })).toBeInTheDocument();
    // The level line stays: the level is the news, not the wink.
    expect(screen.queryByText(/already yours/i)).toBeNull();
  });
});

describe("a secret in its slot", () => {
  it("sits where it was dealt, not first", () => {
    renderSummary({ slots: [roster(0), roster(1), secret()] });
    const columns = screen.getAllByTestId("summary-card");
    expect(columns).toHaveLength(3);
    expect(columns[2]).toHaveTextContent("Pickles");
    expect(columns[0]).toHaveTextContent("Alice Ace");
  });

  it("says so in the subtitle once it has been turned", () => {
    renderSummary({ slots: [secret(), roster(1), roster(2)] });
    expect(screen.getByText(/secret and all/i)).toBeInTheDocument();
  });

  it("keeps the subtitle quiet while it is still face-down", () => {
    renderSummary({ slots: [secret(), roster(1), roster(2)], revealed: [1, 2] });
    expect(screen.getByText(/today's pack\. next pack/i)).toBeInTheDocument();
  });
});

describe("the subtitle's next-pack time", () => {
  const NOW = Date.parse("2026-09-04T18:00:00Z");

  it("says when the next pack lands, from resetsAt, and drops 'come back tomorrow'", () => {
    vi.useFakeTimers({ now: NOW });
    try {
      renderSummary({ resetsAt: "2026-09-04T23:50:00Z" });
      expect(screen.getByText("That's today's pack. Next pack in 6h")).toBeInTheDocument();
      expect(screen.queryByText(/come back tomorrow/i)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts in minutes inside the hour", () => {
    vi.useFakeTimers({ now: NOW });
    try {
      renderSummary({ resetsAt: "2026-09-04T18:12:00Z" });
      expect(screen.getByText("That's today's pack. Next pack in 12m")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to this device's next local midnight when the server has said nothing", () => {
    // Local time on purpose: the fallback is the phone's own midnight, so a UTC
    // instant would give a different answer in every timezone CI might run in.
    vi.useFakeTimers({ now: new Date(2026, 8, 4, 20, 15, 0) });
    try {
      renderSummary();
      // 20:15 to 00:00 is 3h45m, which the label rounds up.
      expect(screen.getByText("That's today's pack. Next pack in 4h")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves the secret subtitle alone", () => {
    renderSummary({ slots: [secret(), roster(1), roster(2)], resetsAt: "2026-09-04T23:50:00Z" });
    expect(screen.getByText("That's today's pack, secret and all")).toBeInTheDocument();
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
  // §23 F6. It measured 140x18: a link a third of the touch floor, sitting under
  // a card that is a flip button rather than a second route to the same place —
  // so the floor goes on the link, not over the card.
  const FLOOR = "min-h-11";

  it("gives the roster name the touch floor, on the link itself", () => {
    renderSummary({ slots: [roster(0), roster(1), secret()] });
    const link = screen.getByRole("link", { name: "Alice Ace" });
    expect(link).toHaveAttribute("href", "/players/$id");
    expect(link.className).toContain(FLOOR);
  });

  it("gives the secret's name the same box, so the captions stay level", () => {
    // Not a link — there is no route for a secret — but the same height, or the
    // three columns' captions sit a row apart from each other.
    renderSummary({ slots: [roster(0), roster(1), secret()] });
    const nameBox = screen.getAllByTestId("summary-card")[2]!.querySelector(`.${FLOOR}`)!;
    expect(nameBox).toHaveTextContent("Pickles");
    expect(nameBox.tagName).toBe("DIV");
  });

  it("still clamps a long name to two lines", () => {
    renderSummary({ slots: [roster(0), roster(1), secret()] });
    const link = screen.getByRole("link", { name: "Alice Ace" });
    // The clamp moved to an inner span: line-clamp is display:-webkit-box and
    // cannot share an element with the flex that centres it in the taller box.
    expect(link.querySelector(".line-clamp-2")).not.toBeNull();
  });
});

describe("what a spare is worth", () => {
  const worth = () =>
    screen.queryAllByText(/^Sell for \d+$/).filter((el) => !el.closest(".sr-only"));

  it("prices a spare roster copy", () => {
    renderSummary({ slots: [roster(0, { outcome: "duplicate", copies: 2, sellValue: 40 }), roster(1), roster(2)] }); // prettier-ignore
    expect(worth()).toHaveLength(1);
    expect(worth()[0]).toHaveTextContent("Sell for 40");
  });

  it("prices a duplicate secret beside the wink", () => {
    renderSummary({
      slots: [secret({ outcome: "duplicate", copies: 2, sellValue: 30, slot: { duplicate: true } })], // prettier-ignore
    });
    expect(worth()[0]).toHaveTextContent("Sell for 30");
    // The line that was already there stays: the price is an addition to the
    // joke, not a replacement for it.
    expect(screen.getByText(/already yours/i)).toBeInTheDocument();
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

  it("leaves the price as plain text when nothing can sell it", () => {
    renderSummary({ slots: [spare(), roster(1), roster(2)] });
    expect(screen.queryByRole("button", { name: "Sell for 40" })).toBeNull();
  });

  it("asks before it sells, and sells on yes", async () => {
    const onSell = vi.fn(async () => null);
    renderSummary({ slots: [spare(), roster(1), roster(2)], onSell });

    await userEvent.click(screen.getByRole("button", { name: "Sell for 40" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Sell Alice Ace?");
    expect(dialog).toHaveTextContent("+40 dust. You'll still have 1.");
    expect(onSell).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Sell for 40" }));
    expect(onSell).toHaveBeenCalledWith(0);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("quotes the live holding over the count recorded at the deal", async () => {
    // Dealt as a third copy, then an older one was traded away: selling leaves one.
    const traded = roster(0, { outcome: "duplicate", copies: 3, held: 2, sellValue: 40 });
    renderSummary({ slots: [traded, roster(1), roster(2)], onSell: vi.fn(() => Promise.resolve(null)) }); // prettier-ignore

    await userEvent.click(screen.getByRole("button", { name: "Sell for 40" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "+40 dust. You'll still have 1.",
    );
  });

  it("does not guess at what is left while the live holding is unknown", async () => {
    const unknown = roster(0, { outcome: "duplicate", copies: 3, held: null, sellValue: 40 });
    renderSummary({ slots: [unknown, roster(1), roster(2)], onSell: vi.fn(() => Promise.resolve(null)) }); // prettier-ignore

    await userEvent.click(screen.getByRole("button", { name: "Sell for 40" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).not.toHaveTextContent("still have");
  });

  it("sells nothing on no", async () => {
    const onSell = vi.fn(async () => null);
    renderSummary({ slots: [spare(), roster(1), roster(2)], onSell });

    await userEvent.click(screen.getByRole("button", { name: "Sell for 40" }));
    await userEvent.click(await screen.findByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onSell).not.toHaveBeenCalled();
  });

  it("keeps the question open with the refusal beside it", async () => {
    const onSell = vi.fn(async () => "Already gone — it left your vault");
    renderSummary({ slots: [spare(), roster(1), roster(2)], onSell });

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
      slots: [roster(0, { outcome: "duplicate", copies: 1 }), roster(1), roster(2)],
      onSell: vi.fn(),
      sold: { 0: 40 },
    });
    expect(screen.getByText("Sold · +40")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sell for/i })).toBeNull();
  });
});

describe("the way out", () => {
  it("offers both exits at full size", () => {
    renderSummary();
    // Both at neon-btn-lg. Share used to be a bordered ghost beside a small
    // primary, which read as "and you could also share it, I suppose".
    expect(screen.getByRole("link", { name: /view collection/i })).toHaveClass("neon-btn-lg");
    expect(screen.getByRole("button", { name: /share pack/i })).toHaveClass("neon-btn-lg");
  });

  it("keeps the collected counter it hid for the whole reveal", () => {
    renderSummary({ collected: 7, total: 13 });
    expect(screen.getByTestId("collected-count")).toHaveTextContent("7 / 13");
  });
});
