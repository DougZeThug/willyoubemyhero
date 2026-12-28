// A drop of files becoming new cards: what goes with which face, and that a second try at the same
// drop is not a second set of cards.
import { Blob as NodeBlob } from "node:buffer";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { nameFromFile, newCardId, sortNewCards, unpack } from "./new-cards";
import { openZip } from "./zip-read";
import { crc32, storeZip } from "./zip-store";

const file = (name: string, body = name, type = "image/webp") => new File([body], name, { type });
const asZip = async (names: string[], as = "cards.zip") =>
  new File([await storeZip(names.map((name) => ({ name, blob: new Blob([name]) })))], as);

/** What the Finder and Windows make: packed entries, extra fields, folders with their own entry. */
function packedZip(files: { path: string; body: string; method?: number }[], comment = ""): Blob {
  const text = new TextEncoder();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const directory: Uint8Array<ArrayBuffer>[] = [];
  let at = 0;
  for (const { path, body, method = 8 } of files) {
    const name = text.encode(path);
    const packed = new Uint8Array(deflateRawSync(text.encode(body)));
    // Longer than the directory's own, which is where a reader that trusts the directory slips.
    const extra = new Uint8Array(9);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(8, method, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, extra.length, true);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(10, method, true);
    entry.setUint32(16, crc32(text.encode(body)), true);
    entry.setUint32(20, packed.length, true);
    entry.setUint32(24, body.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, at, true);
    parts.push(new Uint8Array(local.buffer), name, extra, packed);
    directory.push(new Uint8Array(entry.buffer), name);
    at += 30 + name.length + extra.length + packed.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(10, files.length, true);
  end.setUint32(
    12,
    directory.reduce((n, d) => n + d.length, 0),
    true,
  );
  end.setUint32(16, at, true);
  end.setUint16(20, comment.length, true);
  const all = [...parts, ...directory, new Uint8Array(end.buffer), text.encode(comment)];
  // jsdom's own cannot be streamed, which is how a browser unpacks.
  return new NodeBlob(all) as unknown as Blob;
}

describe("openZip", () => {
  it("reads back what the app's own zips hold", async () => {
    const zip = await asZip(["Pets/Bean.webp", "Pets/Bean-maps.webp"]);
    const entries = await openZip(zip);
    expect(entries.map((e) => e.path)).toEqual(["Pets/Bean.webp", "Pets/Bean-maps.webp"]);
    expect(await (await entries[1]!.read()).text()).toBe("Pets/Bean-maps.webp");
  });

  it("unpacks a zip somebody else made, and leaves a Mac's shadow files out", async () => {
    const entries = await openZip(
      packedZip(
        [
          { path: "Pets/", body: "" },
          { path: "Pets/Bean.webp", body: "a dog ".repeat(50) },
          { path: "__MACOSX/Pets/._Bean.webp", body: "junk" },
          { path: "Pets/.DS_Store", body: "junk" },
        ],
        "made on a train",
      ),
    );
    expect(entries.map((e) => e.path)).toEqual(["Pets/Bean.webp"]);
    expect(await (await entries[0]!.read()).text()).toBe("a dog ".repeat(50));
  });

  it("says so when it is no zip, or packed some other way", async () => {
    await expect(openZip(new Blob(["not a zip at all, only words"]))).rejects.toThrow(/not a zip/);
    const cut = packedZip([{ path: "Bean.webp", body: "x" }]);
    await expect(openZip(cut.slice(0, cut.size - 1))).rejects.toThrow(/not a zip/);
    const odd = packedZip([{ path: "Bean.webp", body: "x", method: 14 }]);
    await expect(openZip(odd)).rejects.toThrow(/cannot read/);
  });
});

describe("a zip whose comment looks like the end of one", () => {
  it("still has its files read", async () => {
    const zip = packedZip([{ path: "Bean.webp", body: "x" }], `PK\u0005\u0006${"\0".repeat(26)}`);
    expect((await openZip(zip)).map((e) => e.path)).toEqual(["Bean.webp"]);
  });
});

describe("unpack", () => {
  it("puts a zip's files beside the loose ones, with the folder each was in", async () => {
    const zip = await asZip(["launch/Pets/Bean.webp", "Dana.webp"]);
    const picked = await unpack([file("Gary.png"), zip]);
    expect(picked.map((p) => [p.folder, p.file.name])).toEqual([
      [null, "Gary.png"],
      ["Pets", "Bean.webp"],
      [null, "Dana.webp"],
    ]);
    // The upload box reads the type, and a zip says nothing about it.
    expect(picked[1]!.file.type).toBe("image/webp");
    expect(await picked[1]!.file.text()).toBe("launch/Pets/Bean.webp");
  });
});

describe("sortNewCards", () => {
  const at = (folder: string | null, name: string, place = folder ?? "") => ({
    folder,
    file: file(name),
    place,
  });

  it("puts depth and film with the face of the same name", () => {
    const { cards, rest } = sortNewCards([
      at("Pets", "Bean D.Bag-maps.webp"),
      at("Pets", "Bean D.Bag.webp"),
      at("Pets", "Bean D.Bag-backdrop.webp"),
      at("Pets", "Bean D.Bag-introduction.webp"),
      at("Pets", "KJ.webp"),
    ]);
    expect(rest).toEqual([]);
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatchObject({
      folder: "Pets",
      maps: { name: "Bean D.Bag-maps.webp" },
      backdrop: { name: "Bean D.Bag-backdrop.webp" },
      film: { name: "Bean D.Bag-introduction.webp" },
    });
    expect(cards[1]!.maps).toBeUndefined();
  });

  // Two sets can both have a KJ, and a film on the wrong one gives away a secret.
  it("never crosses folders, and never guesses at a name that is nearly the same", () => {
    const { cards, rest } = sortNewCards([
      at("Pets", "KJ.webp"),
      at("Cornhole", "KJ-introduction.webp"),
      at("Pets", "kj-maps.webp"),
    ]);
    expect(cards).toEqual([{ folder: "Pets", place: "Pets", file: cards[0]!.file }]);
    expect(rest.map((f) => f.name)).toEqual(["KJ-introduction.webp", "kj-maps.webp"]);
  });

  it("tells two folders of the same name apart, in one zip or in two", async () => {
    const one = await asZip(["a/Pets/KJ.webp", "a/Pets/KJ-introduction.webp", "b/Pets/KJ.webp"]);
    const two = await asZip(["a/Pets/KJ.webp", "a/Pets/KJ-maps.webp"]);
    const { cards, rest } = sortNewCards(await unpack([one, two]));
    expect(rest).toEqual([]);
    expect(cards.map((c) => [c.folder, !!c.film, !!c.maps])).toEqual([
      ["Pets", true, false],
      ["Pets", false, false],
      ["Pets", false, true],
    ]);
  });

  it("keeps the first of two files that claim the same place", () => {
    const { cards, rest } = sortNewCards([
      at(null, "KJ.webp"),
      at(null, "KJ-maps.webp"),
      at(null, "KJ--maps.webp"),
    ]);
    expect(cards[0]!.maps?.name).toBe("KJ-maps.webp");
    expect(rest.map((f) => f.name)).toEqual(["KJ--maps.webp"]);
  });
});

describe("newCardId", () => {
  it("is the same card for the same picture and name, and a proper uuid", async () => {
    const id = await newCardId(file("Bean.webp", "a dog"));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await newCardId(file("Bean.webp", "a dog"))).toBe(id);
  });

  it("is another card under another name, or with another picture", async () => {
    const ids = await Promise.all([
      newCardId(file("Bean.webp", "a dog")),
      newCardId(file("Dana.webp", "a dog")),
      newCardId(file("Bean.webp", "a cat")),
    ]);
    expect(new Set(ids).size).toBe(3);
  });
});

describe("nameFromFile", () => {
  it.each([
    ["gary-the-grill.webp", "Gary The Grill"],
    ["GARY_THE_GRILL.png", "Gary The Grill"],
    ["Dana (Lawn Chairs).webp", "Dana (Lawn Chairs)"],
    ["KJ & Bean D.Bag.webp", "KJ & Bean D.Bag"],
    ["KJ.webp", "KJ"],
    ["Dana (Lawn Chairs) (1).webp", "Dana (Lawn Chairs)"],
    ["gary the grill (2).png", "Gary The Grill 2"],
    ["K-Bob.webp", "K Bob"],
  ])("reads %s as %s", (from, to) => {
    expect(nameFromFile(from)).toBe(to);
  });

  it.each([
    ["K-Bob.webp", "K-Bob"],
    ["Dana Jr..webp", "Dana Jr."],
    ["gary-the-grill.webp", "Gary The Grill"],
  ])("reads %s as %s in a set's own folder", (from, to) => {
    expect(nameFromFile(from, "Pets")).toBe(to);
  });
});
