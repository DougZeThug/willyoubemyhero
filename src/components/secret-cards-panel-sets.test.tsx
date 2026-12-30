// Set-level panel behaviour: hidden sets leaking into uploads, and overlapping whole-set saves. Its
// own file, since the sibling stubs the pickers and its fixtures read as all hidden.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { ReactNode } from "react";
import { createQueryWrapper } from "@/test/query";
import { SecretCardsPanel } from "./secret-cards-panel";

const listSecretCards = vi.fn();
const createSecretCards = vi.fn();
const updateSecretCollection = vi.fn();
const updateSecretCollectionLook = vi.fn();

const getCardLaunch = vi.fn();
vi.mock("@/lib/card-launch.functions", () => ({ getCardLaunch: () => getCardLaunch() }));

vi.mock("@/lib/secret-cards.functions", () => ({
  listSecretCards: (...a: unknown[]) => listSecretCards(...a),
  createSecretCards: (...a: unknown[]) => createSecretCards(...a),
  updateSecretCollection: (...a: unknown[]) => updateSecretCollection(...a),
  updateSecretCollectionLook: (...a: unknown[]) => updateSecretCollectionLook(...a),
  updateSecretCard: vi.fn(),
  createSecretCollection: vi.fn(),
  deleteSecretCard: vi.fn(),
  deleteSecretCollection: vi.fn(),
  grantSecretCard: vi.fn(),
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

// Real buttons, so a test can fire a look change and read `disabled`.
vi.mock("@/components/secret-look-picker", () => ({
  FoilPicker: (props: { cardName: string; disabled?: boolean; onChange: (id: string) => void }) => (
    <button
      type="button"
      aria-label={`Foil for ${props.cardName}`}
      data-disabled={props.disabled ? "true" : "false"}
      onClick={() => props.onChange("nebula")}
    />
  ),
  BorderFxPicker: () => <div />,
}));

vi.mock("@/components/set-accent-picker", () => ({
  SetAccentPicker: () => <div />,
}));

// jsdom has no canvas; the encoded bytes are not what these tests are about.
vi.mock("@/lib/image-encode", () => ({
  snapshotFile: (file: File) => Promise.resolve(file),
  encodeUploadImage: () => Promise.resolve("data:image/png;base64,AAAA"),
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

/** A promise this test decides when to settle, standing in for the round trip. */
function deferred() {
  let resolve!: (v: unknown) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function listing(active: boolean) {
  return {
    cards: [
      {
        id: "a",
        name: "Alpha",
        flavour: null,
        foil: "nebula",
        borderFx: "none",
        collection: "set-wild",
        active: true,
        weight: 100,
        hasArt: true,
        artUrl: null,
        ownerCount: 0,
      },
    ],
    participants: [],
    collections: [{ id: "set-wild", label: "Wildcards", accent: null, active }],
    claimedMembers: 13,
    exhausted: false,
  };
}

const NOTHING_PLANNED = { ready: true, goesLiveAt: null, backUrl: null, packs: [] };

/** What the server says about a card it took. */
const added = (over: Record<string, unknown> = {}) => ({
  ok: true,
  id: "new-card",
  name: "Alpha",
  hasArt: true,
  version: "1",
  already: false,
  ...over,
});

/** Sets are folded away by default; open the manager so the eye toggle is there. */
async function hideWildcards() {
  listSecretCards.mockResolvedValue(listing(false));
  await userEvent.click(await screen.findByRole("button", { name: /^sets/i }));
  await userEvent.click(await screen.findByRole("button", { name: "Hide Wildcards" }));
}

/** The list loads after the select is on screen, so wait for its option. */
async function pickUploadSet() {
  const target = (await screen.findByLabelText("Set for new uploads")) as HTMLSelectElement;
  await within(target).findByRole("option", { name: "Wildcards" });
  await userEvent.selectOptions(target, "set-wild");
  return target;
}

async function stageAlpha() {
  const input = document.querySelector('input[type="file"][multiple]') as HTMLInputElement;
  await userEvent.upload(input, new File(["x"], "alpha.png", { type: "image/png" }));
}

/** Adds the staged batch and asserts it was filed under no set at all. */
async function expectFiledUnsorted() {
  await userEvent.click(await screen.findByRole("button", { name: /add 1 to the set/i }));
  await waitFor(() => expect(createSecretCards).toHaveBeenCalledTimes(1));
  expect(createSecretCards.mock.calls[0][0].data.cards[0].collection).toBeUndefined();
}

function mount() {
  const { wrapper } = createQueryWrapper();
  render(<SecretCardsPanel />, { wrapper });
}

beforeEach(() => {
  listSecretCards.mockReset().mockResolvedValue(listing(true));
  getCardLaunch.mockReset().mockResolvedValue(NOTHING_PLANNED);
  createSecretCards.mockReset().mockResolvedValue({ results: [added()] });
  updateSecretCollection.mockReset().mockResolvedValue({ ok: true });
  updateSecretCollectionLook.mockReset();
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

describe("a set hidden while it is the upload target", () => {
  it("files the next drop under Unsorted, as every dropdown says, and restores the choice when shown again", async () => {
    // The sticky target kept a hidden set while every select showed "Unsorted".
    mount();
    const target = await pickUploadSet();
    expect(target.value).toBe("set-wild");

    await hideWildcards();
    await waitFor(() => expect(target.value).toBe(""));

    // Clamped where it is read, not reset: un-hiding is not a different set.
    listSecretCards.mockResolvedValue(listing(true));
    await userEvent.click(await screen.findByRole("button", { name: "Show Wildcards" }));
    await waitFor(() => expect(target.value).toBe("set-wild"));

    listSecretCards.mockResolvedValue(listing(false));
    await userEvent.click(await screen.findByRole("button", { name: "Hide Wildcards" }));
    await waitFor(() => expect(target.value).toBe(""));
    await stageAlpha();
    await expectFiledUnsorted();
  });

  it("does not file an already-staged draft into it either", async () => {
    mount();
    await pickUploadSet();
    await stageAlpha();
    const draft = () => screen.getByLabelText("Set for alpha.png") as HTMLSelectElement;
    await waitFor(() => expect(draft().value).toBe("set-wild"));

    await hideWildcards();
    await waitFor(() => expect(draft().value).toBe(""));
    await expectFiledUnsorted();
  });
});

describe("a card's own files dropped where new art goes", () => {
  const GARY = "gary--00000000-0000-4000-8000-00000000ce01--1767225600000";
  // Each would have become a new secret card, dealt in packs under a name like "Gary Maps".
  it.each([
    [`${GARY}-maps.webp`, "1 depth file left out. Use Add files in Secret Cards"],
    [`${GARY}-introduction.webp`, "1 introduction left out. Use Add files in Secret Cards"],
    [`${GARY}-new-art.webp`, "1 new picture left out. Use Add files in Secret Cards"],
    [`${GARY}.webp`, "1 file left out: art of a secret card you already have. Edit that card and use Replace art"], // prettier-ignore
    // A player card's, which carry no id. All 26 were staged as "Danielo Cancela Maps" and so on.
    ["danielo-cancela-maps.webp", "1 depth file left out. Player cards take them in Bulk Card Upload"], // prettier-ignore
    ["danielo-cancela-backdrop (1).webp", "1 depth file left out. Player cards take them in Bulk Card Upload"], // prettier-ignore
    ["alice-ace-introduction.webp", "1 introduction left out. Player cards take them in Bulk Card Upload"], // prettier-ignore
  ])("refuses %s and stages the rest", async (name, says) => {
    mount();
    const input = document.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    const files = [name, "alpha.png"].map((n) => new File(["x"], n, { type: "image/png" }));
    await userEvent.upload(input, files);
    expect(await screen.findByLabelText("Name for alpha.png")).toBeInTheDocument();
    expect(screen.queryByLabelText(`Name for ${name}`)).not.toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(says);
  });

  it.each(["Treasure Maps.png", "roadmaps.png", "backdrop-bob.png", "First Introduction.png"])(
    "still takes %s as a new card",
    async (name) => {
      mount();
      const input = document.querySelector('input[type="file"][multiple]') as HTMLInputElement;
      await userEvent.upload(input, new File(["x"], name, { type: "image/png" }));
      expect(await screen.findByLabelText(`Name for ${name}`)).toBeInTheDocument();
      expect(toast.error).not.toHaveBeenCalled();
    },
  );
});

describe("two whole-set looks at once", () => {
  it.each([
    // Each call cleared the flag in its own `.finally`, so whichever write came
    // back first re-enabled the strip with the other still in the air.
    ["keeps the set saving until the LAST write lands", "resolve"],
    // The chain swallows a rejection so queued writes still run, rather than saving forever.
    ["still sends the second write when the first fails, and clears after it", "reject"],
  ] as const)("%s", async (_, firstEnds) => {
    const first = deferred();
    const second = deferred();
    updateSecretCollectionLook
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    mount();
    await userEvent.click(await screen.findByRole("button", { name: /wildcards/i }));
    const foil = await screen.findByRole("button", { name: "Foil for every card in Wildcards" });

    // Fired without waiting for a re-render, as a held-down arrow key would.
    foil.click();
    foil.click();
    await waitFor(() => expect(updateSecretCollectionLook).toHaveBeenCalledTimes(1));
    expect(foil).toHaveAttribute("data-disabled", "true");

    if (firstEnds === "resolve") first.resolve({ updated: 1 });
    else first.reject(new Error("offline"));
    // The second write has not even been sent yet: it is chained behind the first.
    await waitFor(() => expect(updateSecretCollectionLook).toHaveBeenCalledTimes(2));
    expect(foil).toHaveAttribute("data-disabled", "true");

    second.resolve({ updated: 1 });
    await waitFor(() => expect(foil).toHaveAttribute("data-disabled", "false"));
  });
});
