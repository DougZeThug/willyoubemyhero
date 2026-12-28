// What happens to the previews of the files that are leaving the list.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { MAX_IMAGE_BYTES } from "@/components/admin/image-limits";
import { MAX_INTRO_BYTES, MAX_LAYER_BYTES } from "@/lib/media";
import { buildIntroFile, TINY_WEBP, wrapIntroPayload } from "@/lib/intro/build-intro-file";
import { encodeUploadImageVariants } from "@/lib/image-encode";
import { storeZip } from "@/lib/zip-store";
import { CardBulkUpload } from "./card-bulk-upload";

const bulkUpload = vi.fn();
const layerUpload = vi.fn();
const introUpload = vi.fn();

vi.mock("@/lib/media.functions", () => ({
  uploadParticipantCardsBulk: (...args: unknown[]) => bulkUpload(...(args as [])),
  uploadCardLayers: (...args: unknown[]) => layerUpload(...(args as [])),
  uploadCardIntro: (...args: unknown[]) => introUpload(...(args as [])),
}));

const cardUrls = vi.hoisted(() => ({ data: undefined as Record<string, unknown> | undefined }));
vi.mock("@/hooks/use-photo-urls", () => ({ useEventCardUrls: () => cardUrls }));
const launch = vi.hoisted(() => ({
  data: undefined as { films: { players: string[] } } | undefined,
}));
vi.mock("@/hooks/use-card-launch", () => ({ useCardLaunch: () => launch }));

vi.mock("@/lib/image-encode", async (importOriginal) => ({
  // Real for the layers: what they send has to be the file's own bytes.
  untouchedDataUrl: (await importOriginal<typeof import("@/lib/image-encode")>()).untouchedDataUrl,
  // The same File keeps its name, which tells staged previews apart.
  snapshotFile: vi.fn((file: File) => Promise.resolve(file)),
  encodeUploadImageVariants: vi.fn(() => Promise.resolve({ full: "data:,", thumb: "data:," })),
}));

vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useServerFn: (fn: unknown) => fn };
});

const invalidated = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: invalidated }),
}));

vi.mock("@/components/admin-section", () => ({
  AdminSection: (props: { children: ReactNode }) => <section>{props.children}</section>,
}));

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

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

const TARGETS = [
  { id: "ep-alice", name: "Alice Ace" },
  { id: "ep-bob", name: "Bob Bison" },
];

const revoked: string[] = [];

/** A staged image whose filename auto-matches Alice on the given side. */
const png = (side: "front" | "back") =>
  new File(["x"], `alice-ace-${side}.png`, { type: "image/png" });

/** Stage `files` through the panel's hidden file input and wait for the rows. */
async function stage(files: File[]) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files } });
  await waitFor(() => expect(screen.getByRole("button", { name: /^Upload \d/ })).toBeEnabled());
}

beforeEach(() => {
  revoked.length = 0;
  launch.data = undefined;
  bulkUpload.mockReset();
  layerUpload.mockReset().mockResolvedValue({ ok: true });
  introUpload.mockReset().mockResolvedValue({ ok: true });
  cardUrls.data = undefined;
  vi.mocked(encodeUploadImageVariants).mockClear();
  // Named after the file so an assertion can say which preview was released.
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: vi.fn((f: File) => `blob:${f.name}`),
    revokeObjectURL: vi.fn((url: string) => revoked.push(url)),
  });
});

