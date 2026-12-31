// The question before a sale, from what the vault answers to where the focus lands. It cannot be
// taken back, so it names the print that goes and the ones that stay, and is silent on neither.
import { useState, type ComponentProps } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PackReceipt } from "./pack-receipt";
import type { PackRosterSlot, PackSecretSlot, PackSlot } from "@/lib/pack";
import type { HeldCopies } from "@/lib/pack-now";
import { buildStandSlots } from "@/lib/pack-stand-slots";
import type { RosterSpare, SecretSpare } from "@/lib/trades";

vi.mock("@/hooks/use-secret-collections", () => ({
  useSetName: () => (id: string | null) => (id === "porch-lights" ? "Porch Lights" : null),
}));

const DAY = "2026-12-31";
const pickles: PackSecretSlot = {
  kind: "secret",
  id: "pickles",
  pullId: "dealt",
  card: { id: "pickles", name: "Pickles", tier: "common", collection: "porch-lights" } as never,
  duplicate: true,
  tierBefore: "rare",
  completedCollection: null,
};
const kit: PackRosterSlot = {
  kind: "roster",
  id: "ep-kit",
  edition: "gold",
  heldBefore: 1,
  editionBefore: "standard",
};
const pull = (pullId: string, tier = "common", over: Partial<SecretSpare> = {}) =>
  ({ pullId, cardId: "pickles", tier, lastCopy: false, ...over }) as SecretSpare;
const copy = (copyId: string, over: Partial<RosterSpare> = {}) =>
  ({ copyId, eventParticipantId: "ep-kit", edition: "standard", assertedBy: "server", ...over }) as RosterSpare; // prettier-ignore

const holding = (
  secrets: SecretSpare[],
  ownedRoster: RosterSpare[] = [],
  state: Partial<HeldCopies> = {},
): HeldCopies => ({ data: { secrets, ownedRoster }, fetching: false, errored: false, ...state });

type Props = {
  vault: HeldCopies;
  slot?: PackSlot;
  offline?: boolean;
  onSell?: ComponentProps<typeof PackReceipt>["onSell"];
  onTrade?: ComponentProps<typeof PackReceipt>["onTrade"];
  onRecheck?: () => void;
};

/** The receipt of a pack of one, over the real reading of what the vault says. */
function Receipt({ vault, slot = pickles, offline = false, onSell, onTrade, onRecheck }: Props) {
  const [sold, setSold] = useState<Record<number, number>>({});
  const slots = buildStandSlots({
    slots: [slot],
    participants: [{ id: "ep-kit", participant: { name: "Kit Moss" } } as never],
    rarities: new Map(),
    localBefore: {},
    mySecrets: { data: undefined, fetching: false, errored: true },
    mySpares: vault,
    member: true,
    outOfSeason: false,
    day: DAY,
    sold: Object.fromEntries(Object.entries(sold).map(([i, awarded]) => [i, { awarded, copies: 1 }])), // prettier-ignore
    pricing: true,
  });
  return (
    <PackReceipt
      slots={slots}
      issue={{ day: DAY, title: null }}
      revealed={[0]}
      pullCounts={undefined}
      progress={null}
      onLook={() => {}}
      onSell={async (i, agreed, other) => {
        const failure = (await onSell?.(i, agreed, other)) ?? null;
        if (!failure && !other) setSold({ [i]: 15 });
        return failure;
      }}
      onTrade={onTrade}
      sold={sold}
      onRecheck={onRecheck}
      offline={offline}
    />
  );
}

const price = () => screen.getByRole("button", { name: /^Sell for \d+ dust, / });
const card = (name = /^Pickles/) => screen.getByRole("button", { name });
async function ask(props: Props) {
  const view = render(<Receipt {...props} />);
  await userEvent.click(price());
  const dialog = await screen.findByRole("alertdialog");
  const sell = () => within(dialog).queryByRole("button", { name: /^Sell for/ });
  return { dialog, sell, answer: (over: Partial<Props>) => view.rerender(<Receipt {...props} {...over} />) }; // prettier-ignore
}
const shut = () => waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

