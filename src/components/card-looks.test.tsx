// "2 copies" is the way to look at each of them, from every place a card is read about, for as long
// as they have both. It is never the way into a trade, and it never guesses.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ViewerCard } from "./card-viewer";
import { HeldCardViewer } from "./held-card-viewer";
import { rosterViewerCard, secretViewerCard } from "./viewer-cards";
import { rarityStyle } from "@/lib/card-rarity";
import type { Edition } from "@/lib/card-edition";
import type { OwnedSecret } from "@/lib/secret-cards";
import type { SecretTier } from "@/lib/secret-rarity";
import { makeParticipant } from "@/test/fixtures";
import { createQueryWrapper } from "@/test/query";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => vi.fn(),
}));
vi.mock("@/hooks/use-back-step", () => import("@/test/back-step"));
const member = vi.hoisted(() => ({ current: null as { participantId: string } | null }));
vi.mock("@/lib/member-token", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMemberSession: () => member.current,
}));
const spares = vi.hoisted(() => ({
  asked: vi.fn(),
  data: undefined as { ownedRoster: { eventParticipantId: string; edition: string }[] } | undefined,
}));
vi.mock("@/hooks/use-trades", () => ({
  useTradeSpares: (id: string | null | undefined) => {
    spares.asked(id);
    return { data: id ? spares.data : undefined };
  },
}));

const owned = (levels: SecretTier[] | undefined, over: Partial<OwnedSecret> = {}): OwnedSecret => ({
  id: "gary",
  name: "Gary The Grill",
  flavour: null,
  foil: "rosette",
  borderFx: "none",
  collection: "pets",
  artUrl: null,
  backUrl: null,
  tier: levels?.at(-1) ?? "mythic",
  firstPulledOn: "2026-07-28",
  count: levels?.length ?? 2,
  levels,
  ownerCount: 3,
  ...over,
});
const drawn = (card: OwnedSecret) => secretViewerCard(card, { eventBack: null, completed: false });

const ALICE = makeParticipant({ id: "alice", participant: { id: "p", name: "Alice Ace", nickname: null } }); // prettier-ignore
const alice = (count: number, edition: Edition): ViewerCard =>
  rosterViewerCard({
    ep: ALICE as never,
    bundle: null,
    art: undefined,
    eventBack: null,
    rarity: rarityStyle("podium"),
    held: { count, edition },
  });

function open(cards: ViewerCard[], mine: OwnedSecret[] = [], index = 0) {
  const view = (now: ViewerCard[], held: OwnedSecret[]) => (
    <HeldCardViewer cards={now} index={index} mine={held} onStep={vi.fn()} onClose={vi.fn()} />
  );
  const { rerender } = render(view(cards, mine), { wrapper: createQueryWrapper().wrapper });
  return (now: ViewerCard[], held: OwnedSecret[]) => rerender(view(now, held));
}
const line = () => screen.queryByRole("button", { name: /^View (both|all|your)/ });
const facts = () => screen.getByRole("region", { name: "About the card" });

beforeEach(() => {
  member.current = { participantId: "me" };
  spares.data = undefined;
  spares.asked.mockClear();
});

describe("a card somebody has at two levels", () => {
  const BOTH = owned(["rare", "mythic"]);

  it("is looked at in both, over its details and with nothing to do in there but look", async () => {
    open([drawn(BOTH)], [BOTH]);
    await userEvent.click(
      screen.getByRole("button", { name: /^View both · Rare and Mythic ?2 copies$/ }),
    );
    // The one that was up first, and then the other.
    const looks = screen.getByRole("dialog", { name: "Gary The Grill, Mythic" });
    await userEvent.click(
      within(looks).getByRole("button", { name: "Next: Gary The Grill, Rare" }),
    );
    expect(looks).toHaveAccessibleName("Gary The Grill, Rare");
    expect(looks).toHaveTextContent("Rare, 2 of 2");
    for (const name of [/trade/i, /showcase/i, /favorites/i, /note/i, /^View/])
      expect(within(looks).queryByRole("button", { name })).toBeNull();
    await userEvent.click(within(looks).getByText("Print details"));
    expect(looks).toHaveTextContent("Yours1 of your 2 copies");
    expect(looks).toHaveTextContent("Oldest copy pulled28 JulNot always the one shown here.");
    // The card's own details are where they were, and the way back is the line that led here.
    expect(screen.getAllByRole("dialog")).toHaveLength(2);
    await userEvent.click(within(looks).getByRole("button", { name: "Back" }));
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Gary The Grill");
    expect(line()).toHaveFocus();
  });

  it("closes the looks and not the card on Escape", async () => {
    open([drawn(BOTH)], [BOTH]);
    await userEvent.click(line()!);
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Gary The Grill");
  });

  it("does not count them twice", () => {
    open([drawn(BOTH)], [BOTH]);
    expect(screen.getAllByText("2 copies")).toHaveLength(1);
    expect(screen.queryByText("Yours")).toBeNull();
  });

  it("does not offer the way to a pair that is lined up already", () => {
    const pair = (["mythic", "rare"] as const).map((tier) => drawn({ ...BOTH, tier }));
    open(pair, [BOTH]);
    expect(line()).toBeNull();
    expect(facts()).toHaveTextContent("2 copiesRare and Mythic");
  });

  it("is a plain count while the two answers are not of the same moment", () => {
    // Up with two, and the one it was held twice at has gone since.
    open([drawn(BOTH)], [{ ...BOTH, tier: "rare", count: 1, levels: ["rare"] }]);
    expect(line()).toBeNull();
    expect(facts()).toHaveTextContent("2 copies");
    expect(facts()).not.toHaveTextContent("Both");
  });

  it("puts the looks away when there are none left to look at", async () => {
    const redraw = open([drawn(BOTH)], [BOTH]);
    await userEvent.click(line()!);
    const one = owned(["mythic"]);
    redraw([drawn(one)], [one]);
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Gary The Grill");
    expect(line()).toBeNull();
  });
});

