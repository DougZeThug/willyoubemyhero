// Building an offer, with no router or server fn on purpose: `onSend` and `onClose` are props. The
// QueryClient only serves the set-chip label; anything more is a dependency too many.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { nth } from "@/lib/utils";
import { TradeBuilder } from "./trade-builder";
import { stagedRoster } from "@/lib/trade-staging";
import { rarityStyle } from "@/lib/card-rarity";
import type { RosterSpare, SecretSpare, TradeItemView, TradeSpares } from "@/lib/trades";
import { bigCollection } from "@/test/big-collection";
import { createQueryWrapper } from "@/test/query";
import { finishSheetExit } from "@/test/sheet";

// A provider for the set list the tiles read (shared, unasserted); Query components cannot render
// bare.
const { wrapper } = createQueryWrapper();

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

// HoloCard is a 3D tilt rig over an image pipeline; the tiles only need to be
// findable by name. Same stub market-panel.test.tsx installs.
vi.mock("./holo-card", () => ({
  HoloCard: ({ name }: { name: string }) => <div>{name}</div>,
  FLIP_CURVE: "linear",
  FLIP_EDGE_AT: 0.384,
}));

const SPARES = vi.hoisted(() => ({
  current: {} as Record<string, TradeSpares | undefined>,
  failed: false,
  refetch: vi.fn(),
}));
vi.mock("@/hooks/use-trades", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-trades")>()),
  useTradeSpares: (participantId: string | null) => ({
    data: SPARES.failed || !participantId ? undefined : SPARES.current[participantId],
    isPending: false,
    isFetching: false,
    isError: SPARES.failed,
    refetch: SPARES.refetch,
  }),
}));

const ME = "p-me";
const THEM = "p-them";
const OTHER = "p-other";

/** What one person has to trade: these and nothing else, each beside the copy they keep. */
const only = (...held: TradeSpares["roster"]): TradeSpares => ({
  participantId: THEM,
  roster: held.flatMap((r) => [{ ...r, copyId: `kept-${r.copyId}`, edition: "gold" }, r]),
  secrets: [],
  blocked: [],
  ownedRoster: [],
});

const opener = (side: "give" | "want") => (side === "give" ? /add your cards/iu : /ask for/iu);

function required<T>(value: T | null | undefined) {
  if (value == null) throw new Error("Expected a trade fixture or rendered element");
  return value;
}

const roster = (over: Partial<RosterSpare> = {}): RosterSpare => ({
  copyId: "copy-1",
  eventParticipantId: "ep-alice",
  edition: "standard",
  viewerOwns: true,
  assertedBy: "server",
  ...over,
});

const secret = (over: Partial<SecretSpare> = {}): SecretSpare => ({
  pullId: "pull-1",
  name: "Gary The Grill",
  artUrl: null,
  tier: "epic",
  collection: "pets",
  lastCopy: false,
  viewerOwns: true,
  ...over,
});

/** Dave's only copy, which the picker greys rather than hides. */
const BLOCKED: TradeSpares["blocked"][number] = {
  item: { kind: "roster", copyId: "blocked-1", eventParticipantId: "ep-dave", edition: "standard" },
  reason: "only-copy",
};

const NAMES: Record<string, string> = {
  [THEM]: "Bob Blitz",
  [OTHER]: "Carol Crush",
  "ep-alice": "Alice Ace",
  "ep-bob": "Bob Blitz",
  "ep-carol": "Carol Crush",
  "ep-dave": "Dave Dnf",
  "ep-erin": "Erin Edge",
};

function renderBuilder(over: Partial<React.ComponentProps<typeof TradeBuilder>> = {}) {
  const props: React.ComponentProps<typeof TradeBuilder> = {
    me: ME,
    counterparties: [
      { id: THEM, name: "Bob Blitz" },
      { id: OTHER, name: "Carol Crush" },
    ],
    partners: "ready",
    onRetryPartners: vi.fn(),
    nameOf: (id) => NAMES[id] ?? "Someone",
    lookup: (id) => ({ name: NAMES[id] ?? "—", frontUrl: null, rarity: rarityStyle("base") }),
    backUrl: null,
    heldOf: () => 2,
    gainOf: () => null,
    knownAs: () => [],
    outOfSeason: false,
    offline: false,
    sending: false,
    intent: null,
    onSend: vi.fn().mockResolvedValue("offer-1"),
    onClose: vi.fn(),
    ...over,
  };
  return { props, ...render(<TradeBuilder {...props} />, { wrapper }) };
}

/** Who → trays, which every test past the first step has to walk. */
async function pickPartner(name = "Bob Blitz") {
  await userEvent.click(screen.getByRole("button", { name: new RegExp(name) }));
  await userEvent.click(screen.getByRole("button", { name: "Next" }));
}

/** Who → trays → review, with one card staged each way. */
async function toReview(give: RegExp, want = /Bob Blitz/) {
  await pickPartner();
  await stage("give", give);
  await stage("want", want);
  await userEvent.click(screen.getByRole("button", { name: "Review" }));
}

beforeEach(() => {
  // The picker is a vaul Drawer, which claims the pointer on press. jsdom has no
  // pointer capture at all — the same stubs vault-sort-sheet.test.tsx installs.
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();

  SPARES.failed = false;
  SPARES.current = {
    [ME]: {
      participantId: ME,
      // Two copies of one card in different finishes: the thing per-copy trading
      // exists for, and why the picker shows two tiles rather than a count.
      roster: [
        roster({ copyId: "mine-plat", edition: "platinum" }),
        roster({ copyId: "mine-std", edition: "standard" }),
      ],
      secrets: [secret({ pullId: "mine-secret", lastCopy: true })],
      blocked: [BLOCKED],
      ownedRoster: [],
    },
    [THEM]: {
      participantId: THEM,
      // Five, so the four-a-side cap is actually reachable. A card is only ever on this list
      // beside the copy that has to stay, and the list has both.
      roster: ["ep-bob", "ep-carol", "ep-dave", "ep-erin", "ep-alice"].flatMap((ep, i) => [
        roster({ copyId: `theirs-${"abcde"[i]}`, eventParticipantId: ep }),
        roster({ copyId: `kept-${"abcde"[i]}`, eventParticipantId: ep }),
      ]),
      secrets: [],
      blocked: [],
      ownedRoster: [],
    },
    [OTHER]: { participantId: OTHER, roster: [], secrets: [], blocked: [], ownedRoster: [] },
  };
});

afterEach(() => {
  delete (HTMLElement.prototype as Partial<HTMLElement>).hasPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).releasePointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  vi.clearAllMocks();
});

