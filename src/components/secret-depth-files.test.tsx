// The commissioner's round trip for depth: what is sent, what is left out and named, and that the
// list is read again however the run ended.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { createQueryWrapper } from "@/test/query";
import { exportName } from "@/lib/art-export";
import { secretCardsKey } from "@/lib/query-keys";
import { saveBlob } from "@/lib/save-blob";
import type { SecretCardAdminRow } from "./secret-card-tile";
import { SecretDepthFiles } from "./secret-depth-files";

const getSecretArtFiles = vi.fn();
const uploadSecretCardLayers = vi.fn();
vi.mock("@/lib/secret-cards.functions", () => ({
  getSecretArtFiles: (...args: unknown[]) => getSecretArtFiles(...args),
  uploadSecretCardLayers: (...args: unknown[]) => uploadSecretCardLayers(...args),
}));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@/lib/save-blob", () => ({ saveBlob: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const GARY = "00000000-0000-4000-8000-00000000ce01";
const TUCKER = "00000000-0000-4000-8000-00000000ce02";
const ANNA = "00000000-0000-4000-8000-00000000ce03";

const card = (id: string, name: string, over: Partial<SecretCardAdminRow> = {}) =>
  ({ id, name, hasArt: true, hasDepth: false, ...over }) as SecretCardAdminRow;
const CARDS = [card(GARY, "Gary"), card(TUCKER, "Tucker", { hasDepth: true })];

const half = (id: string, kind: "maps" | "backdrop") => {
  const name = exportName({ id, name: "x", version: "7", ext: "webp" });
  return new File([`${kind} of ${id}`], name.replace(".webp", `-${kind}.webp`), {
    type: "image/webp",
  });
};
const pair = (id: string) => [half(id, "maps"), half(id, "backdrop")];
const dataUrl = (body: string) => `data:image/webp;base64,${btoa(body)}`;

function show(cards = CARDS) {
  const { wrapper, client } = createQueryWrapper();
  const refetched = vi.spyOn(client, "invalidateQueries");
  render(<SecretDepthFiles cards={cards} />, { wrapper });
  return { refetched };
}
const add = (files: File[]) => userEvent.upload(screen.getByLabelText("Depth files"), files);

beforeEach(() => {
  getSecretArtFiles.mockReset();
  uploadSecretCardLayers.mockReset().mockResolvedValue({ ok: true });
});

describe("the count", () => {
  it.each([
    ["counts cards with art", CARDS, "Depth on 1 of 2 cards"],
    ["leaves out a card with no art", [...CARDS, card("c", "C", { hasArt: false })], "Depth on 1 of 2 cards"], // prettier-ignore
    ["is hidden when storage could not be asked", [CARDS[0], card(TUCKER, "Tucker", { hasDepth: null })], null], // prettier-ignore
    ["is hidden with no art at all", [], null],
  ])("%s", (_label, cards, text) => {
    show(cards);
    if (text) expect(screen.getByText(text)).toBeInTheDocument();
    else expect(screen.queryByText(/^Depth on/)).not.toBeInTheDocument();
  });
});

describe("adding depth files", () => {
  it("sends one card's own bytes per request, with the art they were made from", async () => {
    const { refetched } = show();
    await add([...pair(GARY), ...pair(TUCKER).reverse()]);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Added depth to 2 cards"));
    expect(uploadSecretCardLayers.mock.calls).toEqual(
      [GARY, TUCKER].map((id) => [
        {
          data: {
            id,
            version: "7",
            maps: dataUrl(`maps of ${id}`),
            backdrop: dataUrl(`backdrop of ${id}`),
          },
        },
      ]),
    );
    expect(refetched).toHaveBeenCalledWith({ queryKey: secretCardsKey() });
  });

  it("says how far it is, and takes no second batch meanwhile", async () => {
    let finish: () => void = () => undefined;
    uploadSecretCardLayers.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    show();
    await add([...pair(GARY), ...pair(TUCKER)]);
    expect(await screen.findByText("Uploading 1 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add depth files" })).toBeDisabled();
    finish();
    await waitFor(() => expect(screen.queryByText(/^Uploading/)).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Add depth files" })).toBeEnabled();
  });

  it("carries on past a card that fails, names it, and reads the list again", async () => {
    uploadSecretCardLayers.mockRejectedValueOnce(
      new Error("This card's art has changed since. Download it again."),
    );
    const { refetched } = show();
    await add([...pair(GARY), ...pair(TUCKER)]);
    expect(
      await screen.findByText("Gary: This card's art has changed since. Download it again."),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Added depth to 1 card, but not everything went up"),
    );
    expect(uploadSecretCardLayers).toHaveBeenCalledTimes(2);
    expect(refetched).toHaveBeenCalledTimes(1);
  });

  it("has copied every file before the first upload, and names one it cannot read", async () => {
    // Android can take a picked file back while the cards before it are still going up.
    const events: string[] = [];
    const dead = half(ANNA, "maps");
    const files = [...pair(GARY), ...pair(TUCKER), dead, half(ANNA, "backdrop")];
    for (const file of files) {
      const read = file.arrayBuffer.bind(file);
      file.arrayBuffer = () => {
        events.push("read");
        return file === dead ? Promise.reject(new Error("NotReadableError")) : read();
      };
    }
    uploadSecretCardLayers.mockImplementation(() => {
      events.push("upload");
      return Promise.resolve({ ok: true });
    });
    show([...CARDS, card(ANNA, "Anna")]);
    await add(files);
    expect(await screen.findByText(/^Anna: Couldn't read/)).toBeInTheDocument();
    expect(events).toEqual([...files.map(() => "read"), "upload", "upload"]);
    expect(toast.error).toHaveBeenCalledWith("Added depth to 2 cards, but not everything went up");
  });

  it("names what it left out and still sends the rest", async () => {
    const stranger = "00000000-0000-4000-8000-00000000ffff";
    show();
    await add([half(GARY, "maps"), half(stranger, "maps"), ...pair(TUCKER)]);
    expect(await screen.findByText("Gary: missing its backdrop file")).toBeInTheDocument();
    expect(screen.getByText(/no card with that id/)).toBeInTheDocument();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(uploadSecretCardLayers).toHaveBeenCalledTimes(1);
    expect(uploadSecretCardLayers.mock.calls[0][0]).toMatchObject({ data: { id: TUCKER } });
  });
});

describe("downloading the art", () => {
  const file = (id: string, name: string, url: string | null) => ({
    id,
    name,
    version: "7",
    ext: "webp",
    url,
  });
  const download = () => userEvent.click(screen.getByRole("button", { name: "Download art" }));

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve({ ok: true, blob: () => Promise.resolve(new Blob(["art"])) })),
    );
    return () => vi.unstubAllGlobals();
  });

  it("saves one zip", async () => {
    getSecretArtFiles.mockResolvedValue([file(GARY, "Gary", "https://signed/gary")]);
    show();
    await download();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Saved the art of 1 card"));
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), "secret-card-art.zip");
  });

  it("names a card that is missing from it, and saves the rest", async () => {
    getSecretArtFiles.mockResolvedValue([
      file(GARY, "Gary", null),
      file(TUCKER, "Tucker", "https://signed/tucker"),
    ]);
    show();
    await download();
    expect(await screen.findByText("Gary: could not be downloaded")).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith("1 card missing from the download");
    expect(saveBlob).toHaveBeenCalledTimes(1);
  });
});