describe("what the question says", () => {
  it("names the print, what stays and what it pays, with the focus on keeping it", async () => {
    const { dialog, sell } = await ask({ vault: holding([pull("dealt"), pull("old", "rare")]) });
    expect(dialog).toHaveAccessibleName("Sell Pickles?");
    expect(dialog).toHaveTextContent("Porch Lights · Common");
    expect(dialog).toHaveTextContent("You’ll keep your Rare. This sale is final.");
    expect(sell()).toHaveTextContent(/^Sell for 15 dust$/);
    expect(within(dialog).getByRole("button", { name: "Keep it" })).toHaveFocus();
  });

  it.each<[string, SecretSpare[], string]>([
    ["the same finish", [pull("twin")], "You’ll keep your other Common."],
    ["two of a finish and one more", [pull("a"), pull("b"), pull("c", "mythic")], "You’ll keep 2 × Common and Mythic."],
    ["one that is up for sale", [pull("a", "rare", { committed: "market" })], "You’ll keep your Rare (up for sale)."],
  ])("tells %s apart by the copy and not by the word", async (_, others, says) => {
    const { dialog, sell } = await ask({ vault: holding([pull("dealt"), ...others]) });
    expect(dialog).toHaveTextContent(says);
    expect(sell()).toBeEnabled();
  }); // prettier-ignore

  it("still sells the last copy of a secret, and says that it is", async () => {
    const onSell = vi.fn(async () => null);
    const { dialog, sell } = await ask({ vault: holding([pull("dealt", "common", { lastCopy: true })]), onSell }); // prettier-ignore
    expect(dialog).toHaveTextContent("This is your last copy. The card leaves your Vault, and this sale is final."); // prettier-ignore
    await userEvent.click(sell()!);
    await shut();
    // An empty list is what they agreed to as well: nothing stays.
    expect(onSell).toHaveBeenCalledExactlyOnceWith(0, { finish: "common", pays: 15, keeps: [] }, undefined); // prettier-ignore
  });

  it("goes by a player card's finish, and keeps its last copy off the table", async () => {
    const mine = [copy("new", { edition: "gold", pulledOn: DAY }), copy("old")];
    const { dialog, sell, answer } = await ask({ slot: kit, vault: holding([], mine) });
    expect(dialog).toHaveTextContent("Roster · Gold");
    expect(dialog).toHaveTextContent("You’ll keep your Standard. This sale is final.");
    // The other phone trades the older one away with the question up.
    answer({ vault: holding([], mine.slice(0, 1)) });
    expect(dialog).toHaveTextContent("Nothing was sold. Your last copy.");
    expect(sell()).toBeNull();
  });
});

describe("while nobody can say what would stay", () => {
  const two = [pull("dealt"), pull("old", "rare")];

  it("asks the vault again with the question, and waits for it", async () => {
    const onRecheck = vi.fn();
    const { dialog, sell, answer } = await ask({ vault: holding(two), onRecheck });
    expect(onRecheck).toHaveBeenCalledTimes(1);
    answer({ vault: holding(two, [], { fetching: true }) });
    expect(dialog).toHaveTextContent("You’ll keep your Rare.");
    expect(sell()).toBeDisabled();
    // The Rare went to somebody on the other phone meanwhile.
    answer({ vault: holding([pull("dealt", "common", { lastCopy: true })]) });
    expect(dialog).toHaveTextContent("This is your last copy.");
    expect(sell()).toBeEnabled();
  });

  it("sells nothing after a read that failed, and asks again", async () => {
    const onRecheck = vi.fn();
    const { dialog, sell, answer } = await ask({ vault: holding(two), onRecheck });
    answer({ vault: holding(two, [], { errored: true }) });
    expect(dialog).toHaveTextContent("Couldn’t check which copies you would keep");
    expect(sell()).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(onRecheck).toHaveBeenCalledTimes(2);
    answer({ vault: { data: undefined, fetching: true, errored: false } });
    expect(sell()).toBeDisabled();
    answer({ vault: holding(two) });
    expect(sell()).toBeEnabled();
  });

  it("does not take a copy without its card's id for none at all", async () => {
    const nameless = pull("old", "rare", { cardId: undefined });
    const { dialog, sell } = await ask({ vault: holding([pull("dealt"), nameless]) });
    expect(dialog).not.toHaveTextContent("last copy");
    expect(sell()).toBeNull();
  });

  it("sells nothing offline", async () => {
    const { sell, answer } = await ask({ vault: holding(two) });
    answer({ offline: true });
    expect(sell()).toBeDisabled();
  });
});