describe("who", () => {
  it("lists everyone reachable as a row that says how much they have", () => {
    // A wrapping row of identical pills told you nothing about who had what.
    renderBuilder();
    // Ten copies to choose from, and five of them always stay with Bob.
    expect(screen.getByRole("button", { name: "Bob Blitz, 5 to trade" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Carol Crush, nothing to trade" }),
    ).toBeInTheDocument();
  });

  it("will not move on until somebody is picked, says why, and says which row is chosen out loud", async () => {
    renderBuilder();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    expect(screen.getByText("Pick who to trade with.")).toBeInTheDocument();

    // Not only in colour.
    const bob = screen.getByRole("button", { name: /Bob Blitz/ });
    expect(bob).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(bob);
    expect(bob).toHaveAttribute("aria-pressed", "true");
  });

  it("says so when there is nobody to trade with", () => {
    renderBuilder({ counterparties: [] });
    expect(screen.getByText(/nobody else has claimed/i)).toBeInTheDocument();
  });

  it("closes rather than stepping back, from the first step", async () => {
    const { props } = renderBuilder();
    await userEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(props.onClose).toHaveBeenCalledOnce();
  });
});

describe("give and get", () => {
  it("says what their copy would add, from the picker to the last look, and nothing of yours", async () => {
    const gainOf = vi.fn(() => ({ best: true, owned: "Silver" }));
    renderBuilder({ gainOf });
    const look = async (side: "give" | "want") => {
      const from = within(tray(side === "give" ? "You give" : "You get"));
      await userEvent.click(from.getByRole("button", { name: opener(side) }));
      return within(openPicker());
    };
    const done = async () => {
      await userEvent.click(within(openPicker()).getByRole("button", { name: /^done$/i }));
      await sheetGone();
    };
    await pickPartner();
    expect((await look("give")).queryByText(/You own/)).not.toBeInTheDocument();
    await done();
    await stage("give", /Alice Ace/);

    const [bob] = (await look("want")).getAllByRole("button", { name: /Bob Blitz.*New best.*You own Silver/u }); // prettier-ignore
    await userEvent.click(bob);
    await done();
    const said = () => within(tray("You get")).getByText("New best").parentElement;
    expect(said()).toHaveTextContent("New bestYou own Silver");
    expect(within(tray("You give")).queryByText(/You own/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(said()).toBeInTheDocument();
    expect(within(tray("You give")).queryByText(/You own/)).not.toBeInTheDocument();
    // Next to what is going out, because a copy that leaves is nothing to compare with.
    expect(gainOf).toHaveBeenLastCalledWith(
      expect.objectContaining({ eventParticipantId: "ep-bob" }),
      [expect.objectContaining({ eventParticipantId: "ep-alice" })],
    );
  });

  it("walks who → trays → review, and back again", async () => {
    renderBuilder();
    expect(screen.getByRole("heading", { name: /who are you trading with/i })).toBeInTheDocument();

    await pickPartner();
    expect(screen.getByRole("heading", { name: /what is on the table/i })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "You give" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "You get" })).toBeInTheDocument();

    await stage("give", /Alice Ace/);
    await stage("want", /Bob Blitz/);
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.getByRole("heading", { name: /does this look right/i })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /back/i }));
    expect(screen.getByRole("heading", { name: /what is on the table/i })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /back/i }));
    expect(screen.getByRole("heading", { name: /who are you trading with/i })).toBeInTheDocument();
  });

  it("stages a card out of the picker, shows it in the tray, and takes it back off", async () => {
    renderBuilder();
    await pickPartner();
    expect(tray("You give")).toHaveTextContent("0 / 4");
    await stage("give", /Alice Ace/);
    expect(tray("You give")).toHaveTextContent("1 / 4");

    await userEvent.click(
      within(tray("You give")).getByRole("button", { name: /remove alice ace/i }),
    );
    expect(tray("You give")).toHaveTextContent("0 / 4");
  });

  it("refuses a fifth card a side and says that is the limit", async () => {
    renderBuilder();
    await pickPartner();
    await userEvent.click(within(tray("You get")).getByRole("button", { name: /ask for/i }));
    const picker = screen.getByRole("dialog");
    for (const who of ["Bob Blitz", "Carol Crush", "Dave Dnf", "Erin Edge", "Alice Ace"]) {
      const [first] = within(picker).getAllByRole("button", { name: new RegExp(who) });
      await userEvent.click(first);
    }
    expect(toast).toHaveBeenCalledWith("4 cards a side is the limit");
    // And the fifth is not pressed, so the cap is a refusal rather than a toast
    // over a staged card.
    expect(within(picker).getAllByRole("button", { name: /Alice Ace/ })[0]).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(picker).toHaveTextContent("4 / 4 chosen");
  });

  it("will not reach review until both sides have a card", async () => {
    renderBuilder();
    await pickPartner();
    expect(screen.getByRole("button", { name: "Review" })).toBeDisabled();
    expect(screen.getByText("Add at least one of your cards.")).toBeInTheDocument();

    await stage("give", /Alice Ace/);
    expect(screen.getByRole("button", { name: "Review" })).toBeDisabled();
    expect(screen.getByText("Ask for at least one of theirs.")).toBeInTheDocument();

    await stage("want", /Bob Blitz/);
    expect(screen.getByRole("button", { name: "Review" })).toBeEnabled();
  });

  it("clears both trays when the partner changes, because their cards were half the offer", async () => {
    renderBuilder();
    await pickPartner();
    await stage("give", /Alice Ace/);
    expect(tray("You give")).toHaveTextContent("1 / 4");

    await userEvent.click(screen.getByRole("button", { name: /back/i }));
    await userEvent.click(screen.getByRole("button", { name: /Carol Crush/ }));
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(tray("You give")).toHaveTextContent("0 / 4");
  });

  it("says an empty side is the season rather than a broken screen", async () => {
    // B-33: "No spares to trade." on a full collection reads as a bug. And the
    // reason lives on the TRAY, not behind a drawer nobody has opened.
    renderBuilder({ outOfSeason: true, counterparties: [{ id: OTHER, name: "Carol Crush" }] });
    SPARES.current[ME] = {
      participantId: ME,
      roster: [],
      secrets: [],
      blocked: [],
      ownedRoster: [],
    };
    await pickPartner("Carol Crush");
    expect(screen.getAllByText("Trading opens with the next combine.")).toHaveLength(2);
    expect(screen.queryByText("No spares to trade.")).not.toBeInTheDocument();
  });
});

