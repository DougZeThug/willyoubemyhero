// The commissioner's round trip for depth and introductions: what is sent, what is left out and
// named, and that the list is read again however the run ended.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { createQueryWrapper } from "@/test/query";
import { exportName } from "@/lib/art-export";
import { buildIntroFile, TINY_WEBP, wrapIntroPayload } from "@/lib/intro/build-intro-file";
import { secretCardsKey } from "@/lib/query-keys";
import { saveBlob } from "@/lib/save-blob";
import { storeZip } from "@/lib/zip-store";
import type { SecretCardAdminRow } from "./secret-card-tile";
import { SecretDepthFiles } from "./secret-depth-files";

const getSecretArtFiles = vi.fn();
const uploadSecretCardArt = vi.fn();
const uploadSecretCardLayers = vi.fn();
const uploadSecretCardIntro = vi.fn();
vi.mock("@/lib/secret-cards.functions", () => ({
  getSecretArtFiles: (...args: unknown[]) => getSecretArtFiles(...args),
  uploadSecretCardArt: (...args: unknown[]) => uploadSecretCardArt(...args),
  uploadSecretCardLayers: (...args: unknown[]) => uploadSecretCardLayers(...args),
  uploadSecretCardIntro: (...args: unknown[]) => uploadSecretCardIntro(...args),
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
  ({ id, name, hasArt: true, hasDepth: false, hasIntro: false, ...over }) as SecretCardAdminRow;
const CARDS = [card(GARY, "Gary"), card(TUCKER, "Tucker", { hasDepth: true })];

const named = (id: string, kind: string, body: BlobPart) => {
  const name = exportName({ id, name: "x", version: "7", ext: "webp" });
  return new File([body], name.replace(".webp", `-${kind}.webp`), { type: "image/webp" });
};
const half = (id: string, kind: "maps" | "backdrop") => named(id, kind, `${kind} of ${id}`);
const pair = (id: string) => [half(id, "maps"), half(id, "backdrop")];
const FILM = buildIntroFile();
const film = (id: string, bytes = FILM) => named(id, "introduction", bytes);
const dataUrl = (body: string) => `data:image/webp;base64,${btoa(body)}`;

function show(cards = CARDS) {
  const { wrapper, client } = createQueryWrapper();
  const refetched = vi.spyOn(client, "invalidateQueries");
  render(<SecretDepthFiles cards={cards} />, { wrapper });
  return { refetched };
}
const add = (files: File[]) =>
  userEvent.upload(screen.getByLabelText("Depth files and introductions"), files);

beforeEach(() => {
  getSecretArtFiles.mockReset();
  uploadSecretCardArt.mockReset().mockResolvedValue({ ok: true });
  uploadSecretCardLayers.mockReset().mockResolvedValue({ ok: true });
  uploadSecretCardIntro.mockReset().mockResolvedValue({ ok: true });
});

describe("the count", () => {
  const FILMED = card(ANNA, "Anna", { hasDepth: true, hasIntro: true });
  it.each([
    ["counts cards with art", CARDS, "Depth on 1 of 2 cards · Introductions on 0"],
    ["counts films by themselves", [...CARDS, FILMED], "Depth on 2 of 3 cards · Introductions on 1"], // prettier-ignore
    ["leaves out a card with no art", [...CARDS, card("c", "C", { hasArt: false })], "Depth on 1 of 2 cards · Introductions on 0"], // prettier-ignore
    ["is hidden when storage could not be asked", [CARDS[0], card(TUCKER, "Tucker", { hasDepth: null, hasIntro: null })], null], // prettier-ignore
    ["is hidden with no art at all", [], null],
  ])("%s", (_label, cards, text) => {
    show(cards);
    if (text) expect(screen.getByText(text)).toBeInTheDocument();
    else expect(screen.queryByText(/^Depth on/)).not.toBeInTheDocument();
  });
});

describe("adding files", () => {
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
    expect(await screen.findByText("Uploading 1 of 2. Keep this page open.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add files" })).toBeDisabled();
    finish();
    await waitFor(() => expect(screen.queryByText(/^Uploading/)).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Add files" })).toBeEnabled();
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
    const files = [...pair(GARY), film(TUCKER), dead, half(ANNA, "backdrop")];
    for (const file of files) {
      const read = file.arrayBuffer.bind(file);
      file.arrayBuffer = () => {
        events.push("read");
        return file === dead ? Promise.reject(new Error("NotReadableError")) : read();
      };
    }
    for (const upload of [uploadSecretCardLayers, uploadSecretCardIntro]) {
      upload.mockImplementation(() => {
        events.push("upload");
        return Promise.resolve({ ok: true });
      });
    }
    show([...CARDS, card(ANNA, "Anna")]);
    await add(files);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Added depth to 1 card and 1 introduction, but not everything went up",
      ),
    );
    expect(screen.getByText(/^Anna: Couldn't read/)).toBeInTheDocument();
    expect(events).toEqual([...files.map(() => "read"), "upload", "upload"]);
  });

  it("sends a film's own bytes, one request each, beside the pairs of the same pile", async () => {
    show([...CARDS, card(ANNA, "Anna")]);
    await add([film(GARY), ...pair(TUCKER), film(TUCKER), film(ANNA)]);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Added depth to 1 card and 3 introductions"),
    );
    expect(uploadSecretCardLayers).toHaveBeenCalledTimes(1);
    const file = dataUrl(String.fromCharCode(...FILM));
    expect(uploadSecretCardIntro.mock.calls).toEqual(
      [GARY, TUCKER, ANNA].map((id) => [{ data: { id, version: "7", file } }]),
    );
  });

  it("takes a zip of them", async () => {
    show();
    const zip = await storeZip([film(GARY), film(TUCKER)].map((f) => ({ name: f.name, blob: f })));
    await add([new File([zip], "films.zip", { type: "application/zip" })]);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Added 2 introductions"));
  });

  describe("new art for a card", () => {
    const whole = (id: string) => [film(id), ...pair(id), named(id, "new-art", `art of ${id}`)];
    // jsdom opens no pictures.
    const opens = vi.fn();
    beforeEach(() => {
      opens.mockReset().mockResolvedValue({ width: 1, height: 1, close: () => undefined });
      vi.stubGlobal("createImageBitmap", opens);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("sends the art first and then what was made from it, all with the version in the names", async () => {
      const order: string[] = [];
      for (const [name, fn] of Object.entries({
        art: uploadSecretCardArt,
        depth: uploadSecretCardLayers,
        film: uploadSecretCardIntro,
      })) {
        fn.mockImplementation(({ data }: { data: { id: string; version: string } }) => {
          order.push(`${name} ${data.id} ${data.version}`);
          return Promise.resolve({ ok: true });
        });
      }
      show();
      await add([film(TUCKER), ...whole(GARY)]);
      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith("Added new art to 1 card and 1 introduction"),
      );
      expect(order).toEqual([
        `art ${GARY} 7`,
        `depth ${GARY} 7`,
        `film ${GARY} 7`,
        `film ${TUCKER} 7`,
      ]);
      expect(uploadSecretCardArt.mock.calls[0][0].data.dataUrl).toBe(dataUrl(`art of ${GARY}`));
    });

    it("keeps the art back when its film is broken, so the card keeps what it has", async () => {
      show();
      const [, ...rest] = whole(GARY);
      await add([film(GARY, TINY_WEBP.slice()), ...rest]);
      expect(await screen.findByText(/^Gary: Only the picture is left/)).toBeInTheDocument();
      expect(uploadSecretCardArt).not.toHaveBeenCalled();
    });

    it("keeps the art back when a film is called its backdrop", async () => {
      show();
      const [intro, maps, , art] = whole(GARY);
      await add([intro, maps, named(GARY, "backdrop", FILM), art]);
      expect(
        await screen.findByText("Gary: the backdrop is an introduction, not a picture"),
      ).toBeInTheDocument();
      expect(uploadSecretCardArt).not.toHaveBeenCalled();
    });

    it("sends nothing after art that was refused", async () => {
      uploadSecretCardArt.mockRejectedValue(new Error("This card has newer art already."));
      show();
      await add(whole(GARY));
      expect(await screen.findByText("Gary: This card has newer art already.")).toBeInTheDocument();
      expect(uploadSecretCardLayers).not.toHaveBeenCalled();
      expect(uploadSecretCardIntro).not.toHaveBeenCalled();
    });

    it("says to add them again when the rest does not follow the art", async () => {
      uploadSecretCardIntro.mockRejectedValue(new Error("offline"));
      show();
      await add(whole(GARY));
      expect(
        await screen.findByText(
          "Gary: its new art is up without all that goes with it. Add its files again: offline",
        ),
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "Added new art to 1 card, but not everything went up",
        ),
      );
    });
  });

  it("says only introductions when that is all it was", async () => {
    show();
    await add([film(GARY), film(TUCKER)]);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Added 2 introductions"));
    expect(uploadSecretCardLayers).not.toHaveBeenCalled();
  });

  it("names a film that is gone or broken before anything is sent", async () => {
    let finish: () => void = () => undefined;
    uploadSecretCardIntro.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    show([...CARDS, card(ANNA, "Anna")]);
    await add([
      film(GARY, TINY_WEBP.slice()),
      film(TUCKER, wrapIntroPayload(new Uint8Array(8))),
      film(ANNA),
    ]);
    // Both lines are up while the good one is still on its way, which is the only one sent.
    expect(await screen.findByText("Uploading 1 of 1. Keep this page open.")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Gary: Only the picture is left in this file. Send the original as a file, not as a photo",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Tucker: This file is damaged. Download it again")).toBeInTheDocument();
    finish();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Added 1 introduction, but not everything went up"),
    );
    expect(uploadSecretCardIntro).toHaveBeenCalledTimes(1);
    expect(uploadSecretCardIntro.mock.calls[0][0]).toMatchObject({ data: { id: ANNA } });
  });

  it("says that nothing was added when every file failed, card by card", async () => {
    uploadSecretCardLayers.mockRejectedValue(new Error("offline"));
    uploadSecretCardIntro.mockRejectedValue(new Error("offline"));
    show();
    await add([...pair(GARY), film(GARY)]);
    // The same card twice: once for its depth, once for its film.
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Nothing was added"));
    expect(await screen.findAllByText("Gary: offline")).toHaveLength(2);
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