describe("a sale that did not go through", () => {
  it("is not said to have sold nothing, when its answer may be all that was lost", async () => {
    const vault = holding([pull("dealt"), pull("old", "rare")]);
    const { dialog, sell, answer } = await ask({ vault, onSell: async () => "Couldn't sell it — try again" }); // prettier-ignore
    await userEvent.click(sell()!);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("try again");
    answer({ vault: holding([pull("old", "rare", { lastCopy: true })]) });
    expect(dialog).toHaveTextContent("No longer in your Vault.");
    expect(dialog).not.toHaveTextContent("Nothing was sold");
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });
});

it("puts what is true now in the question when the sale was refused for it, and asks again", async () => {
  // Another phone sold the Rare in the moment between the question and the press.
  const onSell = vi.fn<NonNullable<Props["onSell"]>>(async () => null);
  onSell.mockResolvedValueOnce("Not sold. Your copies just changed");
  const { dialog, sell, answer } = await ask({
    vault: holding([pull("dealt"), pull("old", "rare")]),
    onSell,
  });
  await userEvent.click(sell()!);
  expect(await within(dialog).findByText("Not sold. Your copies just changed")).toBeInTheDocument();

  answer({ vault: holding([pull("dealt", "common", { lastCopy: true })]) });
  expect(dialog).toHaveTextContent("This is your last copy.");
  expect(onSell).toHaveBeenCalledTimes(1);
  await userEvent.click(sell()!);
  await shut();
  expect(onSell.mock.calls.map(([, agreed]) => agreed.keeps)).toEqual([["rare"], []]);
});

describe("where the focus goes afterwards", () => {
  const vault = holding([pull("dealt"), pull("old", "rare")]);

  it.each([
    ["the button", async () => userEvent.click(screen.getByRole("button", { name: "Keep it" }))],
    ["Escape", async () => userEvent.keyboard("{Escape}")],
  ])("is back on the price, dismissed by %s", async (_, dismiss) => {
    await ask({ vault });
    await dismiss();
    await shut();
    await waitFor(() => expect(price()).toHaveFocus());
  });

  it("is on the card once the price has gone, by a sale or without one", async () => {
    const { sell } = await ask({ vault });
    await userEvent.click(sell()!);
    await shut();
    expect(screen.getByText("Sold · +15")).toBeInTheDocument();
    await waitFor(() => expect(card()).toHaveFocus());
  });

  it("is on the card when the copy left under the question", async () => {
    const { dialog, answer } = await ask({ vault });
    answer({ vault: holding([pull("old", "rare", { lastCopy: true })]) });
    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await shut();
    await waitFor(() => expect(card()).toHaveFocus());
  });
});

