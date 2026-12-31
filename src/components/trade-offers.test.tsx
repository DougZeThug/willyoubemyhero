// Answering an offer. Accept moves two people's cards, so the confirm sheet matters most: cancel
// must not call through, and losing signal must disable Confirm.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TradeOffersPanel } from "./trade-offers";
import { rarityStyle } from "@/lib/card-rarity";
import { OFFER_CHANGED, OFFER_UNREAD, offerKeys, type TradeOfferView } from "@/lib/trades";
import { createQueryWrapper } from "@/test/query";
import { finishSheetExit } from "@/test/sheet";

// A provider for the set list the tiles read (shared, unasserted); Query components cannot render
// bare.
const { wrapper } = createQueryWrapper();

vi.mock("./holo-card", () => ({
  HoloCard: ({ name, frontUrl }: { name: string; frontUrl: string | null }) => (
    <div data-front={frontUrl ?? undefined}>{name}</div>
  ),
  FLIP_CURVE: "linear",
  FLIP_EDGE_AT: 0.384,
}));

const toast = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast }));

const ME = "p-me";
const THEM = "p-them";
const NAMES: Record<string, string> = {
  [ME]: "Alice Ace",
  [THEM]: "Bob Blitz",
  "ep-alice": "Alice Ace",
  "ep-bob": "Bob Blitz",
};

const offer = (over: Partial<TradeOfferView> = {}): TradeOfferView => ({
  id: "offer-1",
  status: "pending",
  proposerId: THEM,
  recipientId: ME,
  createdAt: "2026-08-17T10:00:00Z",
  resolvedAt: null,
  complete: true,
  // Bob's gold Bob for Alice's standard Alice — the audit's own example.
  proposerGives: [
    { kind: "roster", copyId: "c-theirs", eventParticipantId: "ep-bob", edition: "gold" },
  ],
  recipientGives: [
    { kind: "roster", copyId: "c-mine", eventParticipantId: "ep-alice", edition: "standard" },
  ],
  ...over,
});

/** A secret on the side you would be RECEIVING, filed into a set. */
const theirSecret = (viewerOwns: boolean): TradeOfferView["proposerGives"][number] => ({
  kind: "secret",
  pullId: "pull-1",
  name: "Gary The Grill",
  artUrl: null,
  tier: "mythic",
  collection: "pets",
  lastCopy: false,
  viewerOwns,
});

function renderPanel(over: Partial<React.ComponentProps<typeof TradeOffersPanel>> = {}) {
  const props: React.ComponentProps<typeof TradeOffersPanel> = {
    show: "inbox",
    me: ME,
    inbox: [offer()],
    outbox: [],
    recent: [],
    read: "ready",
    retry: { run: vi.fn(), busy: false },
    nameOf: (id) => NAMES[id] ?? "Someone",
    lookup: (id) => ({ name: NAMES[id] ?? "—", frontUrl: null, rarity: rarityStyle("base") }),
    backUrl: null,
    heldOf: () => 2,
    gainOf: () => null,
    pending: null,
    offline: false,
    onAccept: vi.fn(),
    onDecline: vi.fn(),
    onCancel: vi.fn(),
    highlightId: null,
    reachableCount: 3,
    spareCount: 4,
    onStart: vi.fn(),
    ...over,
  };
  return { props, ...render(<TradeOffersPanel {...props} />, { wrapper }) };
}

beforeEach(() => {
  // vaul's Drawer claims the pointer on press, and jsdom has no pointer capture (as
  // vault-sort-sheet).
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  delete (HTMLElement.prototype as Partial<HTMLElement>).hasPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).releasePointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  vi.clearAllMocks();
});

/** Accept is two steps: read the deal again, then say yes to it. */
async function reviewed() {
  await userEvent.click(screen.getByRole("button", { name: "Review trade" }));
  return within(await screen.findByRole("dialog", { name: "Confirm trade" }));
}

