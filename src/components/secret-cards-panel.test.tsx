// Two weight saves in flight: saves fire on blur, so a fast commissioner has two outstanding, and a
// shared `savingWeight` flag decides for the wrong card.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { createQueryWrapper } from "@/test/query";
import { SecretCardsPanel } from "./secret-cards-panel";

const listSecretCards = vi.fn();
const updateSecretCard = vi.fn();
const grantSecretCard = vi.fn();

vi.mock("@/lib/card-launch.functions", () => ({
  getCardLaunch: async () => ({ ready: true, goesLiveAt: null, backUrl: null, packs: [] }),
}));

vi.mock("@/lib/secret-cards.functions", () => ({
  listSecretCards: (...a: unknown[]) => listSecretCards(...a),
  updateSecretCard: (...a: unknown[]) => updateSecretCard(...a),
  createSecretCards: vi.fn(),
  createSecretCollection: vi.fn(),
  deleteSecretCard: vi.fn(),
  deleteSecretCollection: vi.fn(),
  grantSecretCard: (...a: unknown[]) => grantSecretCard(...a),
  updateSecretCollection: vi.fn(),
  updateSecretCollectionLook: vi.fn(),
  uploadSecretCardArt: vi.fn(),
  uploadSecretCardLayers: vi.fn(),
  uploadSecretCardIntro: vi.fn(),
  getSecretArtFiles: vi.fn(),
}));

vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useServerFn: (fn: unknown) => fn };
});

vi.mock("@/components/admin-section", () => ({
  AdminSection: (props: { children: ReactNode }) => <section>{props.children}</section>,
}));

vi.mock("@/components/secret-look-picker", () => ({
  FoilPicker: () => <div />,
  BorderFxPicker: () => <div />,
}));

vi.mock("@/components/set-accent-picker", () => ({
  SetAccentPicker: () => <div />,
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    promise: vi.fn(),
  }),
}));

vi.mock("lucide-react", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const stubs: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(actual)) {
    stubs[name] =
      typeof value === "function"
        ? (props: Record<string, unknown>) => <svg data-lucide-stub={name} {...props} />
        : value;
  }
  return stubs;
});

function card(id: string, name: string, weight: number) {
  return {
    id,
    name,
    flavour: null,
    foil: "nebula",
    borderFx: "none",
    collection: "set-wild",
    active: true,
    weight,
    hasArt: true,
    artUrl: null,
    ownerCount: 0,
  };
}

