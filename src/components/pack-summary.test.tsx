// The pack's curtain call, the one screen showing all three cards. Pinned: each card's sentence
// (new, better, another, a spare's worth), secrets in their dealt slot, and both exits.
import { createElement, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
const enter = vi.hoisted(() => vi.fn(() => ({ play: vi.fn(), leave: vi.fn() })));
vi.mock("@/lib/mascot/actor", () => ({ canDraw: () => true, enter }));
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

// The sheet has a file of its own. What is held to here is what it is handed.
vi.mock("@/components/pull-invitation", () => ({ PullInvitation: () => <p>Pull invitation</p> }));
vi.mock("./community-entry", () => ({
  RecapCommunity: ({ day }: { day: string }) => <p>Preview for {day}</p>,
}));
const sheet = vi.hoisted(() => vi.fn(() => null));
vi.mock("@/components/share-pack-sheet", () => ({ SharePackSheet: sheet }));
vi.mock("@/hooks/use-secret-collections", async () => {
  const { secretCollectionLabel } = await import("@/lib/secret-cards");
  return { useSetName: () => (id: string | null) => (id ? secretCollectionLabel(id) : null) };
});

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
    place: ep.id,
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
    now: null,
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
    place: "sec-1",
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
    now: null,
    sellValue: null,
    ep: null,
    ...rest,
  };
}

const THREE = [roster(0), roster(1), roster(2)];

/** The pack with `first` dealt in the first slot and plain new cards after it. */
const leading = (first: StandSlot) => [first, roster(1), roster(2)];

function summary(over: Partial<React.ComponentProps<typeof PackSummary>> = {}) {
  return (
    <PackSummary
      slots={THREE}
      cards={undefined}
      revealed={[0, 1, 2]}
      pullCounts={undefined}
      universalBack={null}
      progress={{ collected: 3, total: 13 }}
      firstPack={false}
      guest={false}
      onLook={vi.fn()}
      issue={{ day: "2026-12-28", title: null }}
      streak={null}
      waiting={[]}
      canClaim={false}
      claiming={false}
      claimError={null}
      onClaim={vi.fn()}
      {...over}
    />
  );
}
const renderSummary = (over: Parameters<typeof summary>[0] = {}) => render(summary(over));

/** One card's line on the receipt. */
const line = (i: number) =>
  within(screen.getByLabelText("Pack record")).getAllByRole("listitem")[i];
const stamps = () =>
  [...document.querySelectorAll(".nf-receipt-stamp")].map((stamp) => stamp.textContent);
/** The heading, and the line under it when there is more to say. */
const tallied = () => screen.getByTestId("pack-tally").parentElement?.textContent;

describe("the mascot over the receipt", () => {
  const spare = (i: number) => roster(i, { outcome: "duplicate", copies: 2 });
  it.each<[string, boolean, Partial<React.ComponentProps<typeof PackSummary>>]>([
    [
      "cheers for a card they did not have",
      true,
      { slots: [spare(0), roster(1), spare(2)], justFinished: true },
    ],
    [
      "cheers for a better copy",
      true,
      {
        slots: leading(roster(0, { outcome: "upgrade", copies: 2, slot: { edition: "gold" } })),
        justFinished: true,
      },
    ],
    [
      "is a picture over nothing but spares",
      false,
      { slots: [spare(0), spare(1), spare(2)], justFinished: true },
    ],
    ["is a picture over a pack they are coming back to", false, {}],
  ])("%s", (_, cheers, over) => {
    enter.mockClear();
    renderSummary(over);
    expect(enter).toHaveBeenCalledTimes(cheers ? 1 : 0);
  });
});