describe("accepting", () => {
  it("asks before it moves anything, and names both cards", async () => {
    const { props } = renderPanel();
    const sheet = await reviewed();
    expect(props.onAccept).not.toHaveBeenCalled();
    expect(
      sheet.getByText(/Swap your Standard Alice Ace for Bob Blitz's Gold Bob Blitz\?/),
    ).toHaveTextContent(/final/i);
  });

  it("shows how many of each card are left on your side of it", async () => {
    renderPanel();
    const sheet = await reviewed();
    expect(sheet.getByLabelText("You give")).toHaveTextContent("2 → 1");
    expect(sheet.getByLabelText("You get")).toHaveTextContent("2 → 3");
  });

  it("warns in words when a last secret copy is about to leave", async () => {
    // Any secret can be handed over, the only one you hold included, and there is no undo.
    renderPanel({
      inbox: [offer({ recipientGives: [{ ...theirSecret(true), lastCopy: true } as never] })],
    });
    const sheet = await reviewed();
    expect(sheet.getByText(/you will have no copy of/i)).toHaveTextContent(
      "You will have no copy of Gary The Grill left.",
    );
  });

  it("says who will see it once it is done, as the feed will put it", async () => {
    // Everybody can read the feed, so nobody should find that out from it. The proposer's cards
    // come first there, whichever side of the sheet they are on here.
    renderPanel({ inbox: [offer({ recipientGives: [theirSecret(true)] })] });
    const sheet = await reviewed();
    expect(sheet.getByText(/trade feed/)).toHaveTextContent(
      "Once you accept, the trade is public: the whole league can see both your names and “1 card for Gary The Grill” in its event’s trade feed.",
    );
  });

  it("goes through only on the second yes", async () => {
    const { props } = renderPanel();
    const sheet = await reviewed();
    await userEvent.click(sheet.getByRole("button", { name: "Accept trade" }));
    // With the deal that was on the sheet, which is what the yes is to.
    expect(props.onAccept).toHaveBeenCalledExactlyOnceWith("offer-1", offerKeys(offer()));
  });

  it("moves nothing when the question is dismissed", async () => {
    const { props } = renderPanel();
    const sheet = await reviewed();
    await userEvent.click(sheet.getByRole("button", { name: "Not yet" }));
    expect(props.onAccept).not.toHaveBeenCalled();
  });

  it("takes the yes with it when the signal drops mid-question", async () => {
    // Signal can drop while the question is up; a lit button would be the one control here to
    // throw a toast.
    const { rerender, props } = renderPanel();
    const sheet = await reviewed();
    rerender(<TradeOffersPanel {...props} offline />);
    expect(sheet.getByRole("button", { name: "Accept trade" })).toBeDisabled();
  });
});

describe("an offer whose cards did not all arrive", () => {
  /** What the server sends then: that it is there, and nothing of what is in it. */
  const unread = (over: Partial<TradeOfferView> = {}) =>
    offer({ complete: false, proposerGives: [], recipientGives: [], ...over });

  it("says so, asks again, and has no way to say yes to it", async () => {
    const { props } = renderPanel({ inbox: [unread()] });
    expect(screen.getByRole("status")).toHaveTextContent(OFFER_UNREAD);
    expect(screen.queryByText(/nothing left on this side/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review trade" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(props.retry.run).toHaveBeenCalledOnce();
    // Saying no takes nobody's cards, and is still there.
    await userEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(props.onDecline).toHaveBeenCalledWith("offer-1");
  });

  it("takes Accept off a question that was already open, and gives back the same deal", async () => {
    const { rerender, props } = renderPanel();
    const sheet = await reviewed();
    rerender(<TradeOffersPanel {...props} inbox={[unread()]} />);
    expect(sheet.queryByRole("button", { name: "Accept trade" })).not.toBeInTheDocument();
    expect(sheet.getByRole("status")).toHaveTextContent(OFFER_UNREAD);
    await userEvent.click(sheet.getByRole("button", { name: "Try again" }));
    expect(props.retry.run).toHaveBeenCalledOnce();
    expect(props.onAccept).not.toHaveBeenCalled();

    rerender(<TradeOffersPanel {...props} />);
    expect(sheet.getByLabelText("You get")).toHaveTextContent("Bob Blitz");
    await userEvent.click(sheet.getByRole("button", { name: "Accept trade" }));
    expect(props.onAccept).toHaveBeenCalledExactlyOnceWith("offer-1", offerKeys(offer()));
  });

  it("cannot be pressed for twice while it is being read", () => {
    renderPanel({ inbox: [unread()], retry: { run: vi.fn(), busy: true } });
    expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled();
  });

  it("can be taken back by whoever sent it", async () => {
    const mine = { proposerId: ME, recipientId: THEM };
    const { props } = renderPanel({ show: "sent", outbox: [unread(mine)] });
    expect(screen.getByRole("status")).toHaveTextContent(OFFER_UNREAD);
    await userEvent.click(screen.getByRole("button", { name: "Take it back" }));
    expect(props.onCancel).toHaveBeenCalledWith("offer-1");
  });

  it("does not turn a receipt into a trade of nothing for nothing", async () => {
    const { props } = renderPanel({ show: "sent", recent: [unread({ status: "accepted" })] });
    expect(screen.queryByText(/nothing for nothing/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(props.retry.run).toHaveBeenCalledOnce();
  });

  it("knows whose card it is when the event it was made in is over", () => {
    const [card] = offer().proposerGives;
    renderPanel({
      inbox: [offer({ proposerGives: [{ ...card, name: "Zed Zero" } as typeof card] })],
      lookup: () => ({ name: "—", frontUrl: null, rarity: rarityStyle("base") }),
    });
    expect(screen.getByLabelText("You get")).toHaveTextContent("Zed Zero");
  });
});

describe("an offer that changes under an open question", () => {
  it.each([
    ["another copy", { copyId: "c-other" }],
    ["another finish", { edition: "platinum" }],
  ])("wants another look when it holds %s", async (_, over) => {
    const { rerender, props } = renderPanel();
    await reviewed();
    const [card] = offer().proposerGives;
    const now = offer({ proposerGives: [{ ...card, ...over } as typeof card] });
    rerender(<TradeOffersPanel {...props} inbox={[now]} />);
    finishSheetExit();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(toast).toHaveBeenCalledExactlyOnceWith(OFFER_CHANGED);
    // The next yes is to the new one.
    await userEvent.click((await reviewed()).getByRole("button", { name: "Accept trade" }));
    expect(props.onAccept).toHaveBeenCalledExactlyOnceWith("offer-1", offerKeys(now));
  });

  it("goes with an offer that was taken back or answered", async () => {
    const { rerender, props } = renderPanel();
    await reviewed();
    rerender(<TradeOffersPanel {...props} inbox={[]} />);
    finishSheetExit();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(toast).toHaveBeenCalledExactlyOnceWith("That trade is not on the table any more.");
  });

  it("stays put through a refetch that brings back the same offer", async () => {
    const { rerender, props } = renderPanel();
    const sheet = await reviewed();
    rerender(<TradeOffersPanel {...props} inbox={[offer()]} />);
    expect(sheet.getByRole("button", { name: "Accept trade" })).toBeEnabled();
    expect(toast).not.toHaveBeenCalled();
  });
});

describe("offers that could not be read", () => {
  it.each(["inbox", "sent"] as const)("does not call the %s empty", async (show) => {
    const { rerender, props } = renderPanel({ show, inbox: [], read: "loading" });
    expect(screen.getByRole("status")).toHaveTextContent("Loading your offers…");
    rerender(<TradeOffersPanel {...props} read="failed" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't read your offers just now.");
    expect(screen.queryByText(/nothing waiting|no offers out/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(props.retry.run).toHaveBeenCalledOnce();
  });

  it("keeps the ones it has, and says a newer list can't be had", () => {
    renderPanel({ read: "failed" });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review trade" })).toBeInTheDocument();
  });
});

describe("the other two answers", () => {
  it("declines on one tap — nothing moves, and there is an undo behind it", async () => {
    const { props } = renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(props.onDecline).toHaveBeenCalledWith("offer-1");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("takes an offer back on one tap", async () => {
    const { props } = renderPanel({
      show: "sent",
      outbox: [offer({ proposerId: ME, recipientId: THEM })],
    });
    await userEvent.click(screen.getByRole("button", { name: /take it back/i }));
    expect(props.onCancel).toHaveBeenCalledWith("offer-1");
  });
});

describe("an empty inbox", () => {
  it.each([
    [15, 4, "15 collectors can receive an offer.", "You have 4 spares."],
    [1, 1, "1 collector can receive an offer.", "You have 1 spare."],
    [2, 0, "2 collectors can receive an offer.", "You have no spares yet."],
  ])("counts who can be sent one, and not who is here (%i, %i)", async (who, spare, a, b) => {
    // Having claimed a card says that an offer would reach somebody. It said that they were on
    // their phones, which nobody can know.
    const { props } = renderPanel({ inbox: [], reachableCount: who, spareCount: spare });
    expect(screen.getByRole("heading", { name: "No offers yet" })).toBeInTheDocument();
    expect(screen.getByText(a)).toBeInTheDocument();
    expect(screen.getByText(b)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Find a trade" }));
    expect(props.onStart).toHaveBeenCalledOnce();
  });

  it("shows the newest swap under it, and nothing where there has been none", () => {
    const latest = {
      id: "t1",
      proposerId: "p-1",
      recipientId: "p-2",
      proposerGave: [{ kind: "secret" as const }],
      recipientGave: [{ kind: "secret" as const }],
      executedAt: "2026-12-31T18:00:00Z",
    };
    const { unmount } = renderPanel({ inbox: [], latest });
    expect(screen.getByRole("region", { name: "Latest swap" })).toBeInTheDocument();
    unmount();
    renderPanel({ inbox: [] });
    expect(screen.queryByRole("region", { name: "Latest swap" })).toBeNull();
  });

  it("starts nothing where there is nobody to send it to", () => {
    renderPanel({ inbox: [], reachableCount: 0 });
    expect(screen.getByText("Nobody else can receive an offer yet.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says no number it hasn't read", () => {
    renderPanel({ inbox: [], reachableCount: null, spareCount: null });
    expect(screen.getByRole("heading", { name: "No offers yet" })).toBeInTheDocument();
    expect(screen.queryByText(/collector|spare/)).toBeNull();
  });
});

describe("nothing sent", () => {
  it("says so where what you send would be, and does not mention the inbox", () => {
    renderPanel({ show: "sent" });
    expect(screen.getByRole("heading", { name: "No offers out" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review trade" })).toBeNull();
  });
});

describe("more than one offer", () => {
  it("says which one is on screen, in words rather than dots", async () => {
    // The dots were decorative spans: no text, no label, nothing to anybody not
    // looking at them (§10 problem 8).
    renderPanel({ inbox: [offer(), offer({ id: "offer-2" })] });
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
  });

  it("starts again at the first when a declined one comes back", async () => {
    const two = [offer(), offer({ id: "offer-2" })];
    const { props, rerender } = renderPanel({ inbox: two });
    const strip = screen.getByRole("group", { name: "Offers waiting on you" });
    strip.scrollTo = vi.fn() as never;
    await userEvent.click(screen.getByRole("button", { name: "Next offer" }));
    expect(screen.getByRole("status")).toHaveTextContent("2 of 2");
    rerender(<TradeOffersPanel {...props} inbox={two.slice(0, 1)} />);
    rerender(<TradeOffersPanel {...props} inbox={two} />);
    expect(screen.getByRole("status")).toHaveTextContent("1 of 2");
    expect(screen.getByRole("button", { name: "Next offer" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  /** jsdom lays nothing out: three offers of 300 with a gap of 12, as a phone has them. */
  function threeOffers() {
    renderPanel({ inbox: [offer(), offer({ id: "offer-2" }), offer({ id: "offer-3" })] });
    const strip = screen.getByRole("group", { name: "Offers waiting on you" });
    [...strip.children].forEach((slide, i) =>
      Object.defineProperty(slide, "offsetLeft", { value: 16 + i * 312 }),
    );
    strip.scrollTo = vi.fn() as never;
    const to = (left: number) => {
      strip.scrollLeft = left;
      fireEvent.scroll(strip);
    };
    return { strip, to, press: (name: string) => userEvent.click(screen.getByRole("button", { name })) }; // prettier-ignore
  }

  it("has a way to the next one for anybody who does not think to swipe", async () => {
    const { strip, to, press } = threeOffers();
    expect(screen.getByRole("button", { name: "Previous offer" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await press("Next offer");
    expect(strip.scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: 312 }));
    expect(screen.getByRole("status")).toHaveTextContent("2 of 3");
    // On its way past the first one, which is not news.
    to(80);
    expect(screen.getByRole("status")).toHaveTextContent("2 of 3");
    to(312);
    await press("Next offer");
    expect(strip.scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: 624 }));
    to(624);
    // The last one: nowhere to go, and the focus stays on the button that got here.
    await press("Next offer");
    expect(strip.scrollTo).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Next offer" })).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("3 of 3");
  });

  it("counts along with a finger, which can change its mind halfway", async () => {
    const { strip, to, press } = threeOffers();
    to(300);
    expect(screen.getByRole("status")).toHaveTextContent("2 of 3");
    await press("Next offer");
    fireEvent.pointerDown(strip);
    to(20);
    expect(screen.getByRole("status")).toHaveTextContent("1 of 3");
  });

  it("works from a keyboard", async () => {
    threeOffers();
    screen.getByRole("button", { name: "Next offer" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("status")).toHaveTextContent("2 of 3");
    await userEvent.tab({ shift: true });
    await userEvent.keyboard(" ");
    expect(screen.getByRole("status")).toHaveTextContent("1 of 3");
  });

  it("says nothing at all when there is only one", () => {
    renderPanel();
    expect(screen.queryByText("1 of 1")).not.toBeInTheDocument();
  });
});

describe("a settled offer", () => {
  it("is a receipt: its status in words, folded to a line until you open it", () => {
    renderPanel({ show: "sent", recent: [offer({ status: "accepted", resolvedAt: "2026-08-17T11:00:00Z" })] }); // prettier-ignore
    const receipt = screen.getByRole("article");
    expect(within(receipt).getByText("Done")).toBeInTheDocument();
    // The chip is readable folded. A status you have to open a receipt to read
    // is not a status.
    expect(within(receipt).queryByRole("region")).not.toBeInTheDocument();
  });

  it("names both sides on the one line it is folded to", () => {
    // tradeItemsLabel only counts roster cards, so the folded line names them via tradeItemName.
    renderPanel({ show: "sent", recent: [offer({ status: "accepted", resolvedAt: "2026-08-17T11:00:00Z" })] }); // prettier-ignore
    const receipt = screen.getByRole("article");
    expect(within(receipt).getByText("Standard Alice Ace for Gold Bob Blitz")).toBeInTheDocument();
    expect(within(receipt).queryByText("1 card for 1 card")).not.toBeInTheDocument();
  });

  /** Bob asked for Alice's card, unless it is the other way round. */
  const settled = (status: TradeOfferView["status"], over: Partial<TradeOfferView> = {}) =>
    offer({ status, resolvedAt: "2026-08-17T11:00:00Z", ...over });
  const openReceipt = async (o: TradeOfferView) => {
    renderPanel({ show: "sent", recent: [o] });
    const line = screen.getByRole("article").textContent;
    await userEvent.click(screen.getByRole("button", { expanded: false }));
    const sides = screen.getAllByRole("region").map((el) => ({
      label: el.getAttribute("aria-label"),
      heading: within(el).getByRole("heading").textContent,
      cards: el.textContent,
    }));
    return { line, sides };
  };

  it("says given and got about a trade that went through", async () => {
    const { sides } = await openReceipt(settled("accepted"));
    expect(sides.map((s) => [s.label, s.heading])).toEqual([
      ["You gave", "You gave"],
      ["You got", "You got"],
    ]);
    expect(sides[0].cards).toContain("Alice Ace");
    expect(sides[1].cards).toContain("Bob Blitz");
    expect(screen.queryByText(/No cards changed hands/)).not.toBeInTheDocument();
  });

  it.each(["declined", "cancelled", "voided"] as const)(
    "says what was offered and asked for on one that was %s, and that nothing moved",
    async (status) => {
      const { line, sides } = await openReceipt(settled(status));
      expect(line).toContain(
        "Offered Gold Bob Blitz, requested Standard Alice Ace. No cards changed hands.",
      );
      expect(sides.map((s) => [s.label, s.heading])).toEqual([
        ["Offered", "Offered"],
        ["Requested", "Requested"],
      ]);
      expect(sides[0].cards).toContain("Bob Blitz");
      expect(sides[1].cards).toContain("Alice Ace");
      expect(screen.queryByText(/^you (gave|got|give|get)$/i)).not.toBeInTheDocument();
    },
  );

  it("puts your own cards under Offered when the offer was yours", async () => {
    const { line, sides } = await openReceipt(settled("declined", { proposerId: ME, recipientId: THEM })); // prettier-ignore
    expect(line).toContain("Offered Gold Bob Blitz, requested Standard Alice Ace.");
    expect(sides[0].label).toBe("Offered");
    expect(sides[0].cards).toContain("Bob Blitz");
  });

  const withArt = (mine: boolean) => {
    const card = { ...theirSecret(mine), artUrl: "https://example.test/gary-art.webp" };
    return settled("declined", { proposerGives: [card as never] });
  };

  it("keeps a card that never reached you face down", async () => {
    const { sides } = await openReceipt(withArt(false));
    expect(sides[0].cards).toContain("Gary The Grill");
    expect(document.body.innerHTML).not.toContain("gary-art");
    expect(screen.queryByText("Pets")).not.toBeInTheDocument();
  });

  it("shows the art of one you do have, which is how the test above would notice it", async () => {
    await openReceipt(withArt(true));
    expect(document.body.innerHTML).toContain("gary-art");
  });

  it("still names a card you got and have sold since", async () => {
    // Its item goes with the copy, so the receipt used to say that nothing had come.
    const sold = settled("accepted", {
      proposerGives: [],
      gone: { proposerGave: [{ kind: "secret", name: "Gary The Grill" }], recipientGave: [] },
    });
    const { line, sides } = await openReceipt(sold);
    expect(line).toContain("Standard Alice Ace for Gary The Grill");
    expect(sides[1].label).toBe("You got");
    expect(sides[1].cards).toContain("Gary The Grill");
    expect(sides[1].cards).toContain("That copy is no longer around, and its finish is not on record."); // prettier-ignore
    expect(sides[1].cards).not.toMatch(/nothing/i);
  });

  it("counts a sold card with the ones that are still there", async () => {
    const { line, sides } = await openReceipt(
      settled("accepted", {
        gone: { proposerGave: [{ kind: "roster", name: "Dana" }], recipientGave: [] },
      }),
    );
    expect(line).toContain("1 card for 2 cards");
    expect(sides[1].cards).toContain("Bob Blitz");
    expect(sides[1].cards).toContain("Dana");
  });

  it("does not call an offer that came to nothing empty because a card is gone", async () => {
    const { line, sides } = await openReceipt(settled("declined", { proposerGives: [] }));
    expect(line).toContain(
      "Offered: card details unavailable. Requested: Standard Alice Ace. No cards changed hands.",
    );
    expect(sides[0].cards).toContain("Card details unavailable");
  });

  it.each([
    ["accepted", "Card details unavailable. The trade went through."],
    ["cancelled", "Card details unavailable. No cards changed hands."],
  ] as const)("says it once with both sides gone, and how a %s one ended", (status, line) => {
    renderPanel({
      show: "sent",
      recent: [settled(status, { proposerGives: [], recipientGives: [] })],
    });
    expect(screen.getByText(line)).toBeInTheDocument();
  });

  it("still has nothing on it that answers an offer", () => {
    // What the old assertion was really claiming. A receipt is not a control
    // panel: it has exactly one button now, and that button only opens it.
    renderPanel({ show: "sent", recent: [offer({ status: "declined", resolvedAt: "2026-08-17T11:00:00Z" })] }); // prettier-ignore
    const receipt = screen.getByRole("article");
    const [only, ...rest] = within(receipt).getAllByRole("button");
    expect(rest).toHaveLength(0);
    // Anchored, because the one button there IS wears the status chip in its
    // accessible name: "Bob Blitz … Declined" contains the word decline.
    expect(only).toHaveAttribute("aria-expanded");
    expect(within(receipt).queryByRole("button", { name: /^(accept|decline|take it back)$/i })).not.toBeInTheDocument(); // prettier-ignore
  });

  it("opens onto the cards, and says so on the control that opened it", async () => {
    renderPanel({ show: "sent", recent: [offer({ status: "accepted", resolvedAt: "2026-08-17T11:00:00Z" })] }); // prettier-ignore
    await userEvent.click(screen.getByRole("button", { expanded: false }));
    expect(screen.getByRole("button", { expanded: true })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "You got" })).toBeInTheDocument();
  });

  it("stays reachable as a heading, which a button's contents are not", () => {
    // A heading wrapping a control, since a button's children are presentational and would leave
    // the rotor.
    renderPanel({ show: "sent", recent: [offer({ status: "accepted", resolvedAt: "2026-08-17T11:00:00Z" })] }); // prettier-ignore
    expect(screen.getByRole("heading", { name: /Bob Blitz/ })).toBeInTheDocument();
  });

  it("does not fold an offer that is still waiting on somebody", () => {
    // The cards ARE the live offer. Folding one would hide the thing the person
    // is being asked about.
    renderPanel();
    expect(screen.queryByRole("button", { expanded: false })).not.toBeInTheDocument();
    expect(screen.getByLabelText("You get")).toBeInTheDocument();
  });
});

/** The app does not describe unheld cards; trades name a secret so offers can be judged, and stop
 * there. */
describe("a secret you do not hold", () => {
  it("keeps its set to itself on a face-down tile", () => {
    // The server sends `collection`; the tile withholds it, since "Pets" would reveal a gap in your
    // shelf.
    renderPanel({ inbox: [offer({ proposerGives: [theirSecret(false)] })] });
    expect(screen.queryByText("Pets")).not.toBeInTheDocument();
  });

  it("prints the set once the card is one you already have", () => {
    // An owner loses nothing, which proves the test above is about concealment, not a missing chip.
    renderPanel({ inbox: [offer({ proposerGives: [theirSecret(true)] })] });
    expect(screen.getByText("Pets")).toBeInTheDocument();
  });
});
