// The commissioner's zip, read back by a parser that shares no code with the writer, and the
// sorting of the files that come back.
import { crc32 } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { exportName } from "./art-export";
import { MAX_IMAGE_DATA_URL_LENGTH, MAX_INTRO_BYTES, MAX_LAYER_BYTES } from "./media";
import { sortCardFiles, zipArt, type ArtFile } from "./secret-depth";

const ID_A = "00000000-0000-4000-8000-00000000ce01";
const ID_B = "00000000-0000-4000-8000-00000000ce02";

/** Every entry the central directory lists, with the bytes its local header leads to. */
async function unzip(zip: Blob) {
  const bytes = new Uint8Array(await zip.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const text = (at: number, length: number) =>
    new TextDecoder().decode(bytes.slice(at, at + length));
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  let at = view.getUint32(end + 16, true);
  // The directory has to end exactly where the closing record starts.
  expect(at + view.getUint32(end + 12, true)).toBe(end);
  return Array.from({ length: view.getUint16(end + 10, true) }, () => {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const [crc, size, nameLength] = [16, 24, 28].map((field) =>
      field === 28 ? view.getUint16(at + field, true) : view.getUint32(at + field, true),
    );
    const local = view.getUint32(at + 42, true);
    const name = text(at + 46, nameLength);
    at += 46 + nameLength;
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    expect(view.getUint16(local + 8, true)).toBe(0);
    expect(view.getUint32(local + 14, true)).toBe(crc);
    expect(text(local + 30, nameLength)).toBe(name);
    const start = local + 30 + nameLength;
    return { name, crc, data: bytes.slice(start, start + size) };
  });
}

const art = (id: string, over: Partial<ArtFile> = {}): ArtFile => ({
  id,
  name: "Gary",
  version: "1",
  ext: "webp",
  url: `https://signed/${id}`,
  ...over,
});
const bytesOf = (url: string) => new TextEncoder().encode(`art behind ${url}\0\xff`);
const serve = (answer: (url: string) => Partial<Response>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => Promise.resolve(answer(url))),
  );
const found = (url: string) => ({
  ok: true,
  blob: () => Promise.resolve(new Blob([bytesOf(url)])),
});
const quiet = () => undefined;

afterEach(() => vi.unstubAllGlobals());