describe("a spare that can be traded as well", () => {
  const vault = holding([pull("dealt"), pull("old", "rare")]);
  const FULL = "Pickles, Porch Lights, Common";
  const act = () => screen.getByRole("button", { name: `Trade or sell, ${FULL}` });
  const choice = () => screen.queryByRole("dialog", { name: `Trade or sell, ${FULL}` });
  async function choose(props: Partial<Props> = {}) {
    const all = { vault, onTrade: vi.fn(), onSell: vi.fn(async () => null), onRecheck: vi.fn() };
    const view = render(<Receipt {...all} {...props} />);
    await userEvent.click(act());
    const buttons = within(await screen.findByRole("dialog")).getAllByRole("button");
    return { ...all, buttons, answer: (over: Partial<Props>) => view.rerender(<Receipt {...all} {...props} {...over} />) }; // prettier-ignore
  }

  it("offers the trade first, each naming the card, and does nothing by itself", async () => {
    const { buttons, onTrade, onSell, onRecheck } = await choose();
    expect(buttons.map((b) => b.textContent)).toEqual(["Trade this spare", "Sell for 15 dust"]);
    expect(buttons[0]).toHaveAccessibleName(`Trade this spare, ${FULL}`);
    expect(buttons[1]).toHaveAccessibleName(`Sell for 15 dust, ${FULL}`);
    expect(buttons[0]).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(act()).toHaveFocus());
    expect(choice()).toBeNull();
    for (const went of [onTrade, onSell, onRecheck]) expect(went).not.toHaveBeenCalled();
  });

  it("goes off to trade this very card, without a question and without a sale", async () => {
    const { buttons, onTrade, onSell } = await choose();
    await userEvent.click(buttons[0]!);
    expect(onTrade.mock.calls).toEqual([[0, undefined]]);
    expect(onSell).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("asks the same question as ever before it sells, and comes back to the line", async () => {
    const { buttons, onTrade, onSell, onRecheck } = await choose();
    await userEvent.click(buttons[1]!);
    const question = await screen.findByRole("alertdialog", { name: "Sell Pickles?" });
    expect(question).toHaveTextContent("You’ll keep your Rare. This sale is final.");
    const keep = within(question).getByRole("button", { name: "Keep it" });
    await waitFor(() => expect(keep).toHaveFocus());
    expect(onRecheck).toHaveBeenCalledTimes(1);
    await userEvent.click(keep);
    await shut();
    await waitFor(() => expect(act()).toHaveFocus());

    await userEvent.click(act());
    await userEvent.click(screen.getByRole("button", { name: `Sell for 15 dust, ${FULL}` }));
    await userEvent.click(await screen.findByRole("button", { name: "Sell for 15 dust" }));
    await shut();
    expect(onSell).toHaveBeenCalledTimes(1);
    expect(onTrade).not.toHaveBeenCalled();
    await waitFor(() => expect(card()).toHaveFocus());
  });

  it.each<[string, HeldCopies]>([
    ["the last copy", holding([pull("dealt", "common", { lastCopy: true })])],
    ["one nobody can count", holding([pull("dealt"), pull("old", "rare", { cardId: undefined })])],
  ])("has only the sale to offer for %s", (_, only) => {
    render(<Receipt vault={only} onTrade={vi.fn()} />);
    expect(price()).toHaveTextContent(/^Sell for 15$/);
    expect(screen.queryByRole("button", { name: /^Trade/ })).toBeNull();
  });

  it("has nothing to offer for one that is on an offer already", () => {
    const dealt = pull("dealt", "common", { committed: "offer" });
    render(<Receipt vault={holding([dealt, pull("old", "rare")])} onTrade={vi.fn()} />);
    expect(screen.getByText("In a pending offer")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Trade|Sell)/ })).toBeNull();
  });

  it("waits for the signal, before it is opened and after", async () => {
    const { buttons, answer } = await choose();
    answer({ offline: true });
    for (const button of buttons) expect(button).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(choice()).toBeNull());
    expect(act()).toBeDisabled();
    expect(act()).toHaveAccessibleDescription(/offline/i);
    await waitFor(() => expect(card()).toHaveFocus());
  });

  it.each<[string, HeldCopies, () => HTMLElement]>([
    ["that card has gone", holding([pull("old", "rare", { lastCopy: true })]), () => card()],
    ["the other one has", holding([pull("dealt", "common", { lastCopy: true })]), () => price()],
  ])("closes when %s, and leaves the focus on the line", async (_, left, lands) => {
    const { answer } = await choose();
    answer({ vault: left });
    await waitFor(() => expect(lands()).toHaveFocus());
    expect(choice()).toBeNull();
  });
});