describe("previews of files that leave the staging list", () => {
  it("releases the ones that uploaded when only some of the batch failed", async () => {
    // Dropping successes was the one removal that skipped revoking, leaking each blob url.
    bulkUpload.mockResolvedValue({
      results: [
        { ok: true, eventParticipantId: "ep-alice", side: "front" },
        { ok: false, eventParticipantId: "ep-alice", side: "back", error: "storage said no" },
      ],
    });

    render(<CardBulkUpload eventId="event-1" targets={TARGETS} />);
    await stage([png("front"), png("back")]);
    await userEvent.click(screen.getByRole("button", { name: /^Upload 2/ }));

    await waitFor(() => expect(revoked).toContain("blob:alice-ace-front.png"));
    // The retryable one is still on screen, so its preview must still resolve.
    expect(revoked).not.toContain("blob:alice-ace-back.png");
    expect(screen.getByText("alice-ace-back.png")).toBeInTheDocument();
    expect(screen.queryByText("alice-ace-front.png")).not.toBeInTheDocument();
  });

  it("releases everything still staged when the panel goes away", async () => {
    // Blob urls live as long as the document, so leaving /admin mid-batch pinned every file.
    const { unmount } = render(<CardBulkUpload eventId="event-1" targets={TARGETS} />);
    await stage([png("front"), png("back")]);
    expect(revoked).toEqual([]);

    unmount();
    expect(revoked.sort()).toEqual(["blob:alice-ace-back.png", "blob:alice-ace-front.png"]);
  });
});