/** A promise this test decides when to settle, standing in for the round trip. */
function deferred() {
  let resolve!: (v: unknown) => void;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const box = (name: string) => screen.getByLabelText(`Pull weight for ${name}`) as HTMLInputElement;

/** Open the collapsed set first. Filed under a named set, since "Unsorted" also names an upload
 * option. */
async function openPanel() {
  const { wrapper } = createQueryWrapper();
  render(<SecretCardsPanel />, { wrapper });
  await userEvent.click(await screen.findByRole("button", { name: /wildcards/i }));
  await screen.findByLabelText("Pull weight for Alpha");
}

beforeEach(() => {
  listSecretCards.mockReset().mockResolvedValue({
    cards: [card("a", "Alpha", 100), card("b", "Beta", 200)],
    participants: [],
    collections: [{ id: "set-wild", label: "Wildcards", accent: null }],
    claimedMembers: 13,
    exhausted: false,
  });
  updateSecretCard.mockReset();
  grantSecretCard.mockReset();
});

describe("two weight saves at once", () => {
  it("leaves the second row saving until its own request comes back", async () => {
    // A shared in-flight id cleared both rows, snapping the pending box back and losing what was
    // typed.
    const alpha = deferred();
    const beta = deferred();
    updateSecretCard
      .mockImplementationOnce(() => alpha.promise)
      .mockImplementationOnce(() => beta.promise);

    await openPanel();

    await userEvent.clear(box("Alpha"));
    await userEvent.type(box("Alpha"), "150");
    await userEvent.tab();

    await userEvent.clear(box("Beta"));
    await userEvent.type(box("Beta"), "250");
    await userEvent.tab();

    await waitFor(() => expect(updateSecretCard).toHaveBeenCalledTimes(2));
    expect(box("Alpha")).toBeDisabled();
    expect(box("Beta")).toBeDisabled();

    // Alpha's round trip lands. Beta's has not.
    alpha.resolve({ ok: true });
    await waitFor(() => expect(box("Alpha")).toBeEnabled());

    expect(box("Beta")).toBeDisabled();
    expect(box("Beta").value).toBe("250");

    beta.resolve({ ok: true });
    await waitFor(() => expect(box("Beta")).toBeEnabled());
  });

  it("still lets go of a single row once its save lands", async () => {
    // The other direction: the per-row flag must still clear, or a row would
    // stay disabled for the rest of the session.
    const alpha = deferred();
    updateSecretCard.mockImplementationOnce(() => alpha.promise);

    await openPanel();
    await userEvent.clear(box("Alpha"));
    await userEvent.type(box("Alpha"), "150");
    await userEvent.tab();

    await waitFor(() => expect(box("Alpha")).toBeDisabled());
    alpha.resolve({ ok: true });
    await waitFor(() => expect(box("Alpha")).toBeEnabled());
  });
});

describe("two grants at once", () => {
  it("leaves the second row's spinner on until its own request comes back", async () => {
    // The same with grants: starting Beta's stopped Alpha's spinner, and Alpha landing cleared
    // Beta's.
    listSecretCards.mockResolvedValue({
      cards: [card("a", "Alpha", 100), card("b", "Beta", 200)],
      participants: [
        { id: "p-alice", name: "Alice" },
        { id: "p-bob", name: "Bob" },
      ],
      collections: [{ id: "set-wild", label: "Wildcards", accent: null }],
      claimedMembers: 13,
      exhausted: false,
    });
    const alpha = deferred();
    const beta = deferred();
    grantSecretCard
      .mockImplementationOnce(() => alpha.promise)
      .mockImplementationOnce(() => beta.promise);
    const granted = { ok: true, duplicate: false, completedCollection: null, repeat: false };

    await openPanel();
    await userEvent.selectOptions(screen.getByLabelText("Grant Alpha to"), "Alice");
    await userEvent.selectOptions(screen.getByLabelText("Grant Beta to"), "Bob");

    const buttons = screen.getAllByRole("button", { name: /^Grant$/ });
    expect(buttons).toHaveLength(2);
    await userEvent.click(buttons[0]);
    await userEvent.click(buttons[1]);

    await waitFor(() => expect(grantSecretCard).toHaveBeenCalledTimes(2));
    expect(screen.getAllByText("Granting…")).toHaveLength(2);

    // Alpha's round trip lands. Beta's has not.
    alpha.resolve(granted);
    await waitFor(() => expect(screen.getAllByText("Granting…")).toHaveLength(1));

    beta.resolve(granted);
    await waitFor(() => expect(screen.queryByText("Granting…")).toBeNull());
  });
});

describe("the exhaustion banner", () => {
  /** Weight 0 cards can never be pulled; the server excluded them but the banner's total did not.
   */
  it("counts only the cards a pack could actually deal", async () => {
    listSecretCards.mockResolvedValue({
      cards: [card("a", "Alpha", 100), card("b", "Beta", 0)],
      participants: [],
      collections: [{ id: "set-wild", label: "Wildcards", accent: null }],
      claimedMembers: 13,
      exhausted: true,
    });

    const { wrapper } = createQueryWrapper();
    render(<SecretCardsPanel />, { wrapper });

    expect(await screen.findByText(/Everyone who plays has pulled all/)).toHaveTextContent(
      "pulled all 1",
    );
  });
});

describe("the files that go with a card", () => {
  it("have their two buttons on the panel", async () => {
    await openPanel();
    expect(screen.getByRole("button", { name: "Download art" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Add files" })).toBeEnabled();
  });
});

describe("who is on a card, and what it says", () => {
  const listing = (over: object) =>
    listSecretCards.mockResolvedValue({
      cards: [{ ...card("a", "Alpha", 100), ...over }],
      participants: [],
      collections: [{ id: "set-wild", label: "Wildcards", accent: null }],
      claimedMembers: 13,
      exhausted: false,
    });
  const edit = async () => {
    await openPanel();
    await userEvent.click(screen.getByRole("button", { name: "Edit Alpha" }));
  };
  const save = () => userEvent.click(screen.getByRole("button", { name: "Save" }));

  it("saves the names one by one, and the words as they were typed", async () => {
    listing({ people: ["Dana"], cardText: null });
    updateSecretCard.mockResolvedValue({ ok: true });
    await edit();
    const people = screen.getByRole("textbox", { name: /^People on the card/ });
    expect(people).toHaveValue("Dana");
    await userEvent.type(people, ", KJ ,");
    await userEvent.type(screen.getByLabelText(/^What the card says/), "We throw shade.");
    await save();
    await waitFor(() => expect(updateSecretCard).toHaveBeenCalled());
    expect(updateSecretCard.mock.calls[0]![0].data).toEqual({
      id: "a",
      name: "Alpha",
      flavour: null,
      people: ["Dana", "KJ"],
      cardText: "We throw shade.",
    });
  });

  it("sends neither along when neither was touched", async () => {
    listing({ people: ["Dana"], cardText: "We throw shade." });
    updateSecretCard.mockResolvedValue({ ok: true });
    await edit();
    await userEvent.type(screen.getByLabelText("Name"), " Two");
    await save();
    await waitFor(() => expect(updateSecretCard).toHaveBeenCalled());
    expect(updateSecretCard.mock.calls[0]![0].data).toEqual({
      id: "a",
      name: "Alpha Two",
      flavour: null,
    });
  });

  it("saves what else a card can be found by, and asks for no guesses", async () => {
    listing({ people: ["Dana"], aliases: ["Loose Change"], cardText: null });
    updateSecretCard.mockResolvedValue({ ok: true });
    await edit();
    const field = screen.getByRole("textbox", { name: /^Also found by/ });
    expect(field).toHaveValue("Loose Change");
    expect(screen.getByText(/A first name on a card does not say whose it is/)).toBeInTheDocument();
    await userEvent.type(field, ", Dana Fox");
    await save();
    await waitFor(() => expect(updateSecretCard).toHaveBeenCalled());
    expect(updateSecretCard.mock.calls[0]![0].data).toEqual({
      id: "a",
      name: "Alpha",
      flavour: null,
      aliases: ["Loose Change", "Dana Fox"],
    });
  });

  it("has no place for that before its own script has been run", async () => {
    listing({ people: ["Dana"], aliases: null, cardText: null });
    await edit();
    expect(screen.getByRole("textbox", { name: /^People on the card/ })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /^Also found by/ })).toBeNull();
  });

  it("says what is missing while the database has nowhere to keep them", async () => {
    listing({ people: null, aliases: null, cardText: null });
    await edit();
    expect(screen.queryByRole("textbox", { name: /^People on the card/ })).toBeNull();
    expect(screen.getByText(/run once in the SQL editor/)).toBeInTheDocument();
  });
});