describe("when the spares cannot be read", () => {
  it("says the count is unknown rather than showing an ellipsis for ever", () => {
    // getTradeSpares is a member-guarded read with retry off, so an expired
    // token lands here rather than resolving a moment later.
    SPARES.failed = true;
    renderBuilder();
    const row = screen.getByRole("button", { name: "Bob Blitz, couldn’t check, tap to try again" });
    // Picks them and asks again, and a second tap only asks.
    fireEvent.click(row);
    fireEvent.click(row);
    expect(SPARES.refetch).toHaveBeenCalledTimes(2);
    expect(row).toHaveAttribute("aria-pressed", "true");
  });

  it("does not say nobody can trade before the list of who can has been read", async () => {
    const { rerender, props } = renderBuilder({ counterparties: [], partners: "loading" });
    expect(screen.getByText("Finding out who can trade…")).toBeInTheDocument();
    rerender(<TradeBuilder {...props} partners="failed" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't read who can trade just now.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(props.onRetryPartners).toHaveBeenCalledOnce();
    expect(screen.queryByText(/nobody else has claimed/i)).not.toBeInTheDocument();
    rerender(<TradeBuilder {...props} partners="ready" />);
    expect(screen.getByText(/nobody else has claimed/i)).toBeInTheDocument();
  });

  it("keeps a list it has while a newer one can't be had", () => {
    renderBuilder({ partners: "failed" });
    expect(screen.getByRole("button", { name: /^Bob Blitz/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not report a failed read as an empty collection, and offers a way back out of it", async () => {
    // "No spares to trade." would be a claim about somebody's cards that the
    // app has no basis for — and it takes the add button away with it.
    SPARES.failed = true;
    renderBuilder();
    await pickPartner();
    expect(screen.queryByText("No spares to trade.")).not.toBeInTheDocument();
    expect(screen.getAllByText(/couldn't count the spares/i).length).toBeGreaterThan(0);

    // Retries are off and focus refetch needs leaving the app, so the person gets a Try again.
    await userEvent.click(within(tray("You give")).getByRole("button", { name: /try again/i }));
    expect(SPARES.refetch).toHaveBeenCalled();
  });
});

describe("what cannot be traded", () => {
  it("greys a blocked card with its reason and offers nothing to press", async () => {
    // A card that simply vanishes from the picker reads as data loss, which is
    // what people actually report.
    renderBuilder();
    await pickPartner();
    await userEvent.click(
      within(tray("You give")).getByRole("button", { name: /add your cards/i }),
    );
    const picker = screen.getByRole("dialog");

    expect(within(picker).getByText("Can't be traded")).toBeInTheDocument();
    expect(within(picker).getByText("only copy")).toBeInTheDocument();
    // Dave is the blocked card and appears nowhere as a control.
    expect(within(picker).queryByRole("button", { name: /Dave Dnf/ })).not.toBeInTheDocument();

    await userEvent.click(within(picker).getAllByText("Dave Dnf")[0]);
    expect(picker).toHaveTextContent("0 / 4 chosen");
  });

  it("still opens the picker for somebody whose every card is blocked", async () => {
    // The greyed row IS the answer to "where is my card?". A tray that counted
    // only stakeable cards would hide the button that leads to it.
    SPARES.current[ME] = {
      participantId: ME,
      roster: [],
      secrets: [],
      blocked: [BLOCKED],
      ownedRoster: [],
    };
    renderBuilder();
    await pickPartner();
    expect(screen.queryByText("No spares to trade.")).not.toBeInTheDocument();
    await userEvent.click(
      within(tray("You give")).getByRole("button", { name: /add your cards/i }),
    );
    expect(within(openPicker()).getByText("only copy")).toBeInTheDocument();
  });
});

// The builder used to take both, Review said "2 → 0 held", and the database sent the offer back.
describe("of a player's card one always stays", () => {
  /** Every copy of one card on one side, out of the picker. */
  async function all(side: "give" | "want", card: RegExp) {
    const label = side === "give" ? "You give" : "You get";
    await userEvent.click(within(tray(label)).getByRole("button", { name: opener(side) }));
    const picker = within(openPicker());
    for (const copy of picker.getAllByRole("button", { name: card })) await userEvent.click(copy);
    return picker;
  }
  const done = async () => {
    await userEvent.click(within(openPicker()).getByRole("button", { name: /^done$/i }));
    await sheetGone();
  };

  it("says to keep one before Review, and lets either finish be the one that goes", async () => {
    const { props } = renderBuilder();
    await pickPartner();
    await stage("want", /Bob Blitz/);
    const mine = await all("give", /Alice Ace/);
    expect(mine.getByRole("status")).toHaveTextContent("Keep one copy of Alice Ace.");
    await done();
    expect(screen.getByRole("button", { name: "Review" })).toBeDisabled();
    expect(screen.getByText("Keep one copy of Alice Ace.")).toBeInTheDocument();

    // Both were picked on the way from one finish to the other.
    await stage("give", /Alice Ace.*Platinum/);
    expect(screen.queryByText(/Keep one copy/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    await send();
    expect(nth(vi.mocked(props.onSend).mock.calls, 0)[0].give.map((s) => s.payload)).toEqual([
      { kind: "roster", cardCopyId: "mine-std" },
    ]);
  });

  it("holds their side to it as well, whatever they would get back", async () => {
    SPARES.current[THEM] = only(roster({ copyId: "their-alice" }));
    renderBuilder();
    await pickPartner();
    await stage("give", /Alice Ace/);
    const theirs = await all("want", /Alice Ace/);
    expect(theirs.getByRole("status")).toHaveTextContent(
      "Bob Blitz has to keep one copy of Alice Ace.",
    );
    await done();
    expect(screen.getByRole("button", { name: "Review" })).toBeDisabled();
  });

  it("stops an offer on Review when another trade has left one copy", async () => {
    const { rerender, props } = renderBuilder();
    await toReview(/Alice Ace/);
    SPARES.current[ME] = {
      ...required(SPARES.current[ME]),
      roster: [],
      blocked: [
        { item: { kind: "roster", copyId: "mine-plat", eventParticipantId: "ep-alice", edition: "platinum" }, reason: "only-copy" }, // prettier-ignore
      ],
    };
    rerender(<TradeBuilder {...props} />);
    expect(screen.getByText("Keep one copy of Alice Ace.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /send offer/i })).toBeDisabled();
  });
});

describe("review", () => {
  it("warns about what the whole deal leaves behind, on both sides, and once", async () => {
    // Both of my two Garys: neither is a last copy by itself.
    required(SPARES.current[ME]).secrets = [
      secret({ pullId: "g1", cardId: "gary", tier: "epic" }),
      secret({ pullId: "g2", cardId: "gary", tier: "rare" }),
    ];
    required(SPARES.current[THEM]).secrets = [
      secret({ pullId: "d1", cardId: "duke", name: "Duke", lastCopy: true }),
    ];
    renderBuilder();
    await pickPartner();
    await stage("give", /Gary The Grill.*Epic/);
    await stage("want", /Duke/);
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.queryByText(/you will have no copy/i)).not.toBeInTheDocument();
    expect(screen.getByText(/bob blitz will have no copy/i)).toHaveTextContent(
      "Bob Blitz will have no copy of Duke left.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await stage("give", /Gary The Grill.*Rare/);
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.getAllByText(/you will have no copy/i)).toHaveLength(1);
  });

  it("says it as the last of them is chosen, and on the tray, and still lets it go", async () => {
    // The audit's two copies of one print, at two levels, with last copies left out of the list.
    SPARES.current[ME] = {
      ...required(SPARES.current[ME]),
      roster: [],
      secrets: [
        secret({ pullId: "g1", cardId: "gary", tier: "epic" }),
        secret({ pullId: "g2", cardId: "gary", tier: "rare" }),
      ],
    };
    const { props } = renderBuilder();
    await pickPartner();
    await userEvent.click(within(tray("You give")).getByRole("button", { name: opener("give") }));
    const mine = within(openPicker());
    const says = mine.getByRole("status");
    expect(mine.getAllByText("2 copies")).toHaveLength(2);
    await userEvent.click(mine.getByRole("button", { name: /Epic/ }));
    expect(mine.getAllByText("2 → 1 held")).toHaveLength(2);
    expect(says).toBeEmptyDOMElement();
    await userEvent.click(mine.getByRole("button", { name: /Rare/u }));
    expect(mine.getAllByText("2 → 0 held")).toHaveLength(2);
    expect(says).toHaveTextContent("You will have no copy of Gary The Grill left.");
    // Under the list and not over it, so the cards stay where the thumb is.
    expect(says.compareDocumentPosition(mine.getByRole("button", { name: /Rare/u }))).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
    await userEvent.click(mine.getByRole("button", { name: /^done$/i }));
    await sheetGone();

    expect(within(tray("You give")).getAllByText("2 → 0 held")).toHaveLength(2);
    expect(tray("You give")).toHaveTextContent("You will have no copy of Gary The Grill left.");
    await stage("want", /Bob Blitz/);
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    await send();
    expect(nth(vi.mocked(props.onSend).mock.calls, 0)[0].give).toHaveLength(2);
  });

  it("goes by what comes back too, before Review as well as on it", async () => {
    // My only Gary for hers, at another level.
    required(SPARES.current[ME]).secrets = [
      secret({ pullId: "g1", cardId: "gary", lastCopy: true }),
    ];
    required(SPARES.current[THEM]).secrets = [
      secret({ pullId: "t1", cardId: "gary", tier: "rare" }),
    ];
    renderBuilder({ heldOf: () => 1 });
    await pickPartner();
    await stage("give", /Gary The Grill/);
    expect(tray("You give")).toHaveTextContent("1 → 0 held");
    expect(tray("You give")).toHaveTextContent(/no copy of Gary The Grill left/);
    await stage("want", /Gary The Grill/);
    expect(tray("You give")).toHaveTextContent("1 → 1 held");
    expect(tray("You give")).not.toHaveTextContent(/no copy of/);
  });

  it("still knows a copy picked before another trade said which print it is", async () => {
    // Bob keeps his other Gary. By name there would be two prints on the table, and none left.
    const theirs = ["t1", "t2"].map((pullId) => secret({ pullId, lastCopy: false, viewerOwns: false })); // prettier-ignore
    required(SPARES.current[THEM]).secrets = theirs;
    const { rerender, props } = renderBuilder();
    await pickPartner();
    await stage("give", /Gary The Grill/);
    await stage("want", /Gary The Grill/);
    SPARES.current[THEM] = {
      ...required(SPARES.current[THEM]),
      secrets: theirs.map((s) => ({ ...s, cardId: "gary", viewerOwns: true })),
    };
    rerender(<TradeBuilder {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.queryByText(/bob blitz will have no copy/i)).not.toBeInTheDocument();
  });

  it("reads the deal back as one line, says a last copy in words, and sends the RPC's payloads", async () => {
    const { props } = renderBuilder();
    await toReview(/Gary The Grill/);

    // The whole line, not three separate texts: what this step exists for is
    // that the deal reads as one sentence rather than as two piles of cards.
    const summary = screen.getByText(/with Bob Blitz\./).closest("p");
    expect(summary).toHaveTextContent("Gary The Grill for 1 card, with Bob Blitz.");
    expect(screen.getByText(/you will have no copy of/i)).toHaveTextContent(
      "You will have no copy of Gary The Grill left.",
    );
    // And who gets to know, before it is sent: the two of them now, everybody afterwards.
    expect(screen.getByText(/trade feed/)).toHaveTextContent(
      "Only you and Bob Blitz can see this offer. If it is accepted, the trade is public: the whole league can see both your names and “Gary The Grill for 1 card” in its event’s trade feed.",
    );

    await send();
    expect(props.onSend).toHaveBeenCalledOnce();
    const sent = vi.mocked(props.onSend).mock.calls[0][0];
    expect(sent.recipientId).toBe(THEM);
    expect(sent.give.map((s) => s.payload)).toEqual([
      { kind: "secret", secretPullId: "mine-secret" },
    ]);
    expect(sent.want.map((s) => s.payload)).toEqual([{ kind: "roster", cardCopyId: "theirs-a" }]);
  });

  it("stays open when the send fails, so nothing built is lost", async () => {
    const { props } = renderBuilder({ onSend: vi.fn().mockResolvedValue(null) });
    await toReview(/Alice Ace/);
    await send();

    expect(props.onSend).toHaveBeenCalledOnce();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: /does this look right/i })).toBeInTheDocument();
  });

  it("takes the focus to its question, and never a second tap for a yes", async () => {
    const { props } = renderBuilder();
    await toReview(/Alice Ace/);
    expect(screen.getByRole("heading", { name: /does this look right/i })).toHaveFocus();
    // Send stands where Review stood. The rest of a double tap, or a key still held down.
    for (let i = 0; i < 3; i++) await userEvent.click(screen.getByRole("button", { name: /send offer/i })); // prettier-ignore
    await userEvent.keyboard("{Enter}{Enter} ");
    expect(props.onSend).not.toHaveBeenCalled();
  });

  it("sends once, however fast it is pressed", async () => {
    const { props } = renderBuilder({ onSend: vi.fn(() => new Promise<string>(() => undefined)) });
    await toReview(/Alice Ace/);
    const button = screen.getByRole("button", { name: /send offer/i });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    fireEvent.click(button);
    expect(props.onSend).toHaveBeenCalledOnce();
  });

  it("goes quiet offline, with the reason on the screen", async () => {
    renderBuilder({ offline: true });
    await toReview(/Alice Ace/);
    expect(screen.getByRole("button", { name: /send offer/i })).toBeDisabled();
    expect(screen.getByText(/you are offline/i)).toBeInTheDocument();
  });
});

// Somebody who has been at it since October, on both sides of the table.
describe("finding a card among a hundred", () => {
  const { spares, secrets } = bigCollection(119, ME);
  /** Three of Bob's special cards: one I hold, and two I never did, which came without their set. */
  const theirSecrets = [
    secret({
      pullId: "t-held",
      cardId: nth(secrets, 4).id,
      name: nth(secrets, 4).name,
      tier: "rare",
    }),
    secret({ pullId: "t-new", name: "Loose Leaf", collection: null, viewerOwns: false }),
    secret({ pullId: "t-only", name: "The Gazebo", collection: null, viewerOwns: false, lastCopy: true }), // prettier-ignore
  ];
  const people = (item: TradeItemView) =>
    item.kind === "secret" ? (secrets.find((c) => c.id === item.cardId)?.people ?? []) : [];

  beforeEach(() => {
    SPARES.current[ME] = spares;
    required(SPARES.current[THEM]).secrets = theirSecrets;
  });

  const open = async (side: "give" | "want") => {
    await userEvent.click(
      within(tray(side === "give" ? "You give" : "You get")).getByRole("button", {
        name: opener(side),
      }),
    );
    return within(openPicker());
  };
  const done = async () => {
    await userEvent.click(within(openPicker()).getByRole("button", { name: /^done$/i }));
    await sheetGone();
  };
  /** jsdom lays nothing out, so it is told where somebody scrolled to. */
  // The one around the cards. The sheet has one of its own around everything, for large letters.
  const scroller = () =>
    required(openPicker().querySelector<HTMLElement>(".overflow-y-auto .overflow-y-auto"));
  const cards = (sheet: Awaited<ReturnType<typeof open>>) => sheet.queryAllByRole("listitem");

  it("opens your side on what is spare, and lets the only copies in when asked", async () => {
    renderBuilder();
    await pickPartner();
    const mine = await open("give");
    // Four pairs, each pair together. It was 105 tiles, and 18 greyed ones after them.
    expect(cards(mine)).toHaveLength(8);
    expect(mine.getAllByText("2 copies")).toHaveLength(8);
    expect(mine.queryByText("Last copy")).toBeNull();
    const last = mine.getByRole("button", { name: /include last copies/i });
    expect(last).toHaveAttribute("aria-pressed", "false");
    expect(last).toHaveTextContent("97");
    await userEvent.click(last);
    expect(cards(mine)).toHaveLength(105 + 18);
    // The spares are still the first of them.
    expect(within(nth(cards(mine), 7)).queryByText("Last copy")).toBeNull();
    expect(within(nth(cards(mine), 8)).getByText("Last copy")).toBeInTheDocument();
  });

  it("finds a person, and says which of the answers is a last copy", async () => {
    renderBuilder({ knownAs: people });
    await pickPartner();
    const mine = await open("give");
    const pair = nth(secrets, 38);
    await userEvent.type(mine.getByRole("searchbox"), `${pair.name} ${nth(pair.people ?? [], 0)}`);
    expect(cards(mine)).toHaveLength(2);
    await userEvent.clear(mine.getByRole("searchbox"));
    await userEvent.type(mine.getByRole("searchbox"), nth(secrets, 0).name);
    expect(mine.getByText("No spare goes by that.")).toBeInTheDocument();
    await userEvent.click(mine.getByRole("button", { name: /include last copies/i }));
    expect(within(nth(cards(mine), 0)).getByText("Last copy")).toBeInTheDocument();
  });

  it("answers for a card that can't go, by name", async () => {
    SPARES.current[ME] = { ...spares, blocked: [BLOCKED] };
    renderBuilder();
    await pickPartner();
    const mine = await open("give");
    await userEvent.type(mine.getByRole("searchbox"), "dave");
    expect(mine.getByText("Nothing you can trade goes by that.")).toBeInTheDocument();
    expect(mine.getByText("only copy")).toBeInTheDocument();
  });

  it("narrows their side to what your Vault doesn't have, and tells no more than it shows", async () => {
    // Asked about a card without an id, the real thing knows nothing. So does this one.
    const knownAs = vi.fn(people);
    renderBuilder({ knownAs });
    await pickPartner();
    const theirs = await open("want");
    expect(cards(theirs)).toHaveLength(13);
    await userEvent.click(theirs.getByRole("button", { name: /missing from my vault/i }));
    expect(cards(theirs)).toHaveLength(2);
    expect(theirs.getAllByText("Not yours yet")).toHaveLength(2);
    await userEvent.type(theirs.getByRole("searchbox"), "gaz");
    expect(cards(theirs)).toHaveLength(1);
    const asked = knownAs.mock.calls.map(([item]) => item);
    expect(asked.some((i) => i.kind === "secret" && i.name === "The Gazebo")).toBe(true);
    for (const item of asked) {
      if (item.viewerOwns === false) expect(item).toMatchObject({ cardId: undefined, collection: null }); // prettier-ignore
    }
  });

  it("keeps the search, the choice and the place through sides, Done and Back", async () => {
    renderBuilder();
    await pickPartner();
    let mine = await open("give");
    await userEvent.click(mine.getByRole("button", { name: /include last copies/i }));
    fireEvent.scroll(scroller(), { target: { scrollTop: 840 } });
    await userEvent.click(within(nth(cards(mine), 20)).getByRole("button"));
    // A search begins at its own top, and clearing it goes back to where the list was.
    await userEvent.type(mine.getByRole("searchbox"), "wren");
    expect(scroller().scrollTop).toBe(0);
    await userEvent.click(mine.getByRole("button", { name: "Clear the search" }));
    expect(scroller().scrollTop).toBe(840);
    await done();

    const theirs = await open("want");
    expect(scroller().scrollTop).toBe(0);
    await userEvent.type(theirs.getByRole("searchbox"), "bob");
    await userEvent.click(within(nth(cards(theirs), 0)).getByRole("button"));
    await done();
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    await userEvent.click(screen.getByRole("button", { name: "Back" }));

    mine = await open("give");
    expect(scroller().scrollTop).toBe(840);
    expect(within(nth(cards(mine), 20)).getByRole("button")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(openPicker()).toHaveTextContent("1 / 4 chosen");
    await done();
    expect((await open("want")).getByRole("searchbox")).toHaveValue("bob");
  });

  it("forgets their list with them, and keeps yours", async () => {
    SPARES.current[OTHER] = { ...required(SPARES.current[THEM]), participantId: OTHER };
    renderBuilder();
    await pickPartner();
    await userEvent.type((await open("give")).getByRole("searchbox"), "wren");
    await done();
    await userEvent.type((await open("want")).getByRole("searchbox"), "bob");
    await done();
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await pickPartner("Carol Crush");
    expect((await open("want")).getByRole("searchbox")).toHaveValue("");
    await done();
    expect((await open("give")).getByRole("searchbox")).toHaveValue("wren");
  });

  it("keeps two prints of one name apart, down to the copy that is sent", async () => {
    // The same name and the same set. Only the id says that they are two.
    const twin = (cardId: string, tier: SecretSpare["tier"], over: Partial<SecretSpare> = {}) =>
      secret({ pullId: `${cardId}-${tier}`, cardId, name: "Doppel Ganger", tier, ...over });
    SPARES.current[ME] = {
      ...spares,
      secrets: [twin("one", "epic"), twin("one", "rare"), twin("two", "epic", { lastCopy: true })],
    };
    const { props } = renderBuilder({
      heldOf: (item) => (item.kind === "secret" && item.cardId === "one" ? 2 : 1),
    });
    await pickPartner();
    const mine = await open("give");
    // One card with two copies to choose from, and not three copies of one.
    expect(cards(mine)).toHaveLength(2);
    await userEvent.click(mine.getByRole("button", { name: /include last copies/i }));
    await userEvent.click(within(nth(cards(mine), 2)).getByRole("button", { name: /Last copy/u }));
    await userEvent.click(within(nth(cards(mine), 1)).getByRole("button", { name: /Rare/u }));
    await done();
    await stage("want", /Bob Blitz/);
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    const [first, second] = within(tray("You give")).getAllByRole("listitem");
    expect(first).toHaveTextContent(/Epic.*Last copy.*1 → 0 held/u);
    expect(second).toHaveTextContent(/Rare.*2 → 1 held/u);
    await send();
    expect(nth(vi.mocked(props.onSend).mock.calls, 0)[0].give.map((s) => s.payload)).toEqual([
      { kind: "secret", secretPullId: "two-epic" },
      { kind: "secret", secretPullId: "one-rare" },
    ]);
  });

  it("asks by the card and not by its name what one of theirs would be to you", async () => {
    const twin = (cardId: string) => secret({ pullId: `t-${cardId}`, cardId, name: "Doppel Ganger" }); // prettier-ignore
    SPARES.current[THEM] = { ...required(SPARES.current[THEM]), roster: [], secrets: [twin("one"), twin("two")] }; // prettier-ignore
    renderBuilder({
      gainOf: (item) =>
        item.kind === "secret" && item.cardId === "two" ? { best: true, owned: "Rare" } : null,
    });
    await pickPartner();
    const theirs = await open("want");
    const better = theirs.getAllByRole("button", { name: /New best, You own Rare/ });
    expect(better).toHaveLength(1);
    // Two of them over their pictures: what you have, and what this one is.
    expect(better[0]).toHaveTextContent("Rare → ");
    expect(theirs.getAllByText(/→/u)).toHaveLength(1);
  });

  it("keeps a card in the list to its name, its level and what is at stake", async () => {
    const set = { collection: "wags" };
    SPARES.current[THEM] = {
      ...required(SPARES.current[THEM]),
      roster: [],
      secrets: [
        secret({ pullId: "t-1", cardId: "one", name: "Kit Cobble", tier: "epic", lastCopy: true, viewerOwns: true, ...set }), // prettier-ignore
        secret({ pullId: "t-2", cardId: "two", name: "Wren Cobble", tier: "rare", viewerOwns: true, ...set }), // prettier-ignore
        secret({ pullId: "t-3", cardId: "two", name: "Wren Cobble", tier: "rare", viewerOwns: true, ...set }), // prettier-ignore
      ],
    };
    renderBuilder({ gainOf: () => ({ best: false, owned: "Epic" }) });
    await pickPartner();
    const theirs = await open("want");
    const [first] = theirs.getAllByRole("button", { name: /Kit Cobble/ });
    const said = first.textContent;
    expect(said).toMatch(/Kit CobbleEpicTheir last copy$/);
    // Everything that is left out there is still told to somebody who hears the list.
    expect(first).toHaveAccessibleName("Kit Cobble, WAGs, Epic, Level 3 of 5, You own Epic, Their last copy"); // prettier-ignore
  });

  it("tells two cards of one name apart by their set, and only those", async () => {
    SPARES.current[THEM] = {
      ...required(SPARES.current[THEM]),
      roster: [],
      secrets: [
        secret({ pullId: "t-1", cardId: "one", name: "Kit Cobble", collection: "wags", viewerOwns: true }), // prettier-ignore
        secret({ pullId: "t-2", cardId: "two", name: "Kit Cobble", collection: "pets", viewerOwns: true }), // prettier-ignore
        secret({ pullId: "t-3", cardId: "three", name: "Bean Ashby", collection: "pets", viewerOwns: true }), // prettier-ignore
        // Which of their sets it is in is not for somebody who never held it.
        secret({ pullId: "t-4", cardId: "four", name: "Kit Cobble", collection: "pets", viewerOwns: false }), // prettier-ignore
      ],
    };
    renderBuilder();
    await pickPartner();
    const shown = cards(await open("want")).map((card) => card.textContent);
    expect(shown.filter((text) => /WAGs/.test(text))).toHaveLength(1);
    expect(shown.filter((text) => /Pets/.test(text))).toHaveLength(1);
    expect(shown.find((text) => /Bean Ashby/.test(text))).not.toMatch(/Pets/);
    expect(shown.find((text) => /Not yours yet/.test(text))).not.toMatch(/Pets/);
    const unseen = within(openPicker()).getByRole("button", { name: /Not yours yet/ });
    expect(unseen).not.toHaveAccessibleName(/Pets/);
  });

  describe("a list of nothing but only copies", () => {
    const SAID = "Each of these is their only copy.";
    const lone = (n: number, over: Partial<SecretSpare> = {}) =>
      secret({ pullId: `lone-${n}`, cardId: `c-${n}`, name: `Lone Card ${n}`, lastCopy: true, viewerOwns: n % 2 === 0, ...over }); // prettier-ignore
    const theirs = (...list: SecretSpare[]) => {
      SPARES.current[THEM] = { ...required(SPARES.current[THEM]), roster: [], secrets: list };
    };
    const twelve = Array.from({ length: 12 }, (_, n) => lone(n));
    /** The marks somebody sees, and the cards that are called one to somebody who hears them. */
    const marks = (sheet: Awaited<ReturnType<typeof open>>) =>
      sheet.queryAllByText(/^(Their l|L)ast copy$/).filter((mark) => mark.style.opacity !== "0")
        .length;
    const called = (sheet: Awaited<ReturnType<typeof open>>) =>
      sheet.queryAllByRole("button", { name: /last copy/i }).length;
    const look = async () => {
      const view = renderBuilder();
      await pickPartner();
      return { ...view, sheet: await open("want") };
    };

    it("says it once beside the search, and on a card again when that is chosen", async () => {
      theirs(...twelve);
      const { sheet } = await look();
      expect(sheet.getAllByText(SAID)).toHaveLength(1);
      // Not among the cards, where it would be gone after the first of them.
      expect(scroller()).not.toContainElement(sheet.getByText(SAID));
      expect(marks(sheet)).toBe(0);
      expect(called(sheet)).toBe(12);
      await userEvent.click(within(nth(cards(sheet), 3)).getByRole("button"));
      expect(marks(sheet)).toBe(1);
      expect(within(nth(cards(sheet), 3)).getByText("Their last copy")).toBeVisible();
      await userEvent.click(within(nth(cards(sheet), 3)).getByRole("button"));
      expect(marks(sheet)).toBe(0);
      await userEvent.click(within(nth(cards(sheet), 3)).getByRole("button"));
      await done();
      // On the table it stands by itself, and the question before it goes asks as it did.
      expect(tray("You get")).toHaveTextContent("Last copy");
      expect(screen.queryByText(SAID)).toBeNull();
    });

    it("goes on saying it while the list is narrowed, and not over an empty one", async () => {
      theirs(...twelve);
      const { sheet } = await look();
      await userEvent.click(sheet.getByRole("button", { name: /missing from my vault/i }));
      expect(cards(sheet)).toHaveLength(6);
      expect(sheet.getByText(SAID)).toBeInTheDocument();
      await userEvent.type(sheet.getByRole("searchbox"), "Card 11");
      expect(cards(sheet)).toHaveLength(1);
      expect(sheet.getByText(SAID)).toBeInTheDocument();
      expect([marks(sheet), called(sheet)]).toEqual([0, 1]);
      await userEvent.type(sheet.getByRole("searchbox"), "x");
      expect(sheet.getByText("None of these cards goes by that.")).toBeInTheDocument();
      expect(sheet.queryByText(SAID)).toBeNull();
    });

    it("shows what the filter hides, and keeps everything else as it was", async () => {
      // Twelve, and only one of them missing here.
      theirs(...Array.from({ length: 12 }, (_, i) => lone(i, { viewerOwns: i !== 5 })));
      const { sheet } = await look();
      await userEvent.click(within(nth(cards(sheet), 2)).getByRole("button"));
      const filter = () => sheet.getByRole("button", { name: /missing from my vault/i });
      await userEvent.click(filter());
      expect(cards(sheet)).toHaveLength(1);

      // A name nobody has is a name nobody has, whatever the filter.
      await userEvent.type(sheet.getByRole("searchbox"), "Crad");
      expect(sheet.getByText("None of these cards goes by that.")).toBeInTheDocument();
      expect(sheet.queryByRole("button", { name: "Show matches" })).toBeNull();

      await userEvent.clear(sheet.getByRole("searchbox"));
      await userEvent.type(sheet.getByRole("searchbox"), "Card 11");
      expect(sheet.getByText("You already own every match.")).toBeInTheDocument();
      await userEvent.click(sheet.getByRole("button", { name: "Show matches" }));
      expect(cards(sheet)).toHaveLength(1);
      expect(sheet.getByRole("searchbox")).toHaveValue("Card 11");
      expect(filter()).toHaveAttribute("aria-pressed", "false");
      expect(filter()).toHaveFocus();
      expect(sheet.getByText(/^1 \/ /)).toBeInTheDocument();
    });

    it("does not call a match owned while nobody has said so", async () => {
      theirs(...Array.from({ length: 12 }, (_, i) => lone(i, { viewerOwns: i === 5 ? false : undefined }))); // prettier-ignore
      const { sheet } = await look();
      await userEvent.click(sheet.getByRole("button", { name: /missing from my vault/i }));
      await userEvent.type(sheet.getByRole("searchbox"), "Card 11");
      expect(sheet.getByText("This filter hides the matches.")).toBeInTheDocument();
    });

    it("lets go of the filter once nothing is missing any more", async () => {
      const held = (missing?: number) =>
        theirs(...Array.from({ length: 12 }, (_, i) => lone(i, { viewerOwns: i !== missing })));
      held(5);
      const { sheet, rerender, props } = await look();
      await userEvent.click(sheet.getByRole("button", { name: /missing from my vault/i }));
      expect(cards(sheet)).toHaveLength(1);
      held();
      rerender(<TradeBuilder {...props} />);
      expect(cards(sheet)).toHaveLength(12);
      // For good: the next card they get that is missing here does not shut the others out.
      held(7);
      rerender(<TradeBuilder {...props} />);
      expect(cards(sheet)).toHaveLength(12);
      expect(sheet.getByRole("button", { name: /missing from my vault/i })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    });

    it("leaves it to each card where some are held twice, whatever the list is narrowed to", async () => {
      theirs(...twelve, lone(12, { lastCopy: false }), lone(12, { pullId: "lone-12b", lastCopy: false })); // prettier-ignore
      const { sheet } = await look();
      expect(sheet.queryByText(SAID)).toBeNull();
      expect(marks(sheet)).toBe(12);
      await userEvent.type(sheet.getByRole("searchbox"), "Card 11");
      expect(cards(sheet)).toHaveLength(1);
      expect(sheet.queryByText(SAID)).toBeNull();
      expect(marks(sheet)).toBe(1);
    });

    it("has nothing to say over one card alone", async () => {
      theirs(lone(1));
      const { sheet } = await look();
      expect(sheet.queryByText(SAID)).toBeNull();
      expect(marks(sheet)).toBe(1);
    });

    it("goes by the list as it is now", async () => {
      theirs(...twelve);
      const { sheet, rerender, props } = await look();
      theirs(...twelve, secret({ pullId: "lone-3b", cardId: "c-3", name: "Lone Card 3" }));
      rerender(<TradeBuilder {...props} />);
      expect(sheet.queryByText(SAID)).toBeNull();
      expect(marks(sheet)).toBe(12);
      theirs(...twelve.slice(0, 4));
      rerender(<TradeBuilder {...props} />);
      expect(sheet.getByText(SAID)).toBeInTheDocument();
      expect(marks(sheet)).toBe(0);
      // All of them went elsewhere in the meantime.
      theirs();
      rerender(<TradeBuilder {...props} />);
      expect(sheet.getByText("No spares to trade.")).toBeInTheDocument();
      expect(sheet.queryByText(SAID)).toBeNull();
    });

    it("says nothing of the kind over your own", async () => {
      SPARES.current[ME] = { ...required(SPARES.current[ME]), roster: [], secrets: twelve };
      renderBuilder();
      await pickPartner();
      const mine = await open("give");
      expect(mine.queryByText(SAID)).toBeNull();
      expect(marks(mine)).toBe(12);
    });
  });
});

const ASK = { side: "want", kind: "roster", eventParticipantId: "ep-alice" } as const;

describe("arriving from a card", () => {
  it("stages the plainest copy of the card somebody tapped, once a partner is picked", async () => {
    renderBuilder({ intent: { side: "give", kind: "roster", eventParticipantId: "ep-alice" } });
    expect(screen.getByText(/offering your spare Standard Alice Ace/i)).toBeInTheDocument();

    await pickPartner();
    // The standard copy, not the platinum: you asked for the card, not the metal.
    expect(
      within(tray("You give")).getByRole("button", { name: /remove alice ace/i }),
    ).toBeInTheDocument();
    expect(tray("You give")).toHaveTextContent("1 / 4");
  });

  it("stages the one copy somebody came with, and says when that one can't go", async () => {
    const intent = { side: "give", kind: "roster", eventParticipantId: "ep-alice" } as const;
    const mine = required(SPARES.current[ME]);
    SPARES.current[ME] = { ...mine, ownedRoster: mine.roster };
    const view = renderBuilder({ intent: { ...intent, copyId: "mine-plat" }, heldOf: () => 2 });
    // By its finish, since they hold a plainer one as well.
    expect(
      screen.getByText("Offering your Platinum Alice Ace — pick who to send it to."),
    ).toBeInTheDocument();
    await pickPartner();
    expect(tray("You give")).toHaveTextContent("Platinum");
    expect(tray("You give")).toHaveTextContent(/2 → 1 held\s*You keep Standard/u);
    view.unmount();

    renderBuilder({ intent: { ...intent, copyId: "sold-since" } });
    const gone = "That copy of Alice Ace can’t be offered any more.";
    expect(screen.getByText(gone)).toBeInTheDocument();
    await pickPartner();
    expect(screen.getByText(gone)).toBeInTheDocument();
    expect(tray("You give")).toHaveTextContent("0 / 4");
  });

  it("has the print beside the sentence, and none where there is nothing of theirs to show", () => {
    const give = { side: "give", kind: "roster", eventParticipantId: "ep-alice" } as const;
    const gary = { side: "give", kind: "secret", secretCardId: "", name: "Gary The Grill" } as const; // prettier-ignore
    const mine = required(SPARES.current[ME]);
    SPARES.current[ME] = { ...mine, secrets: mine.secrets.map((s) => ({ ...s, artUrl: "/gary.webp" })) }; // prettier-ignore
    const lookup = (id: string) => ({ name: required(NAMES[id]), frontUrl: `/${id}.webp`, rarity: rarityStyle("base") }); // prettier-ignore
    for (const [intent, art] of [
      [gary, "/gary.webp"],
      [give, "/ep-alice.webp"],
      [{ ...give, copyId: "sold-since" }, null],
      [ASK, null],
    ] as const) {
      const { unmount } = renderBuilder({ intent, lookup });
      const beside = required(screen.getByText(/^(Offer|Asking|That copy)/u).parentElement);
      // Nothing for whoever goes by ear: the sentence says all of it.
      const print = beside.querySelector("img[alt='']");
      expect(print?.getAttribute("src") ?? null, JSON.stringify(intent)).toBe(art);
      unmount();
    }
  });

  it("has the frame with the letters in it for a print without a picture", () => {
    renderBuilder({ intent: { side: "give", kind: "roster", eventParticipantId: "ep-alice" } });
    const beside = required(screen.getByText(/^Offer/u).parentElement);
    expect(beside.querySelector("img")).toBeNull();
    expect(beside.querySelector("[aria-hidden]")).toHaveTextContent("AA");
  });

  it("never calls somebody's only copy a spare", async () => {
    renderBuilder({
      intent: { side: "give", kind: "secret", secretCardId: "", name: "Gary The Grill" },
    });
    expect(screen.getByText("Offer Epic Gary The Grill · Your last copy")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /^Bob Blitz/ }));
    expect(
      screen.getByText("Offering Epic Gary The Grill to Bob Blitz · Your last copy"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/spare Gary/)).toBeNull();
  });

  it("claims neither a spare nor a last copy before the answer is in", () => {
    SPARES.current[ME] = undefined;
    renderBuilder({ intent: { side: "give", kind: "roster", eventParticipantId: "ep-alice" } });
    expect(screen.getByText("Offering Alice Ace — pick who to send it to.")).toBeInTheDocument();
  });

  it("puts it on the table again for the next person asked", async () => {
    SPARES.current[THEM] = only(roster({ copyId: "their-alice", viewerOwns: false }));
    SPARES.current[OTHER] = only(roster({ copyId: "her-alice", viewerOwns: false }));
    renderBuilder({ intent: ASK });
    await userEvent.click(screen.getByRole("button", { name: /^Bob Blitz/ }));
    expect(screen.getByText("Asking Bob Blitz for Alice Ace.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /^Carol Crush/ }));
    expect(screen.getByText("Asking Carol Crush for Alice Ace.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(tray("You get")).toHaveTextContent("1 / 4");
    expect(
      within(tray("You get")).getByRole("button", { name: /remove alice ace/i }),
    ).toBeInTheDocument();
  });

  it("does not take a read that failed for a no, and finds the card once it is read", async () => {
    SPARES.failed = true;
    const { rerender, props } = renderBuilder({ intent: ASK });
    await userEvent.click(screen.getByRole("button", { name: /^Bob Blitz/ }));
    expect(screen.queryByText(/has no spare/i)).not.toBeInTheDocument();
    expect(
      screen.getByText("Couldn't check whether Bob Blitz has a spare Alice Ace."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    // Once by picking somebody whose cards could not be read, and once by the button.
    expect(SPARES.refetch).toHaveBeenCalledTimes(2);

    SPARES.failed = false;
    SPARES.current[THEM] = only(roster({ copyId: "their-alice", viewerOwns: false }));
    rerender(<TradeBuilder {...props} />);
    expect(screen.getByText("Asking Bob Blitz for Alice Ace.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /try again/i })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(tray("You get")).toHaveTextContent("1 / 4");
  });

  it("still says no after a retry that says no", async () => {
    SPARES.failed = true;
    const { rerender, props } = renderBuilder({ intent: ASK });
    await userEvent.click(screen.getByRole("button", { name: /^Bob Blitz/ }));
    SPARES.failed = false;
    SPARES.current[THEM] = only(roster({ eventParticipantId: "ep-erin" }));
    rerender(<TradeBuilder {...props} />);
    expect(screen.getByText("Bob Blitz has no spare Alice Ace.")).toBeInTheDocument();
  });

  describe("who has it", () => {
    const rows = () =>
      within(screen.getByRole("group", { name: "Who to trade with" }))
        .getAllByRole("button")
        .map((row) => row.getAttribute("aria-label"));

    it("names the card beside whoever has a spare of it, and only there", () => {
      SPARES.current[THEM] = only(roster({ eventParticipantId: "ep-erin" }));
      SPARES.current[OTHER] = only(
        roster({ viewerOwns: false }),
        roster({ copyId: "x", eventParticipantId: "ep-dave" }),
      );
      renderBuilder({ intent: ASK });
      expect(rows()).toEqual([
        "Bob Blitz, 1 to trade, no Alice Ace",
        "Carol Crush, Has Alice Ace, 2 to trade",
      ]);
    });

    it("says nothing about it until the answer is in, and keeps the order when it is", () => {
      SPARES.current[THEM] = undefined;
      SPARES.current[OTHER] = undefined;
      const { rerender, props } = renderBuilder({ intent: ASK });
      expect(rows()).toEqual(["Bob Blitz", "Carol Crush"]);
      SPARES.current[OTHER] = only(roster({ viewerOwns: false }));
      rerender(<TradeBuilder {...props} />);
      expect(rows()).toEqual(["Bob Blitz", "Carol Crush, Has Alice Ace, 1 to trade"]);
    });

    it("claims nothing out of a read that failed", () => {
      SPARES.failed = true;
      renderBuilder({ intent: ASK });
      const unread = "couldn’t check, tap to try again";
      expect(rows()).toEqual([`Bob Blitz, ${unread}`, `Carol Crush, ${unread}`]);
    });

    it("stays out of it for somebody offering a card, or here for nothing in particular", () => {
      SPARES.current[THEM] = only(roster({ viewerOwns: false }));
      renderBuilder({ intent: { ...ASK, side: "give" } });
      expect(rows()[0]).toBe("Bob Blitz, 1 to trade");
    });
  });

  it("says so when the person picked has no spare of it", async () => {
    renderBuilder({ intent: { side: "want", kind: "roster", eventParticipantId: "ep-nobody" } });
    await userEvent.click(screen.getByRole("button", { name: /Bob Blitz/ }));
    expect(screen.getByText(/Bob Blitz has no spare/i)).toBeInTheDocument();
  });
});

describe("getting out", () => {
  it("closes on Escape", async () => {
    const { props } = renderBuilder();
    await userEvent.keyboard("{Escape}");
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("leaves the builder alone when Escape lands on the picker", async () => {
    // Escape over an open drawer means "shut the drawer", not "throw the offer
    // away". Same deference card-viewer.tsx gives its own menu.
    const { props } = renderBuilder();
    await pickPartner();
    await userEvent.click(
      within(tray("You give")).getByRole("button", { name: /add your cards/i }),
    );
    await userEvent.keyboard("{Escape}");
    expect(props.onClose).not.toHaveBeenCalled();
  });
});

/** The tray section, by the accessible name the offer card shares with it. */
function tray(label: string): HTMLElement {
  return screen.getByRole("region", { name: label });
}

/** Open a tray's picker, tap one card, close it again. */
async function stage(side: "give" | "want", card: RegExp) {
  const label = side === "give" ? "You give" : "You get";
  await userEvent.click(within(tray(label)).getByRole("button", { name: opener(side) }));
  const picker = openPicker();
  // The first match, not the only one: two copies of one card are two tiles
  // named the same thing, which is the whole point of per-copy trading.
  await userEvent.click(within(picker).getAllByRole("button", { name: card })[0]);
  await userEvent.click(within(picker).getByRole("button", { name: /^done$/i }));
  await sheetGone();
}

/** Press Send, once it answers. */
async function send() {
  const button = screen.getByRole("button", { name: /send offer/i });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
}

/** The sheet on screen: `at(-1)`, since vaul keeps a closed node until an animation event jsdom
 * never fires. */
function openPicker(): HTMLElement {
  const sheets = screen.getAllByRole("dialog");
  return sheets[sheets.length - 1];
}

/** vaul locks the body while a sheet is up, so wait for the unmount timer before touching the
 * builder. */
async function sheetGone() {
  await waitFor(() => expect(document.body.style.pointerEvents).not.toBe("none"));
  // The sheet's own exit animation, which jsdom never plays: until it ends the
  // closed sheet keeps the rest of the page aria-hidden.
  finishSheetExit();
}

describe("matches in the existing builder", () => {
  function suggested() {
    const seed = {
      key: "opaque",
      scope: "session",
      recipientId: THEM,
      give: [stagedRoster(required(SPARES.current[ME]).roster[1])],
      want: [stagedRoster(required(SPARES.current[THEM]).roster[0])],
    };
    const checkMatch = vi.fn().mockResolvedValue([]);
    return { seed, checkMatch, ...renderBuilder({ seed, checkMatch }) };
  }
  it("requires fresh terms and an explicit Send even with both trays filled", async () => {
    const { seed, checkMatch, props } = suggested();
    expect(screen.getByText("What is on the table?")).toBeVisible();
    const review = screen.getByRole("button", { name: "Review" });
    checkMatch.mockResolvedValueOnce(null);
    fireEvent.click(review);
    expect(await screen.findByRole("alert")).toHaveTextContent("This trade changed");
    expect(screen.queryByRole("button", { name: "Send offer" })).toBeNull();
    fireEvent.click(review);
    const send = await screen.findByRole("button", { name: "Send offer" });
    expect(props.onSend).not.toHaveBeenCalled();
    await waitFor(() => expect(send).toBeEnabled(), { timeout: 3000 });
    fireEvent.click(send);
    expect(props.onSend).toHaveBeenCalledWith(
      expect.objectContaining({
        match: seed,
        reviewed: ["proposer:roster:mine-std:standard", "recipient:roster:theirs-a:standard"],
      }),
    );
  });
  it("keeps an edited tray through a confirmed miss and reviews the replacement key before retry", async () => {
    const { seed, checkMatch, props, rerender } = suggested();
    await stage("want", /Carol Crush/u);
    const replacement = { ...seed, key: "retry" };
    rerender(<TradeBuilder {...props} seed={replacement} />);
    expect(tray("You get")).toHaveTextContent("Carol Crush");
    expect(props.onSend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    const sendButton = await screen.findByRole("button", { name: "Send offer" });
    expect(checkMatch).toHaveBeenCalledWith(
      replacement,
      seed.give,
      expect.arrayContaining(seed.want),
    );
    await waitFor(() => expect(sendButton).toBeEnabled(), { timeout: 3000 });
    fireEvent.click(sendButton);
    expect(props.onSend).toHaveBeenCalledWith(
      expect.objectContaining({
        match: replacement,
        reviewed: [
          "proposer:roster:mine-std:standard",
          "recipient:roster:theirs-a:standard",
          "recipient:roster:theirs-b:standard",
        ],
      }),
    );
  });
  it("uses the server’s last-copy flags for same-name concealed edits on Review and Send", async () => {
    required(SPARES.current[THEM]).secrets = [
      secret({ pullId: "twin-a", tier: "epic" }),
      secret({ pullId: "twin-b", tier: "rare" }),
      secret({ pullId: "other", tier: "legendary" }),
    ];
    const { props, checkMatch } = suggested();
    await stage("want", /Gary The Grill.*Epic/u);
    await stage("want", /Gary The Grill.*Rare/u);
    checkMatch.mockResolvedValueOnce(["twin-a", "twin-b"]);
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(await screen.findByText(/bob blitz will have no copy/iu)).toBeVisible();
    await send();
    expect(props.onSend).toHaveBeenCalledWith(
      expect.objectContaining({
        reviewed: expect.arrayContaining([
          "recipient:secret:twin-a:epic:last",
          "recipient:secret:twin-b:rare:last",
        ]),
      }),
    );
  });
  it("discards a late preflight after leaving the trays", async () => {
    const { checkMatch, props } = suggested();
    let finish!: (valid: string[]) => void;
    const pending = new Promise<string[]>((resolve) => {
      finish = resolve;
    });
    checkMatch.mockReturnValue(pending);
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    finish([]);
    await waitFor(() => expect(screen.getByRole("button", { name: "Next" })).toBeVisible());
    expect(screen.queryByRole("button", { name: "Send offer" })).toBeNull();
    expect(props.onSend).not.toHaveBeenCalled();
  });
});
