// The way from a card somebody holds to another of theirs that belongs with it, and back. Which
// ones belong is also-held.test.ts; here it is the line, what it opens, and what it keeps quiet.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HeldCardViewer } from "./held-card-viewer";
import { rosterViewerCard, secretViewerCard } from "./viewer-cards";
import type { ViewerCard } from "./card-viewer";
import { rarityStyle } from "@/lib/card-rarity";
import type { OwnedSecret } from "@/lib/secret-cards";
import { makeParticipant } from "@/test/fixtures";
import { createQueryWrapper } from "@/test/query";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => vi.fn(),
}));
vi.mock("@/hooks/use-back-step", () => import("@/test/back-step"));
vi.mock("@/hooks/use-trades", () => ({ useTradeSpares: () => ({ data: undefined }) }));
const reads = vi.hoisted(() => ({ back: vi.fn() }));
vi.mock("@/hooks/use-active-event", () => ({ useActiveEvent: () => ({ data: { id: "event" } }) }));
vi.mock("@/hooks/use-photo-urls", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useEventCardBack: (id: string) => {
    reads.back(id);
    return { data: undefined };
  },
}));
vi.mock("@/hooks/use-collection-trophies", () => ({
  useCollectionTrophies: () => ({ data: undefined }),
}));

const owned = (id: string, name: string, over: Partial<OwnedSecret> = {}): OwnedSecret => ({
  id,
  name,
  flavour: null,
  foil: "rosette",
  borderFx: "none",
  collection: "pets",
  artUrl: null,
  backUrl: null,
  tier: "rare",
  firstPulledOn: "2026-07-28",
  count: 1,
  ownerCount: 3,
  ...over,
});
const TEAM = owned("team", "Loose Change", { aliases: ["Bean Ashby", "Kit Cobble"] });
const BEAN = owned("bean", "Bean Ashby", { aliases: ["Loose Change"], tier: "common" });
const KIT = owned("kit", "Kit Cobble", { aliases: ["Loose Change"] });
const drawn = (card: OwnedSecret) => secretViewerCard(card, { eventBack: null, completed: false });
const roster = (name: string, held: { count: number } | null): ViewerCard =>
  rosterViewerCard({
    ep: makeParticipant({ id: "ep", participant: { id: "p", name, nickname: null } }) as never,
    bundle: null,
    art: undefined,
    eventBack: null,
    rarity: rarityStyle("podium"),
    held,
  });

function open(card: ViewerCard, mine: OwnedSecret[]) {
  const view = (now: OwnedSecret[]) => (
    <HeldCardViewer cards={[card]} index={0} mine={now} onStep={vi.fn()} onClose={vi.fn()} />
  );
  const { rerender } = render(view(mine), { wrapper: createQueryWrapper().wrapper });
  return (now: OwnedSecret[]) => rerender(view(now));
}
const ALSO = { name: /^Also in your Vault/ };
const line = () => screen.queryByRole("button", ALSO);
const pressLine = () => userEvent.click(screen.getByRole("button", ALSO));
beforeEach(() => {
  reads.back.mockClear();
});

describe("Also in your Vault", () => {
  it("opens the team over the player, to look at, and is where the way back ends", async () => {
    open(roster("Bean Ashby", { count: 2 }), [TEAM, KIT]);
    expect(line()).toHaveTextContent("Also in your VaultLoose Change");
    expect(reads.back).not.toHaveBeenCalled();
    await pressLine();
    const team = screen.getByRole("dialog", { name: "Loose Change, Rare" });
    for (const name of [/trade/i, /showcase/i, /favorites/i, /note/i, /^Also/])
      expect(within(team).queryByRole("button", { name })).toBeNull();
    await userEvent.click(within(team).getByRole("button", { name: "Back" }));
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Bean Ashby");
    expect(line()).toHaveFocus();
  });

  it("turns from one player to the next under a team, and says who each is", async () => {
    open(drawn(TEAM), [TEAM, BEAN, KIT]);
    await userEvent.click(screen.getByRole("button", { name: /Bean Ashby and Kit Cobble$/ }));
    const players = screen.getByRole("dialog", { name: "Bean Ashby, Common" });
    await userEvent.click(within(players).getByRole("button", { name: "Next: Kit Cobble" }));
    expect(players).toHaveAccessibleName("Kit Cobble, Rare");
    expect(players).toHaveTextContent("Kit Cobble, Rare, 2 of 2");
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Loose Change");
  });

  it("is not there, and says nothing, where the other card is not theirs", () => {
    open(drawn(BEAN), [BEAN]);
    expect(line()).toBeNull();
    // What it can be found by came with it. It is not a thing to print.
    expect(document.body).not.toHaveTextContent("Loose Change");
  });

  it("is not under a card they have not got", () => {
    open(roster("Bean Ashby", null), [TEAM]);
    expect(line()).toBeNull();
  });

  it("is not under a copy that is gone", () => {
    open({ ...roster("Bean Ashby", { count: 0 }), now: "gone" }, [TEAM]);
    expect(line()).toBeNull();
  });

  it("closes what it opened when that is traded away from under it", async () => {
    const redraw = open(drawn(TEAM), [TEAM, BEAN]);
    await pressLine();
    expect(screen.getAllByRole("dialog")).toHaveLength(2);
    redraw([TEAM]);
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Loose Change");
  });
});