describe("an upgrade, with the copy it is better than still there", () => {
  const rare: PackSecretSlot = { ...pickles, card: { ...pickles.card, tier: "rare" }, tierBefore: "common" }; // prettier-ignore
  const both = (older: Partial<SecretSpare> = {}, state: Partial<HeldCopies> = {}) =>
    holding([pull("dealt", "rare"), pull("old", "common", older)], [], state);
  const FULL = "Pickles, Porch Lights, Rare";
  const act = () => screen.getByRole("button", { name: `Compare copies, ${FULL}` });
  async function compare(props: Partial<Props> = {}) {
    const all = { slot: rare, vault: both(), onTrade: vi.fn(), onSell: vi.fn(async () => null), onRecheck: vi.fn() }; // prettier-ignore
    const view = render(<Receipt {...all} {...props} />);
    await userEvent.click(act());
    const pop = await screen.findByRole("dialog", { name: `Compare copies, ${FULL}` });
    const lines = () => within(pop).getAllByRole("listitem").map((li) => li.textContent); // prettier-ignore
    const answer = (over: Partial<Props>) => view.rerender(<Receipt {...all} {...props} {...over} />); // prettier-ignore
    return { ...all, pop, lines, answer };
  }
  const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

  it("sets them side by side, each with what stays, and does nothing by itself", async () => {
    const { pop, lines, onTrade, onSell, onRecheck } = await compare();
    expect(lines()).toEqual([
      "CommonYours beforeWithout it you keep RareTradeSell for 15",
      "RareFrom this packWithout it you keep CommonTradeSell for 30",
    ]);
    const names = within(pop).getAllByRole("button").map((b) => b.getAttribute("aria-label")); // prettier-ignore
    expect(names).toEqual([
      "Trade the Common, Pickles",
      "Sell the Common for 15 dust, Pickles",
      "Trade the Rare, Pickles",
      "Sell the Rare for 30 dust, Pickles",
    ]);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(act()).toHaveFocus());
    for (const went of [onTrade, onSell, onRecheck]) expect(went).not.toHaveBeenCalled();
  });

  it.each([
    ["Trade the Common, Pickles", "old"],
    ["Trade the Rare, Pickles", "dealt"],
  ])("takes the very one along: %s", async (button, id) => {
    const { onTrade, onSell } = await compare();
    await press(button);
    expect(onTrade).toHaveBeenCalledExactlyOnceWith(0, id);
    expect(onSell).not.toHaveBeenCalled();
  });

  it("sells the older one by its name and its price, and leaves the line about the new one", async () => {
    const { onSell, onRecheck, answer } = await compare();
    await press("Sell the Common for 15 dust, Pickles");
    const question = await screen.findByRole("alertdialog", { name: "Sell Pickles?" });
    expect(question).toHaveTextContent("Porch Lights · Common");
    expect(question).toHaveTextContent("You’ll keep your Rare. This sale is final.");
    expect(onRecheck).toHaveBeenCalledTimes(1);
    expect(onSell).not.toHaveBeenCalled();
    await userEvent.click(within(question).getByRole("button", { name: "Sell for 15 dust" }));
    await shut();
    expect(onSell).toHaveBeenCalledExactlyOnceWith(0, { finish: "common", pays: 15, keeps: ["rare"] }, expect.objectContaining({ id: "old", finish: "Common", value: 15 })); // prettier-ignore
    answer({ vault: holding([pull("dealt", "rare", { lastCopy: true })]) });
    expect(screen.getByText("Common sold · +15")).toBeInTheDocument();
    expect(screen.getByText("Upgrade")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Sell|Trade|Compare)/ })).toBeNull();
    await waitFor(() => expect(card()).toHaveFocus());
  });

  it("sells the new one the way it always did", async () => {
    const { onSell } = await compare();
    await press("Sell the Rare for 30 dust, Pickles");
    const question = await screen.findByRole("alertdialog");
    expect(question).toHaveTextContent("Porch Lights · Rare");
    expect(question).toHaveTextContent("You’ll keep your Common. This sale is final.");
    await userEvent.click(within(question).getByRole("button", { name: "Sell for 30 dust" }));
    await shut();
    expect(onSell).toHaveBeenCalledExactlyOnceWith(
      0,
      { finish: "rare", pays: 30, keeps: ["common"] },
      undefined,
    );
    expect(screen.getByText("Sold · +15")).toBeInTheDocument();
  });

  it.each<[string, HeldCopies, string]>([
    [
      "has gone",
      holding([pull("dealt", "rare", { lastCopy: true })]),
      "Nothing was sold. No longer in your Vault.",
    ],
    [
      "is one nobody can count",
      holding([pull("dealt", "rare")]),
      "Couldn’t check which copies you would keep",
    ],
    [
      "has another finish",
      holding([pull("dealt", "rare"), pull("old", "epic")]),
      "Nothing was sold. Its finish has changed.",
    ],
    ["is in an offer", both({ committed: "offer" }), "Nothing was sold. In a pending offer."],
    ["would be the last one", holding([pull("old", "common", { lastCopy: true })]), "This is your last copy."], // prettier-ignore
    ["is being looked for", both({}, { fetching: true }), "You’ll keep your Rare."],
  ])("says so when the chosen one %s under the question", async (_, vault, says) => {
    const { answer, onSell } = await compare();
    await press("Sell the Common for 15 dust, Pickles");
    const question = await screen.findByRole("alertdialog");
    answer({ vault });
    expect(question).toHaveTextContent(says);
    expect(onSell).not.toHaveBeenCalled();
  });

  it("has a word and no button for one that is spoken for", async () => {
    const { lines } = await compare({ vault: both({ committed: "market" }) });
    expect(lines()).toEqual([
      "CommonYours beforeUp for sale",
      "RareFrom this packWithout it you keep Common (up for sale)TradeSell for 30",
    ]);
  });

  it("names two that are alike once", async () => {
    const { lines } = await compare({ vault: holding([pull("dealt", "rare"), pull("a"), pull("b")]) }); // prettier-ignore
    expect(lines()).toEqual([
      "2 × CommonYours beforeWithout it you keep Common and RareTradeSell for 15",
      "RareFrom this packWithout it you keep 2 × CommonTradeSell for 30",
    ]);
    expect(screen.getByRole("button", { name: "Trade one Common, Pickles" })).toBeInTheDocument();
  });

  it("tells two player cards apart the same way", async () => {
    const vault = holding([], [copy("old"), copy("new", { edition: "gold", pulledOn: DAY })]);
    const onTrade = vi.fn();
    render(<Receipt slot={kit} vault={vault} onTrade={onTrade} />);
    await userEvent.click(screen.getByRole("button", { name: /^Compare copies, Kit Moss/ }));
    await press("Trade the Standard, Kit Moss");
    expect(onTrade).toHaveBeenCalledExactlyOnceWith(0, "old");
  });
});