describe("depth files", () => {
  const webp = (name: string, body = name) => new File([body], name, { type: "image/webp" });
  const FACE_OK = { ok: true, eventParticipantId: "ep-alice", side: "front" };
  const dataUrl = (body: string) => `data:image/webp;base64,${btoa(body)}`;

  /** Stage files that may not all be ready, so the button is no signal. */
  async function drop(...files: File[]) {
    render(<CardBulkUpload eventId="event-1" targets={TARGETS} />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files } });
    await screen.findByText(files[0].name);
  }
  const button = () => screen.getByRole("button", { name: /^Upload \d/ });
  const send = () => userEvent.click(button());

  it.each([
    ["alice-maps (1).webp", "alice-backdrop (1).webp"],
    ["maps-alice.webp", "backdrop_alice.WEBP"],
    ["ALICE.MAPS.webp", "alice.webp.backdrop"],
    // Names nobody was told to use. As a face, each would delete Alice's real card.
    ["alice-maps2.webp", "alice-back-drop.webp"],
    ["aliceMap.webp", "alice%20backdrops.webp"],
  ])("sends %s and %s as layers, and never as a card face", async (maps, backdrop) => {
    await drop(webp(maps, "heights"), webp(backdrop, "scenery"));
    expect(screen.getByText("Depth map")).toBeInTheDocument();
    expect(screen.getByText("Backdrop")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "front" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "back" })).not.toBeInTheDocument();
    await send();
    await waitFor(() => expect(layerUpload).toHaveBeenCalledTimes(1));
    expect(layerUpload).toHaveBeenCalledWith({
      data: {
        eventId: "event-1",
        eventParticipantId: "ep-alice",
        maps: dataUrl("heights"),
        backdrop: dataUrl("scenery"),
      },
    });
    expect(bulkUpload).not.toHaveBeenCalled();
    expect(encodeUploadImageVariants).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(revoked.sort()).toEqual([`blob:${maps}`, `blob:${backdrop}`].sort()),
    );
    expect(screen.queryByText(maps)).not.toBeInTheDocument();
  });

  it("repairs the type of a dragged file without touching its bytes", async () => {
    const { untouchedDataUrl } =
      await vi.importActual<typeof import("@/lib/image-encode")>("@/lib/image-encode");
    const dragged = new File([new Uint8Array([0, 255, 128, 13, 10])], "a-maps.webp");
    expect(await untouchedDataUrl(dragged)).toBe("data:image/webp;base64,AP+ADQo=");
  });

  it("holds a lone half back and says which one is missing", async () => {
    await drop(webp("alice-maps.webp"), webp("bob-bison-backdrop.webp"));
    expect(screen.getByText(/missing its backdrop file/i)).toBeInTheDocument();
    expect(screen.getByText(/missing its depth map file/i)).toBeInTheDocument();
    expect(button()).toBeDisabled();
    expect(screen.getByText(/2 need attention/)).toBeInTheDocument();
  });

  it("holds the pair back when one half was staged twice", async () => {
    await drop(webp("alice-maps.webp"), webp("alice-maps (1).webp"), webp("alice-backdrop.webp"));
    expect(screen.getAllByText(/two depth map files/i)).toHaveLength(2);
    expect(button()).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Remove alice-maps (1).webp" }));
    expect(button()).toHaveTextContent("Upload 2");
  });

  it("holds the pair back while a card file that could be its new art is not going up", async () => {
    const big = png("front");
    Object.defineProperty(big, "size", { value: MAX_IMAGE_BYTES + 1 });
    const pair = [webp("alice-maps.webp"), webp("alice-backdrop.webp")];
    await drop(big, ...pair);
    expect(screen.getAllByText(/fix this player's card file first/i)).toHaveLength(2);
    expect(button()).toBeDisabled();
    cleanup();

    await drop(new File(["x"], "IMG_2041.png", { type: "image/png" }), ...pair);
    expect(screen.getAllByText(/match the card files first/i)).toHaveLength(2);
    expect(button()).toBeDisabled();
  });

  it.each([
    ["holds back a depth file", "alice-maps.webp", true],
    // A face is re-encoded before it goes, so the same size is fine.
    ["takes a card face", "alice-front.webp", false],
  ])("%s that is over what the server takes as it is", async (_label, name, tooBig) => {
    const big = webp(name);
    Object.defineProperty(big, "size", { value: MAX_LAYER_BYTES + 1 });
    await drop(big);
    if (tooBig) expect(screen.getByText(/over 6\.2 mb/i)).toBeInTheDocument();
    else expect(screen.queryByText(/over .* mb/i)).not.toBeInTheDocument();
    if (tooBig) expect(button()).toBeDisabled();
    else expect(button()).toBeEnabled();
  });

  describe("a secret card's own files", () => {
    const SECRET = "alice-ace--00000000-0000-4000-8000-00000000ce01--1767225600000";
    const pick = (...files: File[]) => {
      render(<CardBulkUpload eventId="event-1" targets={TARGETS} />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      fireEvent.change(input, { target: { files } });
    };

    // Each of these would match Alice by name, and her card's files are open to everybody.
    it.each([
      [`${SECRET}-maps.webp`, "1 depth file left out. Use Add files in Secret Cards"],
      [`${SECRET}.backdrop (1).webp`, "1 depth file left out. Use Add files in Secret Cards"],
      // Taken for Alice's, it would play a secret to the whole garden.
      [`${SECRET}-introduction.webp`, "1 introduction left out. Use Add files in Secret Cards"],
      [`${SECRET}.webp`, "1 file left out: art of a secret card you already have. Edit that card and use Replace art"], // prettier-ignore
    ])("refuses %s and points to its own button", async (name, says) => {
      pick(webp(name), webp("bob-bison.webp"));
      expect(await screen.findByText("bob-bison.webp")).toBeInTheDocument();
      expect(screen.queryByText(name)).not.toBeInTheDocument();
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error).toHaveBeenCalledWith(says);
    });

    it("says only that when nothing else was dropped", async () => {
      pick(webp(`${SECRET}-maps.webp`));
      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
      expect(toast.error).not.toHaveBeenCalledWith("No PNG, JPEG, or WebP files found");
    });

    it("still takes an ordinary photo that a phone named with an id", async () => {
      await drop(webp("alice-ace-00000000-0000-4000-8000-00000000ce01.webp"));
      expect(button()).toHaveTextContent("Upload 1");
      expect(toast.error).not.toHaveBeenCalled();
    });
  });

  it("holds back a layer that is not a WebP, which the server would refuse", async () => {
    await drop(
      new File(["x"], "alice-maps.png", { type: "image/png" }),
      webp("alice-backdrop.webp"),
    );
    expect(screen.getByText(/has to be a webp file/i)).toBeInTheDocument();
    expect(button()).toBeDisabled();
  });

  it("sends the faces first, and only the faces as faces", async () => {
    const order: string[] = [];
    bulkUpload.mockImplementation(() => {
      order.push("faces");
      return Promise.resolve({ results: [FACE_OK] });
    });
    layerUpload.mockImplementation(() => {
      order.push("layers");
      return Promise.resolve({ ok: true });
    });
    await drop(webp("alice-maps.webp"), webp("alice-backdrop.webp"), png("front"));
    await send();
    await waitFor(() => expect(order).toEqual(["faces", "layers"]));
    const [{ data }] = bulkUpload.mock.calls[0] as [{ data: { items: unknown[] } }];
    expect(data.items).toHaveLength(1);
    await waitFor(() =>
      expect(toast.success).toHaveBeenLastCalledWith("Uploaded 1 card and depth for 1 card"),
    );
  });

  it("does not send the layers of a player whose face failed, and keeps them on screen", async () => {
    bulkUpload.mockResolvedValue({
      results: [{ ...FACE_OK, ok: false, error: "storage said no" }],
    });
    await drop(
      png("front"),
      webp("alice-maps.webp"),
      webp("alice-backdrop.webp"),
      webp("bob-bison-maps.webp"),
      webp("bob-bison-backdrop.webp"),
    );
    await send();
    await waitFor(() => expect(screen.queryByText("bob-bison-maps.webp")).not.toBeInTheDocument());
    expect(layerUpload).toHaveBeenCalledTimes(1);
    expect(layerUpload.mock.calls[0][0]).toMatchObject({ data: { eventParticipantId: "ep-bob" } });
    for (const name of ["alice-ace-front.png", "alice-maps.webp", "alice-backdrop.webp"]) {
      expect(screen.getByText(name)).toBeInTheDocument();
      expect(revoked).not.toContain(`blob:${name}`);
    }
  });

  it("keeps only the layers when they fail after the face went up", async () => {
    bulkUpload.mockResolvedValue({ results: [FACE_OK] });
    layerUpload.mockRejectedValue(new Error("bucket full"));
    await drop(png("front"), webp("alice-maps.webp"), webp("alice-backdrop.webp"));
    await send();
    await waitFor(() => expect(screen.queryByText("alice-ace-front.png")).not.toBeInTheDocument());
    expect(screen.getByText("alice-maps.webp")).toBeInTheDocument();
    expect(screen.getByText("alice-backdrop.webp")).toBeInTheDocument();
    expect(revoked).toEqual(["blob:alice-ace-front.png"]);
    expect(toast.error).toHaveBeenLastCalledWith("1 of 2 failed: bucket full");

    // And the retry sends just them.
    layerUpload.mockResolvedValue({ ok: true });
    await send();
    await waitFor(() => expect(screen.queryByText("alice-maps.webp")).not.toBeInTheDocument());
    expect(bulkUpload).toHaveBeenCalledTimes(1);
  });

  it("keeps a row nobody could send when the rest of the batch goes up", async () => {
    await drop(webp("alice-maps.webp"), webp("alice-backdrop.webp"), webp("bob-bison-maps.webp"));
    await send();
    await waitFor(() => expect(screen.queryByText("alice-maps.webp")).not.toBeInTheDocument());
    expect(screen.getByText("bob-bison-maps.webp")).toBeInTheDocument();
  });
});