describe("zipArt", () => {
  it("packs every picture byte for byte, two cards of one name included", async () => {
    serve(found);
    const { zip, saved, failed } = await zipArt([art(ID_A), art(ID_B, { ext: "png" })], quiet);
    expect([saved, failed]).toEqual([2, []]);
    if (!zip) throw new Error("no zip");
    const entries = await unzip(zip);
    expect(entries.map((entry) => entry.name)).toEqual([
      `gary--${ID_A}--1.webp`,
      `gary--${ID_B}--1.png`,
    ]);
    for (const [index, id] of [ID_A, ID_B].entries()) {
      const expected = bytesOf(`https://signed/${id}`);
      expect([...entries[index].data]).toEqual([...expected]);
      expect(entries[index].crc).toBe(crc32(expected));
    }
  });

  it.each([
    ["was never signed", null, found],
    [
      "is a 404 with a body",
      "https://signed/gone",
      () => ({ ok: false, status: 404, blob: () => Promise.resolve(new Blob(["not found"])) }),
    ],
    [
      "does not arrive",
      "https://signed/gone",
      () => {
        throw new Error("offline");
      },
    ],
  ])("saves the rest and names the card whose picture %s", async (_label, url, answer) => {
    serve((asked) => (asked === "https://signed/gone" ? answer(asked) : found(asked)));
    const files = [art(ID_A, { name: "Tucker", url }), art(ID_B)];
    const { zip, saved, failed } = await zipArt(files, quiet);
    expect(saved).toBe(1);
    expect(failed).toEqual([{ key: ID_A, text: "Tucker: could not be downloaded" }]);
    if (!zip) throw new Error("no zip");
    expect((await unzip(zip)).map((entry) => entry.name)).toEqual([`gary--${ID_B}--1.webp`]);
  });

  it("makes no empty zip, and never asks for more than four at once", async () => {
    let open = 0;
    let most = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        open += 1;
        most = Math.max(most, open);
        await new Promise((resolve) => setTimeout(resolve, 1));
        open -= 1;
        return { ok: false };
      }),
    );
    const done: number[] = [];
    const files = Array.from({ length: 9 }, (_, i) => art(`card-${i}`));
    expect((await zipArt(files, (n) => done.push(n))).zip).toBeNull();
    expect(most).toBe(4);
    expect(done).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe("sortCardFiles", () => {
  const CARDS = [
    { id: ID_A, name: "Gary" },
    { id: ID_B, name: "Tucker" },
  ];
  const file = (id: string, tail: string, type = "image/webp") => {
    const name = exportName({ id, name: "Gary", version: "7", ext: "webp" });
    return new File(["x"], name.replace(".webp", tail), { type });
  };
  const maps = (id: string) => file(id, "-maps.webp");
  const backdrop = (id: string) => file(id, "-backdrop.webp");
  const film = (id: string) => file(id, "-introduction.webp");
  const newArt = (id: string) => file(id, "-new-art.webp");
  const sized = (picked: File, size: number) => Object.defineProperty(picked, "size", { value: size }); // prettier-ignore

  it("pairs by the id in the name, whatever card the rest of it sounds like", () => {
    const { pairs, problems } = sortCardFiles([backdrop(ID_B), maps(ID_B)], CARDS);
    expect(problems).toEqual([]);
    expect(pairs).toEqual([
      expect.objectContaining({ id: ID_B, name: "Tucker", version: "7", maps: expect.any(File) }),
    ]);
  });

  it("takes films in the same pile, with a pair or without one", () => {
    const { pairs, intros, problems } = sortCardFiles(
      [film(ID_B), maps(ID_A), film(ID_A), backdrop(ID_A)],
      CARDS,
    );
    expect(problems).toEqual([]);
    expect(pairs.map((pair) => pair.id)).toEqual([ID_A]);
    expect(intros).toEqual([
      { id: ID_B, name: "Tucker", version: "7", film: expect.any(File) },
      { id: ID_A, name: "Gary", version: "7", film: expect.any(File) },
    ]);
  });

  it("keeps new art together with all that was made from it", () => {
    const { replacements, pairs, intros, problems } = sortCardFiles(
      [film(ID_A), maps(ID_A), newArt(ID_A), backdrop(ID_A), film(ID_B)],
      CARDS,
    );
    expect(problems).toEqual([]);
    const [art, one] = [expect.any(File), { id: ID_A, name: "Gary", version: "7" }];
    expect(replacements).toEqual([{ ...one, art, maps: art, backdrop: art, film: art }]);
    // Not a second time by themselves.
    expect(pairs).toEqual([]);
    expect(intros.map((intro) => intro.id)).toEqual([ID_B]);
  });

  it("tells a card's bad film and its bad pair apart", () => {
    const { problems } = sortCardFiles(
      [maps(ID_A), film(ID_A), file(ID_A, "-introduction (1).webp")],
      CARDS,
    );
    expect(problems.map(({ text }) => text)).toEqual([
      "Gary: missing its backdrop file",
      "Gary: two introduction files",
    ]);
    expect(new Set(problems.map(({ key }) => key)).size).toBe(2);
  });

  const STRANGER = "00000000-0000-4000-8000-00000000ffff";
  it.each([
    ["a lone half", [maps(ID_A)], "Gary: missing its backdrop file"],
    ["the other lone half", [backdrop(ID_A)], "Gary: missing its depth map file"],
    [
      "two of a half",
      [maps(ID_A), file(ID_A, "-maps (1).webp"), backdrop(ID_A)],
      "Gary: two depth map files",
    ],
    [
      "a png",
      [file(ID_A, "-maps.png", "image/png"), backdrop(ID_A)],
      "-maps.png has to be a WebP file",
    ],
    [
      "a file over the cap",
      [sized(maps(ID_A), MAX_LAYER_BYTES + 1), backdrop(ID_A)],
      "-maps.webp is over 6.2 MB",
    ],
    [
      "halves of different art",
      [maps(ID_A), new File(["x"], `gary--${ID_A}--8-backdrop.webp`, { type: "image/webp" })],
      "different art",
    ],
    ["an id nobody has", [maps(STRANGER)], "no card with that id"],
    [
      "a name with no id",
      [new File(["x"], "gary-maps.webp", { type: "image/webp" })],
      "gary-maps.webp: not named like a depth file or an introduction",
    ],
    ["the art itself", [file(ID_A, ".webp")], "not named like a depth file or an introduction"],
    [
      "a film that is not a WebP",
      [file(ID_A, "-introduction.png", "image/png")],
      "-introduction.png has to be a WebP file",
    ],
    [
      "a film over its own cap, which is lower",
      [sized(film(ID_A), MAX_INTRO_BYTES + 1)],
      "-introduction.webp is over 2.5 MB",
    ],
    ["a film with an id nobody has", [film(STRANGER)], "no card with that id"],
    // Any of these would take away the depth and the film the card has now.
    [
      "new art by itself",
      [newArt(ID_A)],
      "Gary: new art has to come with its depth files and introduction",
    ],
    [
      "new art without a film",
      [newArt(ID_A), maps(ID_A), backdrop(ID_A)],
      "Gary: new art has to come with its depth files and introduction",
    ],
    [
      "new art with half its depth",
      [newArt(ID_A), maps(ID_A), film(ID_A)],
      "Gary: missing its backdrop file",
    ],
    [
      "two new arts",
      [newArt(ID_A), file(ID_A, "-new-art (1).webp"), maps(ID_A), backdrop(ID_A), film(ID_A)],
      "Gary: two new art files",
    ],
    [
      "new art of another version than its film",
      [
        new File(["x"], `gary--${ID_A}--8-new-art.webp`, { type: "image/webp" }),
        ...[maps, backdrop, film].map((of) => of(ID_A)),
      ],
      "Gary: its files were made from different art",
    ],
  ])("sends nothing for %s, and says so", (_label, files, says) => {
    // prettier-ignore
    const { pairs, intros, problems } = sortCardFiles([...files, maps(ID_B), backdrop(ID_B)], CARDS);
    // The good pair beside it is never held up.
    expect(pairs.map((pair) => pair.id)).toEqual([ID_B]);
    expect(intros).toEqual([]);
    expect(problems).toHaveLength(1);
    expect(problems[0].text).toContain(says);
  });

  it("allows exactly what fits under the server's cap once it is base64", () => {
    const sent = (size: number) => "data:image/webp;base64,".length + 4 * Math.ceil(size / 3);
    expect(sent(MAX_LAYER_BYTES)).toBeLessThanOrEqual(MAX_IMAGE_DATA_URL_LENGTH);
    expect(sent(MAX_LAYER_BYTES + 1)).toBeGreaterThan(MAX_IMAGE_DATA_URL_LENGTH);
  });
});