it.each([
  [["rare"], "Rare", undefined],
  [["rare", "rare"], "2 copiesBoth Rare", undefined],
  [["rare", "rare", "rare"], "3 copiesAll Rare", undefined],
  [["common", "rare", "rare"], "3 copies", /^View both · Common and Rare ?3 copies$/],
  [
    ["common", "rare", "mythic", "mythic"],
    "4 copies",
    /^View all three · Common, Rare and Mythic ?4 copies$/,
  ],
  // An older server, which only had the count.
  [undefined, "2 copies", undefined],
] as const)("says of %j what is known, and no more", (levels, says, button) => {
  const card = owned(levels && [...levels]);
  open([drawn(card)], [card]);
  expect(facts()).toHaveTextContent(says);
  if (button) expect(screen.getByRole("button", { name: button })).toBeInTheDocument();
  else expect(line()).toBeNull();
  if (levels?.length === 1) expect(facts()).not.toHaveTextContent("copies");
});

describe("a copy off a pack that has left", () => {
  const dealt = (count: number, now: "gone" | "checking") => ({
    ...drawn(owned(undefined, { tier: "common", count })),
    place: "pack:2026-07-28:1",
    now,
  });

  it("stays what it was, with a way of its own to the one they have", async () => {
    const mine = owned(["rare"]);
    open([dealt(1, "gone")], [mine]);
    expect(facts()).toHaveTextContent("No longer in your Vault");
    expect(facts()).toHaveTextContent("Common");
    await userEvent.click(
      screen.getByRole("button", { name: /^View your Rare ?You have 1 copy$/ }),
    );
    expect(screen.getByRole("dialog", { name: "Gary The Grill, Rare" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(facts()).toHaveTextContent("Common");
  });

  it("names all of those they have", () => {
    const mine = owned(["rare", "mythic"]);
    open([dealt(2, "gone")], [mine]);
    const name = /^View yours · Rare and Mythic ?You have 2 copies$/;
    expect(screen.getByRole("button", { name })).toBeInTheDocument();
  });

  it("has none where they have no other, or nobody can say yet", () => {
    const redraw = open([dealt(0, "gone")], []);
    expect(line()).toBeNull();
    redraw([dealt(0, "checking")], []);
    expect(line()).toBeNull();
  });
});

describe("a player's card in two finishes", () => {
  const copies = (...editions: Edition[]) => ({
    ownedRoster: [
      { eventParticipantId: "bob", edition: "gold" },
      ...editions.map((edition) => ({ eventParticipantId: "alice", edition })),
    ],
  });

  it("is looked at in both of them", async () => {
    spares.data = copies("standard", "silver");
    open([alice(2, "silver")]);
    const name = /^View both · Standard and Silver ?2 copies$/;
    await userEvent.click(screen.getByRole("button", { name }));
    const looks = screen.getByRole("dialog", { name: "Alice Ace, Silver" });
    await userEvent.click(within(looks).getByRole("button", { name: "Next: Alice Ace, Standard" }));
    await userEvent.click(within(looks).getByText("Print details"));
    expect(looks).toHaveTextContent("Print finishStandard");
    expect(looks).toHaveTextContent("Yours1 of your 2 copies");
  });

  it("is a plain count until all of them are known", () => {
    const redraw = open([alice(2, "silver")]);
    expect(facts()).toHaveTextContent("2 copies");
    expect(line()).toBeNull();
    // One answer older than the other: a copy landed in between.
    spares.data = copies("silver");
    redraw([alice(2, "silver")], []);
    expect(line()).toBeNull();
  });

  it("asks for nothing on a guest's phone, or over the only one they have", () => {
    open([alice(1, "silver")]);
    member.current = null;
    open([alice(2, "silver")]);
    expect(spares.asked.mock.calls.flat().filter(Boolean)).toEqual([]);
  });
});
