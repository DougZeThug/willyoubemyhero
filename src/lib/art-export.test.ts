import { describe, expect, it } from "vitest";
import { artFile, exportName, readExportName } from "./art-export";

const ID = "00000000-0000-4000-8000-00000000ce01";
const base = `gary-the-grill--${ID}--1767225600000`;

describe("a downloaded name", () => {
  it("carries the card, its version and the stored file's own extension", () => {
    const file = artFile(`secrets/${ID}/art-1767225600000.jpeg`);
    expect(exportName({ id: ID, name: "Gary: the Grill!", ...file })).toBe(`${base}.jpeg`);
  });

  it.each([
    // Named after nothing a filename can hold.
    ["🔥", "secrets/x/art-12.webp", "12"],
    // Art somebody put in the bucket by hand has no timestamp, so its name stands in.
    ["Road Maps", "secrets/x/old-roadmap.png", "old-roadmap"],
  ])("reads back what it wrote for %s", (name, path, version) => {
    const out = exportName({ id: ID, name, ...artFile(path) });
    expect(readExportName(out)).toEqual({ id: ID, version, kind: null });
    const maps = out.replace(/\.\w+$/, "-maps.webp");
    expect(readExportName(maps)).toEqual({ id: ID, version, kind: "maps" });
  });
});

describe("a name coming back", () => {
  it.each([
    [`${base}.webp`, null],
    [`${base} (1).webp`, null],
    [`${base}-retouched.png`, null],
    [`${base}-maps.webp`, "maps"],
    [`${base}.maps.webp`, "maps"],
    [`${base}.webp.maps.webp`, "maps"],
    [`${base}-maps (1).webp`, "maps"],
    [`${base} (1)-maps.webp`, "maps"],
    [`${base}maps2.webp`, "maps"],
    [`${base.toUpperCase()}-MAPS.WEBP`, "maps"],
    [`${base}-backdrop.webp`, "backdrop"],
    [`${base}_Back-Drop (2).webp`, "backdrop"],
    // Taken for the art itself, any of these would replace the real one, which deletes it.
    [`${base}-introduction.webp`, "intro"],
    [`${base}-introduction (1).webp`, "intro"],
    [`${base} (1)-introduction.webp`, "intro"],
    [`${base}.webp.introduction.webp`, "intro"],
    [`${base}-intro.webp`, "intro"],
    [`${base.toUpperCase()}_INTRO.WEBP`, "intro"],
    // The one name that replaces a card's art, so nothing downloaded may ever read like it.
    [`${base}-new-art.webp`, "newArt"],
    [`${base}-new-art (1).webp`, "newArt"],
    [`${base}-newest.webp`, null],
  ])("knows %s", (filename, kind) => {
    expect(readExportName(filename)).toEqual({ id: ID, version: "1767225600000", kind });
  });

  it.each([
    "gary-maps.webp",
    // What a phone or a chat app calls a photo.
    `${ID}.jpg`,
    `photo-${ID}-maps.jpg`,
    "gary--123--maps.webp",
  ])("does not claim %s", (filename) => {
    expect(readExportName(filename)).toBeNull();
  });
});