describe("what each card was, on the receipt", () => {
  it("calls a roster card held zero times new", () => {
    renderSummary();
    expect(stamps()).toEqual(["New", "New", "New"]);
    expect(screen.getByRole("heading", { name: "3 new prints in your Vault" })).toBeInTheDocument();
    expect(tallied()).toBe("3 new prints in your Vault");
  });

  it("calls a card already held a spare, and keeps how many there are", () => {
    // held === 2 at deal time, so the copy on this screen is the third.
    renderSummary({ slots: leading(roster(0, { outcome: "duplicate", copies: 3 })) });
    expect(stamps()).toEqual(["Spare", "New", "New"]);
    expect(within(line(0)).getByText("Spare")).toHaveAttribute("title", "Spare · 3 held");
    expect(tallied()).toBe("2 new prints in your VaultAnd 1 spare");
  });

  it("names the rung a better copy climbed to", () => {
    renderSummary({
      slots: leading(roster(0, { outcome: "upgrade", copies: 2, edition: "gold", slot: { edition: "gold" } })), // prettier-ignore
    });
    expect(within(line(0)).getByText("Upgrade")).toHaveAttribute("title", "Upgrade to Gold");
    expect(tallied()).toBe("2 new prints in your VaultAnd 1 upgrade");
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
    expect(tallied()).toBe("1 new print in your Vault");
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
    expect(tallied()).toBe("3 prints from today's pack");
  });

  it("names a secret's level, and counts it like any other card", () => {
    renderSummary({
      slots: [secret({ outcome: "duplicate", copies: 2, slot: { duplicate: true } }), roster(1), roster(2)], // prettier-ignore
    });
    expect(line(0)).toHaveTextContent(/Pickles.*Rare.*Spare/);
    expect(tallied()).toBe("2 new prints in your VaultAnd 1 spare");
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

describe("an introduction in the fan", () => {
  it("is on the cards that have one, says whose, and is not a look at the card", () => {
    const onPlay = vi.fn();
    const onLook = vi.fn();
    renderSummary({
      slots: [roster(0), roster(1), secret()],
      onLook,
      playable: [true, false, true],
      onPlay,
    });
    const plays = screen.getAllByRole("button", { name: /^Play intro/ });
    expect(plays.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Play intro, Alice Ace",
      "Play intro, Pickles",
    ]);
    fireEvent.click(plays[1]);
    expect(onPlay).toHaveBeenCalledExactlyOnceWith(2, plays[1]);
    expect(onLook).not.toHaveBeenCalled();
  });

  it("gives nothing away about a card that is still face down", () => {
    renderSummary({ revealed: [0], playable: [true, true, true] });
    expect(screen.getAllByRole("button", { name: /^Play intro/ })).toHaveLength(1);
  });
});

describe("the gold edge in the fan", () => {
  const print = (name: string, tier: string, outcome: StandSlot["outcome"] = "new") =>
    secret({
      place: name,
      outcome,
      slot: {
        id: name,
        card: { id: name, name, flavour: null, foil: "rosette", borderFx: "none", collection: null, artUrl: null, backUrl: null, tier }, // prettier-ignore
      },
    });
  /** The places in the fan that carry the edge. */
  const edged = (slots: StandSlot[], revealed = [0, 1, 2]) => {
    renderSummary({ slots, revealed });
    return screen
      .getAllByTestId("summary-card")
      .flatMap((card, i) => (card.querySelector("[data-edge=gold]") ? [i] : []));
  };

  it.each([0, 1, 2])("stays on the one new Legendary, dealt to place %i", (at) => {
    const slots: StandSlot[] = [...THREE];
    slots[at] = print("Pickles", "legendary");
    expect(edged(slots)).toEqual([at]);
  });

  it("changes neither the order of the fan nor what a card is called", () => {
    renderSummary({ slots: leading(print("Pickles", "legendary")) });
    const names = screen.getAllByTestId("summary-card").map((c) => c.getAttribute("aria-label"));
    expect(names).toEqual(["Look at Pickles", "Look at Bob Blitz", "Look at Carol Crush"]);
  });

  it("is not for a Legendary they already had, nor for a smaller find", () => {
    expect(edged(leading(print("Pickles", "legendary", "duplicate")))).toEqual([]);
    cleanup();
    expect(edged(leading(print("Pickles", "epic")))).toEqual([]);
  });

  it("is left off when the pack has two big finds, so it never becomes a pattern", () => {
    expect(edged([print("Pickles", "legendary"), print("Biscuit", "legendary"), roster(0)])).toEqual([]); // prettier-ignore
    cleanup();
    expect(edged([print("Pickles", "legendary"), print("Biscuit", "mythic"), roster(0)])).toEqual([]); // prettier-ignore
  });

  it("says nothing while a card is still face down", () => {
    expect(edged(leading(print("Pickles", "legendary")), [0, 1])).toEqual([]);
  });
});

describe("a card held up", () => {
  it("is the one that was tapped, in the fan or on the receipt", async () => {
    const onLook = vi.fn();
    renderSummary({ slots: [roster(0), secret(), roster(2)], onLook });
    await userEvent.click(screen.getByRole("button", { name: "Look at Pickles" }));
    expect(onLook).toHaveBeenLastCalledWith("sec-1");
    await userEvent.click(within(line(2)).getByRole("button", { name: /^Carol Crush/ }));
    expect(onLook).toHaveBeenLastCalledWith("ep-3");
  });

  it("is not offered for a player who has left the roster", () => {
    renderSummary({ slots: leading(roster(0, { ep: null })) });
    expect(screen.getByRole("button", { name: "Look at —" })).toBeDisabled();
    expect(within(line(0)).getByRole("button")).toBeDisabled();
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

describe("the streak on the receipt", () => {
  const streak = { current: 2, startedOn: "2026-09-02", lastOpenedOn: "2026-09-03", openedToday: true }; // prettier-ignore

  it("says the day once and names the pack that pays, with what a guest needs to claim it", () => {
    renderSummary({ streak, guest: true });
    const slip = screen.getByText("Day 2").closest(".nf-slip");
    expect(slip).toHaveTextContent(
      /^Day 2Streak alive\.Open tomorrow's pack to earn a bonus secret\. Sign in to claim it\.$/,
    );
  });

  it("does not ask for today's pack under the receipt for it", () => {
    // The pack is recorded, and the count of days has not been read again yet.
    renderSummary({ streak: { ...streak, openedToday: false } });
    expect(screen.getByText("Day 2")).toBeInTheDocument();
    expect(screen.queryByText(/open today's pack|keep it alive/i)).toBeNull();
  });
});

describe("the busy label", () => {
  // One 0.55 step, as 'Reveal all': under it the label is 'nothing at all in a garden'.
  it("dims 'Opening…' at 0.55, not 0.4", () => {
    const claimable = { days: 3, label: "Day 3", blurb: "", tierFloor: null, earned: true, claimed: false }; // prettier-ignore
    const streak = { current: 3, startedOn: "2026-09-02", lastOpenedOn: "2026-09-04", openedToday: true }; // prettier-ignore
    renderSummary({ streak, waiting: [claimable], canClaim: true, claiming: true });
    const claim = screen.getByTestId("streak-claim");
    expect(claim).toHaveTextContent("Opening…");
    expect(claim).toBeDisabled();
    expect(claim.className).toContain("disabled:opacity-55");
    expect(claim.className).not.toContain("opacity-40");
  });
});

describe("the name under a card", () => {
  // §23 F6: the link measured 140x18, a third of the touch floor; the card is a flip button, so the
  // floor goes on the link.
  const FLOOR = "min-h-11";

  it("gives every name on the receipt the touch floor, and none of them an address", () => {
    renderSummary({ slots: [roster(0), roster(1), secret()] });
    for (const name of [/^Alice Ace/, /^Pickles/]) {
      const print = within(screen.getByLabelText("Pack record")).getByRole("button", { name });
      expect(print.className).toContain(FLOOR);
    }
    // A secret has no page of its own, and an address for one would say what somebody pulled.
    expect(within(screen.getByLabelText("Pack record")).queryByRole("link")).toBeNull();
  });
});

describe("what a spare is worth", () => {
  const worth = () =>
    screen.queryAllByText(/^Sell for \d+$/).filter((el) => !el.closest(".sr-only"));

  it("prices a spare roster copy", () => {
    renderSummary({ slots: leading(roster(0, { outcome: "duplicate", copies: 2, now: "held", sellValue: 40 })), onSell: vi.fn() }); // prettier-ignore
    expect(worth()).toHaveLength(1);
    expect(worth()[0]).toHaveTextContent("Sell for 40");
  });

  it("prices a duplicate secret", () => {
    renderSummary({
      slots: [secret({ outcome: "duplicate", copies: 2, now: "held", sellValue: 30, slot: { duplicate: true, pullId: "pull-1" } })], // prettier-ignore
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
  const SELL_ALICE = "Sell for 40 dust, Alice Ace, Roster, Base";
  const SELL_PICKLES = "Sell for 30 dust, Pickles, Rare";
  const spare = () => roster(0, { outcome: "duplicate", copies: 2, now: "held", others: [{ finish: "Gold", grade: "gold" }], sellValue: 40 }); // prettier-ignore

  it("names no sum nobody can collect", () => {
    renderSummary({ slots: leading(spare()) });
    expect(screen.queryByText("Sell for 40")).toBeNull();
  });

  it("asks before it sells, and sells on yes", async () => {
    const onSell = vi.fn().mockResolvedValue(null);
    renderSummary({ slots: leading(spare()), onSell });

    await userEvent.click(screen.getByRole("button", { name: SELL_ALICE }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Sell Alice Ace?");
    expect(dialog).toHaveTextContent("You’ll keep your Gold. This sale is final.");
    expect(onSell).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Sell for 40 dust" }));
    expect(onSell.mock.calls).toStrictEqual([
      [0, { finish: "standard", pays: 40, keeps: ["gold"] }, undefined],
    ]);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("sells nothing on no", async () => {
    const onSell = vi.fn().mockResolvedValue(null);
    renderSummary({ slots: leading(spare()), onSell });

    await userEvent.click(screen.getByRole("button", { name: SELL_ALICE }));
    await userEvent.click(await screen.findByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onSell).not.toHaveBeenCalled();
  });

  it("keeps the question open with the refusal beside it", async () => {
    const onSell = vi.fn().mockResolvedValue("Already gone — it left your vault");
    renderSummary({ slots: leading(spare()), onSell });

    await userEvent.click(screen.getByRole("button", { name: SELL_ALICE }));
    await userEvent.click(await screen.findByRole("button", { name: "Sell for 40 dust" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Already gone");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("offers a secret only when the pack carried the row to sell", () => {
    // A slot stored by an older build has no pullId, and nothing to sell by.
    const onSell = vi.fn().mockResolvedValue(null);
    const dupe = { outcome: "duplicate" as const, copies: 2, sellValue: 30 };
    const { unmount } = renderSummary({
      slots: [secret({ ...dupe, slot: { duplicate: true } })],
      onSell,
    });
    expect(screen.queryByRole("button", { name: SELL_PICKLES })).toBeNull();
    unmount();
    renderSummary({ slots: [secret({ ...dupe, now: "held", slot: { duplicate: true, pullId: "pull-1" } })], onSell }); // prettier-ignore
    expect(screen.getByRole("button", { name: SELL_PICKLES })).toBeInTheDocument();
  });

  // A receipt is looked at again all day. What each card was stays; what can be done with it is
  // about the very copy that was dealt, today.
  const opened = (now: StandSlot["now"], held: number | null = 1) =>
    secret({ outcome: "duplicate", copies: 2, held, now, sellValue: 30, slot: { duplicate: true, pullId: "p" } }); // prettier-ignore

  it("says which card each price is for, starting with the words that are on the button", () => {
    // Out of context all three were "Sell for 30", and a list of buttons is all some people have.
    const { slot } = secret();
    const print = (id: string, name: string, collection: string | null, tier: string) =>
      secret({ outcome: "duplicate", copies: 2, held: 2, now: "held", sellValue: 30, place: id, slot: { id, pullId: `pull-${id}`, duplicate: true, card: { ...(slot as PackSecretSlot).card, id, name, collection, tier } } }); // prettier-ignore
    const twins = [
      print("a", "Bean Ashby", "pets", "common"),
      print("b", "Dana Brook", null, "rare"),
      print("c", "Bean Ashby", "pets", "common"),
      print("d", "Bean Ashby", "pets", "rare"),
    ];
    const { rerender } = renderSummary({ slots: twins, revealed: [0, 1, 2, 3], onSell: vi.fn() });
    const prices = () => within(screen.getByLabelText("Pack record")).getAllByRole("button", { name: /^Sell for/ }); // prettier-ignore
    const names = [
      "Sell for 30 dust, Bean Ashby, Pets, Common, card 1 of 4",
      "Sell for 30 dust, Dana Brook, Rare",
      "Sell for 30 dust, Bean Ashby, Pets, Common, card 3 of 4",
      "Sell for 30 dust, Bean Ashby, Pets, Rare",
    ];
    names.forEach((name, i) => expect(prices()[i]).toHaveAccessibleName(name));
    for (const price of prices()) expect(price).toHaveTextContent(/^Sell for 30$/);
    // In the fan over it a name is enough, until two cards go by it.
    const fan = () => screen.getAllByTestId("summary-card").map((card) => card.getAttribute("aria-label")); // prettier-ignore
    expect(fan()).toEqual([
      "Look at Bean Ashby, Pets, Common, card 1 of 4",
      "Look at Dana Brook",
      "Look at Bean Ashby, Pets, Common, card 3 of 4",
      "Look at Bean Ashby, Pets, Rare",
    ]);

    // One that is still face down is not hinted at by the number on its twin.
    rerender(summary({ slots: twins, revealed: [0, 1, 3], onSell: vi.fn() }));
    expect(prices()[0]).toHaveAccessibleName("Sell for 30 dust, Bean Ashby, Pets, Common");
    expect(fan()[0]).toBe("Look at Bean Ashby, Pets, Common");
    rerender(summary({ slots: twins, revealed: [0, 1], onSell: vi.fn() }));
    expect(fan()).toEqual(["Look at Bean Ashby", "Look at Dana Brook", "A card still face down", "A card still face down"]); // prettier-ignore
  });

  it("puts one price on a pack of three spares two of which have left", () => {
    renderSummary({ slots: [opened("held", 2), opened("gone"), opened("gone")], onSell: vi.fn() });
    expect(stamps()).toEqual(["Spare", "Spare", "Spare"]);
    expect(screen.getAllByRole("button", { name: /^Sell for/ })).toHaveLength(1);
    expect(within(line(0)).getByText("Spare")).toHaveAttribute("title", "Spare · 2 held");
    for (const i of [1, 2]) {
      expect(within(line(i)).getByText("No longer in your Vault")).toBeInTheDocument();
      expect(within(line(i)).getByText("Spare")).toHaveAttribute("title", "Spare when opened");
    }
  });

  it.each([
    ["offer", "In a pending offer"],
    ["market", "Up for sale"],
    ["changed", "Its finish has changed"],
    ["last", "Your last copy"],
    ["checking", "Checking…"],
  ] as const)("says why a copy that is %s has no price", (now, says) => {
    renderSummary({ slots: leading(opened(now)), onSell: vi.fn() });
    expect(within(line(0)).getByText(says)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Sell for/ })).toBeNull();
  });

  it("keeps the price in its place while the vault is asked again", () => {
    renderSummary({ slots: leading(opened("confirming", null)), onSell: vi.fn() });
    expect(screen.getByRole("button", { name: SELL_PICKLES })).toBeEnabled();
  });

  it("offers to ask again when nobody could say, once for the whole pack", async () => {
    const onRecheck = vi.fn();
    renderSummary({ slots: [opened("unread", null), opened("unread", null), roster(2)], onSell: vi.fn(), onRecheck }); // prettier-ignore
    expect(screen.getAllByText("Can’t check right now")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRecheck).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a first copy, which has no price", { onSell: vi.fn() }],
    ["any of them while dust is off", {}],
  ])("offers to ask again about %s", async (_, over) => {
    const onRecheck = vi.fn();
    renderSummary({ slots: leading(roster(0, { now: "unread" })), onRecheck, ...over });
    // Beside the line itself there is no price for the words to stand in for.
    expect(within(line(0)).queryByText("Can’t check right now")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRecheck).toHaveBeenCalledTimes(1);
  });

  it("says that a first copy has left, and stops calling it one in the vault", () => {
    renderSummary({ slots: leading(roster(0, { now: "gone" })), onSell: vi.fn() });
    expect(within(line(0)).getByText("No longer in your Vault")).toBeInTheDocument();
    expect(tallied()).toMatch(/^3 new prints from today's pack/);
  });

  it("is silent about a card there was never anything to say about", () => {
    renderSummary({ slots: leading(roster(0, { now: "market" })), onSell: vi.fn() });
    expect(within(line(0)).queryByText("Up for sale")).toBeNull();
  });

  it("takes the question back when the other phone has traded the card away under it", async () => {
    const onSell = vi.fn().mockResolvedValue(null);
    const { rerender } = renderSummary({ slots: leading(opened("held", 2)), onSell });
    await userEvent.click(screen.getByRole("button", { name: SELL_PICKLES }));
    const dialog = await screen.findByRole("alertdialog");
    rerender(summary({ slots: leading(opened("gone")), onSell }));
    expect(dialog).toHaveTextContent("Nothing was sold. No longer in your Vault.");
    expect(within(dialog).queryByRole("button", { name: /^Sell for/ })).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onSell).not.toHaveBeenCalled();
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

describe("the count at the foot of the receipt", () => {
  const count = () => screen.queryByTestId("collected-count")?.textContent ?? null;
  const other = secret({ slot: { id: "sec-2" } });

  it("is the roster's, and says so", () => {
    renderSummary({ progress: { collected: 7, total: 13 } });
    expect(count()).toBe("7 / 13");
    expect(screen.getByText("Roster progress")).toBeInTheDocument();
  });

  it.each<[string, Partial<React.ComponentProps<typeof PackSummary>>]>([
    ["a pack of nothing but secrets", { slots: [secret(), other], revealed: [0, 1] }],
    ["a roster card nobody has turned yet", { slots: [secret(), roster(1)], revealed: [0] }],
    ["a roster nobody could count", { progress: null }],
  ])("is left out for %s", (_, over) => {
    renderSummary({ progress: { collected: 0, total: 18 }, ...over });
    expect(count()).toBeNull();
    expect(document.body.textContent).not.toMatch(/\d+ \/ \d+/);
  });

  it("is there for a mixed pack", () => {
    renderSummary({ slots: [secret(), roster(1)], progress: { collected: 1, total: 18 } });
    expect(count()).toBe("1 / 18");
  });
});

describe("the set on every line", () => {
  it("tells two prints of one face apart", () => {
    const filed = secret();
    if (filed.slot.kind === "secret") filed.slot.card.collection = "legacyPets";
    renderSummary({ slots: [filed, roster(1)] });
    expect(line(0)).toHaveTextContent("Legacy Pets · Rare");
    expect(line(1)).toHaveTextContent(/Roster · /);
  });

  it("is left off a secret filed in none", () => {
    renderSummary({ slots: [secret()] });
    expect(within(line(0)).getByText("Rare")).toBeInTheDocument();
  });
});

describe("the way out", () => {
  it("leads home, with sharing under it", () => {
    renderSummary();
    const home = screen.getByRole("link", { name: /see my vault/i });
    expect(home).toHaveAttribute("href", "/players");
    expect(home).toHaveClass("nf-btn-lg");
    expect(screen.getByRole("button", { name: /share pack/i })).toHaveClass("nf-btn w-full");
  });

  it("calls a first pack what it is: the whole collection", () => {
    renderSummary({ firstPack: true });
    expect(screen.getByRole("link", { name: "See my three cards" })).toHaveAttribute("href", "/players"); // prettier-ignore
  });

  it("counts a first pack of another size too", () => {
    renderSummary({ firstPack: true, slots: [roster(0)], revealed: [0] });
    expect(screen.getByRole("link", { name: "See my card" })).toBeInTheDocument();
  });

  it("offers to save the collection to somebody it has no name for, and to nobody else", () => {
    const { unmount } = renderSummary({ guest: true });
    expect(screen.getByRole("link", { name: "Save my collection" })).toHaveAttribute("href", "/claim"); // prettier-ignore
    unmount();
    renderSummary();
    expect(screen.queryByRole("link", { name: "Save my collection" })).toBeNull();
  });
});

describe("what may go on the shared picture", () => {
  it("is only what has been turned over", () => {
    renderSummary({ slots: [secret(), roster(1), roster(2)], revealed: [1] });
    const calls = sheet.mock.calls as unknown as [{ cards: { name: string }[] }][];
    expect(calls.at(-1)?.[0].cards.map((card) => card.name)).toEqual(["Bob Blitz"]);
  });
});

it.each([
  [true, false, true],
  [false, false, false],
  [true, true, false],
])("only invites at a completed member recap (%s, guest %s)", (justFinished, guest, shown) => {
  renderSummary({ justFinished, guest });
  expect(Boolean(screen.queryByText("Pull invitation"))).toBe(shown);
});

describe("the last flip", () => {
  it("requires all actual slots, a known deal day and an unobstructed member recap, including on replay", () => {
    const day = "2027-01-01";
    const { rerender } = renderSummary({ communityDay: day, revealed: [0, 0, 2] });
    expect(screen.queryByText(/Preview for/)).toBeNull();
    for (const state of [
      { revealed: [0, 1, 3] },
      { guest: true },
      { claiming: true },
      { communityDay: null },
    ]) {
      rerender(summary({ communityDay: day, ...state }));
      expect(screen.queryByText(/Preview for/)).toBeNull();
    }
    rerender(summary({ communityDay: day, justFinished: false, revealed: [1, 2, 0] }));
    expect(screen.getByText(`Preview for ${day}`)).toBeVisible();
    const connection = vi.spyOn(navigator, "onLine", "get");
    try {
      connection.mockReturnValue(false);
      fireEvent(window, new Event("offline"));
      expect(screen.queryByText(/Preview for/u)).toBeNull();
    } finally {
      connection.mockRestore();
      fireEvent(window, new Event("online"));
    }
    expect(screen.getByText(`Preview for ${day}`)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Share pack" }));
    expect(screen.queryByText(/Preview for/)).toBeNull();
  });
});