/** Stage files that may not all be ready, so the button is no signal. */
async function stageAny(...files: File[]) {
  render(<CardBulkUpload eventId="event-1" targets={TARGETS} />);
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files } });
  await screen.findByText(files[0].name);
}
const uploadButton = () => screen.getByRole("button", { name: /^Upload \d/ });

describe("AC 13: introductions", () => {
  const film = (name: string, bytes = buildIntroFile()) =>
    new File([bytes], name, { type: "image/webp" });
  const picture = (name: string) => film(name, TINY_WEBP.slice());
  const base64 = (bytes: Uint8Array) =>
    `data:image/webp;base64,${btoa(String.fromCharCode(...bytes))}`;

  it.each([
    "alice-ace-introduction.webp",
    "introduction-alice-ace (1).webp",
    "Alice Ace INTRO.webp",
    // Known by what is in it. As a face it would delete Alice's real card.
    "alice-ace-front.webp",
    "alice-ace.webp",
  ])("sends %s to its player as a film, and never as a card", async (name) => {
    await stageAny(film(name));
    expect(screen.getByText("Introduction")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "front" })).not.toBeInTheDocument();
    await userEvent.click(uploadButton());
    await waitFor(() => expect(introUpload).toHaveBeenCalledTimes(1));
    expect(introUpload).toHaveBeenCalledWith({
      data: {
        eventId: "event-1",
        eventParticipantId: "ep-alice",
        file: base64(buildIntroFile()),
      },
    });
    expect(bulkUpload).not.toHaveBeenCalled();
    expect(layerUpload).not.toHaveBeenCalled();
    expect(encodeUploadImageVariants).not.toHaveBeenCalled();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Uploaded 1 introduction"));
    expect(screen.queryByText(name)).not.toBeInTheDocument();
  });

  it.each([
    ["has lost its film on the way", picture("alice-ace-introduction.webp"), /send the original as a file/i], // prettier-ignore
    ["is damaged", film("alice-ace.webp", wrapIntroPayload(new Uint8Array(8))), /damaged/i],
  ])("holds back a file that %s, and says what to do", async (_label, file, says) => {
    await stageAny(file);
    expect(screen.getByText("Introduction")).toHaveTextContent(says);
    expect(uploadButton()).toBeDisabled();
  });

  it("holds back a second one for the same player, and one that is too big", async () => {
    const big = film("bob-bison-introduction.webp");
    Object.defineProperty(big, "size", { value: MAX_INTRO_BYTES + 1 });
    await stageAny(film("alice-introduction.webp"), film("alice-introduction (1).webp"), big);
    expect(screen.getAllByText(/two introductions/i)).toHaveLength(2);
    expect(screen.getByText(/over 2\.5 mb/i)).toBeInTheDocument();
    expect(uploadButton()).toBeDisabled();
  });

  it("goes after the new card it was made for, one request each", async () => {
    const order: string[] = [];
    bulkUpload.mockImplementation(async () => {
      order.push("faces");
      return { results: [{ ok: true, eventParticipantId: "ep-alice", side: "front" }] };
    });
    introUpload.mockImplementation(async ({ data }) => {
      order.push(data.eventParticipantId);
      return { ok: true };
    });
    await stageAny(
      film("alice-introduction.webp"),
      film("bob-bison-introduction.webp"),
      png("front"),
    );
    await userEvent.click(uploadButton());
    await waitFor(() => expect(order).toEqual(["faces", "ep-alice", "ep-bob"]));
    const [{ data }] = bulkUpload.mock.calls[0] as [{ data: { items: unknown[] } }];
    expect(data.items).toHaveLength(1);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Uploaded 1 card and 2 introductions"),
    );
  });

  it("waits with the player whose card did not go up", async () => {
    bulkUpload.mockResolvedValue({
      results: [{ ok: false, eventParticipantId: "ep-alice", side: "front", error: "no room" }],
    });
    await stageAny(png("front"), film("alice-introduction.webp"));
    await userEvent.click(uploadButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("1 of 1 failed: no room"));
    expect(introUpload).not.toHaveBeenCalled();
    expect(screen.getByText("alice-introduction.webp")).toBeInTheDocument();
  });

  it("stays on screen when it was refused, with the reason", async () => {
    introUpload.mockRejectedValueOnce(new Error("That card changed"));
    await stageAny(film("alice-introduction.webp"));
    await userEvent.click(uploadButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("1 of 1 failed: That card changed"),
    );
    expect(screen.getByText("alice-introduction.webp")).toBeInTheDocument();
  });
});