describe("coming back from the Trading Post", () => {
  const vault = () => holding([pull("dealt"), pull("old", "rare")]);
  const asking = holding([], [], { data: undefined, fetching: true });
  const act = () => screen.getByRole("button", { name: /^Trade or sell/ });
  const entry = (key: string) => window.history.replaceState({ __TSR_key: key }, "");
  /** Two frames: one for what this does itself, one for what the page does after it. */
  const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  let top = 0;
  let scrolled: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    top = 300;
    entry("recap");
    vi.spyOn(HTMLLIElement.prototype, "getBoundingClientRect").mockImplementation(
      () => ({ top }) as DOMRect,
    );
    scrolled = vi.spyOn(window, "scrollBy").mockImplementation(((to: ScrollToOptions) => {
      top -= to.top ?? 0;
    }) as typeof window.scrollBy);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, "");
  });

  /** Off with the spare, and the page it was on taken away. */
  async function leave() {
    const view = render(<Receipt vault={vault()} onTrade={vi.fn()} onSell={vi.fn()} />);
    await userEvent.click(act());
    await userEvent.click(await screen.findByRole("button", { name: /^Trade this spare/ }));
    view.unmount();
    entry("trade");
    entry("recap");
  }
  const back = (vault: HeldCopies) =>
    render(
      <main tabIndex={-1}>
        <Receipt vault={vault} onTrade={vi.fn()} onSell={vi.fn()} />
      </main>,
    );

  it("has the line where it was, and the focus on what was pressed", async () => {
    await leave();
    top = 900;
    back(vault());
    expect(scrolled).toHaveBeenCalledWith({ top: 600, behavior: "instant" });
    expect(act()).toHaveFocus();
    // The page takes the focus on every change of screen, and can be the later of the two.
    screen.getByRole("main").focus();
    await frames();
    expect(act()).toHaveFocus();
  });

  it("waits with the focus until it is known what can be done with the copy", async () => {
    await leave();
    const view = back(asking);
    await frames();
    expect(document.body).toHaveFocus();
    view.rerender(
      <main tabIndex={-1}>
        <Receipt vault={vault()} onTrade={vi.fn()} onSell={vi.fn()} />
      </main>,
    );
    expect(act()).toHaveFocus();
  });

  it("puts it on the card where the copy is in an offer by then", async () => {
    await leave();
    back(holding([pull("dealt", "common", { committed: "offer" }), pull("old", "rare")]));
    expect(screen.queryByRole("button", { name: /^Trade or sell/ })).toBeNull();
    expect(card()).toHaveFocus();
  });

  it("gives the focus back without moving a page that was scrolled in the meantime", async () => {
    await leave();
    const view = back(asking);
    await frames();
    fireEvent.wheel(document.body);
    top = 900;
    const focused = vi.spyOn(HTMLButtonElement.prototype, "focus");
    view.rerender(
      <main tabIndex={-1}>
        <Receipt vault={vault()} onTrade={vi.fn()} onSell={vi.fn()} />
      </main>,
    );
    await frames();
    expect(act()).toHaveFocus();
    expect(focused).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(scrolled).not.toHaveBeenCalled();
  });

  it("leaves whoever has gone on to something else alone", async () => {
    await leave();
    const view = back(asking);
    await userEvent.keyboard("{Tab}");
    const at = document.activeElement;
    top = 900;
    view.rerender(
      <main tabIndex={-1}>
        <Receipt vault={vault()} onTrade={vi.fn()} onSell={vi.fn()} />
      </main>,
    );
    await frames();
    expect(at).toHaveFocus();
    expect(scrolled).not.toHaveBeenCalled();
  });

  it.each<[string, string, number]>([
    ["leaves the page where it was scrolled to before the receipt was there", "recap", 0],
    ["does not take what they did on the way back for that", "trade", 1],
  ])("%s", async (_, where, times) => {
    await leave();
    entry(where);
    fireEvent.wheel(document.body);
    entry("recap");
    top = 900;
    back(vault());
    await frames();
    expect(scrolled).toHaveBeenCalledTimes(times);
    // Nobody else had the focus, and to give it to the line moves nothing.
    expect(act()).toHaveFocus();
  });

  it("does it once, and not for a receipt that was opened another way", async () => {
    await leave();
    entry("from the dock");
    const other = back(vault());
    await frames();
    expect(document.body).toHaveFocus();
    other.unmount();
    entry("recap");
    const own = back(vault());
    expect(act()).toHaveFocus();
    own.unmount();
    back(vault());
    await frames();
    expect(document.body).toHaveFocus();
  });
});
