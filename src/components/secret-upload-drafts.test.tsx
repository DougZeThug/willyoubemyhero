// Uploading new cards. A card somebody has pulled cannot be taken back, so what this screen
// promises ("they wait") is sent with every card, and nothing goes up before it knows.
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { useAdminAction } from "@/hooks/use-admin-action";
import type { CardLaunch } from "@/lib/card-launch";
import type { SecretCollection } from "@/lib/secret-cards";
import { storeZip } from "@/lib/zip-store";
import { createQueryWrapper } from "@/test/query";
import { SecretUploadDrafts, type Draft } from "./secret-upload-drafts";

const fns = vi.hoisted(() => ({
  createSecretCards: vi.fn(),
  uploadSecretCardLayers: vi.fn(),
  uploadSecretCardIntro: vi.fn(),
}));
vi.mock("@/lib/secret-cards.functions", () => fns);
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: (fn: unknown) => fn,
}));
// jsdom has no canvas; which file was sent is what these tests are about.
vi.mock("@/lib/image-encode", () => ({
  snapshotFile: async (file: File) => file,
  encodeUploadImage: async (file: File) => `art:${file.name}`,
  untouchedDataUrl: async (file: File) => `file:${file.name}`,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const SETS = [
  { id: "pets", label: "Hero Pets" },
  { id: "party", label: "Garden Party" },
] as SecretCollection[];
const waiting: CardLaunch = {
  ready: true,
  goesLiveAt: "2999-01-01T05:01:00Z",
  backUrl: null,
  packs: [],
  films: { players: [], secrets: 0 },
};

type Sent = { waits: boolean; cards: { id: string; name: string; collection?: string }[] };
const sent = () => fns.createSecretCards.mock.calls.map(([arg]) => (arg as { data: Sent }).data);

function Harness({ launch }: { launch: CardLaunch | undefined }) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const { busy, run } = useAdminAction();
  return (
    <SecretUploadDrafts
      drafts={drafts}
      setDrafts={setDrafts}
      pickerSets={SETS}
      launch={launch}
      busy={busy}
      run={run}
    />
  );
}
const mount = (launch: CardLaunch | undefined = waiting) =>
  render(<Harness launch={launch} />, { wrapper: createQueryWrapper().wrapper });

const zipOf = async (...names: string[]) =>
  new File([await storeZip(names.map((name) => ({ name, blob: new Blob([name]) })))], "cards.zip", {
    type: "application/zip",
  });
async function drop(...files: File[]) {
  const input = document.querySelector('input[type="file"][multiple]') as HTMLInputElement;
  await userEvent.upload(input, files);
}
const png = (name: string) => new File([name], name, { type: "image/png" });
const addButton = (n: number) =>
  screen.findAllByRole("button", { name: `Add ${n} to the set` }).then((all) => all[0]!);

const GARY = "Hero Pets/Gary the Grill";

beforeEach(() => {
  fns.createSecretCards.mockReset().mockImplementation(async ({ data }: { data: Sent }) => {
    const { id, name } = data.cards[0]!;
    return { results: [{ ok: true, id, name, version: "7", already: false, hasArt: true }] };
  });
  fns.uploadSecretCardLayers.mockReset().mockResolvedValue({ ok: true });
  fns.uploadSecretCardIntro.mockReset().mockResolvedValue({ ok: true });
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

describe("a zip of new cards", () => {
  it("adds every card with its depth and film, into the set its folder is named after", async () => {
    mount();
    await drop(
      await zipOf(
        `${GARY}.webp`,
        `${GARY}-maps.webp`,
        `${GARY}-backdrop.webp`,
        `${GARY}-introduction.webp`,
        "garden party/KJ.webp",
      ),
    );
    expect(await screen.findByText("With its depth and introduction")).toBeVisible();
    await userEvent.click(await addButton(2));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("2 added to the set"));

    // One request per card: ninety in one is more than a request can carry.
    expect(sent().map((s) => s.cards.length)).toEqual([1, 1]);
    expect(sent().map((s) => [s.cards[0]!.name, s.cards[0]!.collection])).toEqual([
      ["Gary the Grill", "pets"],
      ["KJ", "party"],
    ]);
    const id = sent()[0]!.cards[0]!.id;
    expect(fns.uploadSecretCardLayers).toHaveBeenCalledExactlyOnceWith({
      data: {
        id,
        version: "7",
        maps: "file:Gary the Grill-maps.webp",
        backdrop: "file:Gary the Grill-backdrop.webp",
      },
    });
    expect(fns.uploadSecretCardIntro).toHaveBeenCalledExactlyOnceWith({
      data: { id, version: "7", file: "file:Gary the Grill-introduction.webp" },
    });
    expect(screen.queryByLabelText(/^Name for/)).toBeNull();
  });

  it("says when a folder names no set, and files its cards as unsorted", async () => {
    mount();
    await drop(await zipOf("Hero Fish/Bean.webp"));
    expect(await screen.findByLabelText("Set for Bean.webp")).toHaveValue("");
    expect(toast.error).toHaveBeenCalledWith("There is no set called Hero Fish");
  });

  it("refuses a file that is no zip, and says so", async () => {
    mount();
    await drop(new File(["words"], "cards.zip", { type: "application/zip" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("That is not a zip this app can read."),
    );
  });

  it("stages the same picture once, however often it is dropped", async () => {
    mount();
    await drop(await zipOf(`${GARY}.webp`));
    await addButton(1);
    await drop(await zipOf(`${GARY}.webp`));
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(2));
    await addButton(1);
    expect(screen.getAllByLabelText(/^Name for/)).toHaveLength(1);
  });
});

describe("a batch that does not all get through", () => {
  it("keeps the failed card staged and sends only that one again", async () => {
    fns.createSecretCards.mockRejectedValueOnce(new Error("offline"));
    mount();
    await drop(png("gary.png"), png("dana.png"));
    await userEvent.click(await addButton(2));
    expect(within(await screen.findByRole("alert")).getByText("Gary: offline")).toBeVisible();
    expect(screen.getAllByLabelText(/^Name for/)).toHaveLength(1);
    await userEvent.click(await addButton(1));
    await waitFor(() => expect(screen.queryByLabelText(/^Name for/)).toBeNull());
    const names = sent().map((s) => s.cards[0]!.name);
    expect(names).toEqual(["Gary", "Dana", "Gary"]);
    // The same id both times, which is what keeps it one card if the first did get through.
    expect(sent()[2]!.cards[0]!.id).toBe(sent()[0]!.cards[0]!.id);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps a card staged when its depth failed, though the card itself is in", async () => {
    fns.uploadSecretCardLayers.mockRejectedValueOnce(new Error("too large"));
    mount();
    await drop(await zipOf(`${GARY}.webp`, `${GARY}-maps.webp`, `${GARY}-backdrop.webp`));
    await userEvent.click(await addButton(1));
    expect(await screen.findByText("Gary the Grill: too large")).toBeVisible();
    await addButton(1);
  });

  it("says that half of a card's depth is missing", async () => {
    mount();
    await drop(await zipOf(`${GARY}.webp`, `${GARY}-maps.webp`));
    await userEvent.click(await addButton(1));
    expect(await screen.findByText(/only half of its depth/)).toBeVisible();
    expect(fns.uploadSecretCardLayers).not.toHaveBeenCalled();
  });

  it("takes the half that was missing from a second drop, and keeps what was typed", async () => {
    mount();
    await drop(await zipOf(`${GARY}.webp`, `${GARY}-maps.webp`));
    const name = await screen.findByLabelText("Name for Gary the Grill.webp");
    await userEvent.clear(name);
    await userEvent.type(name, "Gary");
    await drop(await zipOf(`${GARY}.webp`, `${GARY}-backdrop.webp`));
    expect(await screen.findByText("With its depth")).toBeVisible();
    await userEvent.click(await addButton(1));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("1 added to the set"));
    expect(sent()[0]!.cards[0]!.name).toBe("Gary");
    expect(fns.uploadSecretCardLayers).toHaveBeenCalledOnce();
  });

  it("adds nothing to a card whose art was replaced since", async () => {
    fns.createSecretCards.mockResolvedValue({
      results: [{ ok: true, id: "x", name: "Gary", version: null, already: true, hasArt: true }],
    });
    mount();
    await drop(await zipOf(`${GARY}.webp`, `${GARY}-introduction.webp`));
    await userEvent.click(await addButton(1));
    expect(await screen.findByText(/its art was replaced since/)).toBeVisible();
    expect(fns.uploadSecretCardIntro).not.toHaveBeenCalled();
  });

  it("counts cards that were there already apart from new ones", async () => {
    fns.createSecretCards.mockResolvedValue({
      results: [{ ok: true, id: "x", name: "Gary", version: "7", already: true, hasArt: true }],
    });
    mount();
    await drop(png("gary.png"));
    await userEvent.click(await addButton(1));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("0 added to the set, 1 already there"),
    );
  });
});

describe("whether a new card waits", () => {
  it("says when it goes into packs, and holds the server to it", async () => {
    mount();
    expect(screen.getByText("New cards wait, and go into packs on January 1, 2999 at 12:01 AM, New York time.")).toBeVisible(); // prettier-ignore
    await drop(png("gary.png"));
    await userEvent.click(await addButton(1));
    await waitFor(() => expect(sent()[0]).toMatchObject({ waits: true }));
  });

  it("asks for no waiting when nothing is planned, and says what that means", async () => {
    mount({ ...waiting, goesLiveAt: null });
    expect(screen.getByText(/go into packs as soon as they are added/)).toBeVisible();
    await drop(png("gary.png"));
    await userEvent.click(await addButton(1));
    await waitFor(() => expect(sent()[0]).toMatchObject({ waits: false }));
  });

  it.each([
    ["it is not known yet", undefined, /Checking when/],
    ["the script has not been run", { ...waiting, ready: false, goesLiveAt: null }, /Run the launch script/], // prettier-ignore
  ])("lets nothing up while %s", async (_, launch, says) => {
    render(<Harness launch={launch} />, { wrapper: createQueryWrapper().wrapper });
    expect(screen.getByText(says)).toBeVisible();
    await drop(png("gary.png"));
    expect(await addButton(1)).toBeDisabled();
  });
});