describe("what a card has beside its picture", () => {
  const front = (over: object = {}) => ({ large: "/card.webp", ...over });
  const LAYERS = { layers: { maps: "/m", backdrop: "/b" } };
  const INTRO = { intro: "/i" };
  const show = (alice: object | null, bob: object | null) => {
    cardUrls.data = { "ep-alice": { front: alice }, "ep-bob": { front: bob } };
    return render(<CardBulkUpload eventId="event-1" targets={TARGETS} />);
  };

  it("AC 13: says how many are covered and names who is missing", () => {
    show(front({ ...LAYERS, ...INTRO }), front(LAYERS));
    expect(
      screen.getByText("Layered look on 2 of 2 cards. Introductions on 1 of 2: missing Bob Bison."),
    ).toBeInTheDocument();
  });

  // Up, and in no player's answer until the launch: read as missing, it would be sent again.
  it("counts an introduction that waits for the launch, and says that it waits", () => {
    launch.data = { films: { players: ["ep-bob"] } };
    show(front({ ...LAYERS, ...INTRO }), front(LAYERS));
    expect(
      screen.getByText(
        "Layered look on 2 of 2 cards. Introductions on 2 of 2. 1 waiting for the launch.",
      ),
    ).toBeInTheDocument();
  });

  it("takes a zip of them", async () => {
    const film = new File([buildIntroFile()], "alice-introduction.webp", { type: "image/webp" });
    const zip = await storeZip([{ name: film.name, blob: film }]);
    render(<CardBulkUpload eventId="event-1" targets={TARGETS} />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([zip], "films.zip")] } });
    expect(await screen.findByText(film.name)).toBeInTheDocument();
    await userEvent.click(uploadButton());
    await waitFor(() => expect(introUpload).toHaveBeenCalledOnce());
  });

  // Unpacked in the same moment, two files of one name and size are told apart by their folder.
  it("keeps two files of one name in two folders of a zip apart", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1);
    const film = new File([buildIntroFile()], "who.webp", { type: "image/webp" });
    const zip = await storeZip(["a", "b"].map((folder) => ({ name: `${folder}/who.webp`, blob: film }))); // prettier-ignore
    render(<CardBulkUpload eventId="event-1" targets={TARGETS} />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([zip], "films.zip")] } });
    const [first, second] = await screen.findAllByRole("combobox", { name: "Player for who.webp" });
    await userEvent.selectOptions(first!, "ep-bob");
    expect(first).toHaveValue("ep-bob");
    expect(second).toHaveValue("");
  });

  it("does not count somebody with no card yet, and says nothing before there is one", () => {
    const { unmount } = show(front(), null);
    expect(
      screen.getByText(
        "Layered look on 0 of 1 cards: missing Alice Ace. Introductions on 0 of 1: missing Alice Ace.",
      ),
    ).toBeInTheDocument();
    unmount();
    show(null, null);
    expect(screen.queryByText(/Layered look/)).not.toBeInTheDocument();
  });

  it("asks for the card urls again after an upload, which is what the line is read from", async () => {
    await stageAny(new File([buildIntroFile()], "alice-introduction.webp", { type: "image/webp" }));
    await userEvent.click(uploadButton());
    await waitFor(() =>
      expect(invalidated).toHaveBeenCalledWith({ queryKey: ["card-urls", "event-1"] }),
    );
  });

  it("warns that a new front takes the depth and introduction of the old one with it", async () => {
    cardUrls.data = { "ep-alice": { front: front({ ...LAYERS, ...INTRO }) } };
    await stageAny(png("front"), png("back"));
    expect(
      screen.getAllByText("Replacing this card also removes its depth and introduction."),
    ).toHaveLength(1);
  });

  it("does not warn about what is being replaced in the same batch", async () => {
    cardUrls.data = { "ep-alice": { front: front({ ...LAYERS, ...INTRO }) } };
    await stageAny(
      png("front"),
      new File([buildIntroFile()], "alice-introduction.webp", { type: "image/webp" }),
    );
    expect(screen.getByText("Replacing this card also removes its depth.")).toBeInTheDocument();
  });
});
