import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertPicture,
  encodeUploadImage,
  encodeUploadImageVariants,
  imageTypeOf,
  snapshotFile,
} from "./image-encode";
import { buildIntroFile, TINY_WEBP } from "./intro/build-intro-file";

// The server accepts exactly these four, per decodeImageDataUrl in media.functions.
const SERVER_ACCEPTS = /^data:image\/(png|jpeg|jpg|webp);base64,/;

describe("snapshotFile", () => {
  it("copies the bytes into a detached file", async () => {
    const file = new File([new Uint8Array([1, 2, 3])], "card.png", { type: "image/png" });
    const snap = await snapshotFile(file);
    expect(snap.name).toBe("card.png");
    expect(snap.type).toBe("image/png");
    expect(new Uint8Array(await snap.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("turns a revoked handle into guidance the admin can act on", async () => {
    // What Android throws when the gallery handle dies between pick and save.
    const dead = {
      name: "juatbot.png",
      type: "image/png",
      lastModified: 0,
      arrayBuffer: () => Promise.reject(new DOMException("nope", "NotReadableError")),
    } as unknown as File;
    await expect(snapshotFile(dead)).rejects.toThrow(/pick it again/i);
  });
});

describe("imageTypeOf", () => {
  it("keeps a type the browser already gave", () => {
    expect(imageTypeOf(new File([], "card.webp", { type: "image/webp" }))).toBe("image/webp");
  });

  it("reads the extension when a dragged file arrives with no type at all", () => {
    // The gates upstream admit these by extension, so labelling them by the same
    // claim is the only thing that keeps the gate and the label in agreement.
    expect(imageTypeOf(new File([], "card.png", { type: "" }))).toBe("image/png");
    expect(imageTypeOf(new File([], "CARD.JPG", { type: "" }))).toBe("image/jpeg");
    expect(imageTypeOf(new File([], "card.jpeg", { type: "" }))).toBe("image/jpeg");
    expect(imageTypeOf(new File([], "card.webp", { type: "" }))).toBe("image/webp");
  });

  it("does not overwrite a real type that disagrees with the extension", () => {
    // Relabelling a gif as png would slip past the server's format check; refusing is honest.
    expect(imageTypeOf(new File([], "card.png", { type: "image/gif" }))).toBe("image/gif");
  });

  it("repairs the generic type some browsers report instead of an empty one", () => {
    expect(imageTypeOf(new File([], "card.png", { type: "application/octet-stream" }))).toBe(
      "image/png",
    );
  });

  it("leaves a type it cannot improve on alone", () => {
    // An honest refusal downstream beats mislabelling a gif as a png to get it
    // past the server's check.
    expect(imageTypeOf(new File([], "card.gif", { type: "image/gif" }))).toBe("image/gif");
    expect(imageTypeOf(new File([], "noextension", { type: "" }))).toBe("");
  });
});

describe("assertPicture", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const webp = (bytes: Uint8Array) =>
    new File([Uint8Array.from(bytes)], "x.webp", { type: "image/webp" });

  it("lets a picture that opens through, and lets go of it", async () => {
    const close = vi.fn();
    vi.stubGlobal("createImageBitmap", () => Promise.resolve({ width: 1, height: 1, close }));
    await expect(assertPicture(webp(TINY_WEBP), "the new art")).resolves.toBeUndefined();
    expect(close).toHaveBeenCalledOnce();
  });

  it("names one that is damaged", async () => {
    vi.stubGlobal("createImageBitmap", () => Promise.reject(new Error("no")));
    vi.stubGlobal("URL", { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined });
    vi.stubGlobal(
      "Image",
      class {
        onerror: () => void = () => undefined;
        set src(_: string) {
          queueMicrotask(() => this.onerror());
        }
      },
    );
    await expect(assertPicture(webp(TINY_WEBP), "the new art")).rejects.toThrow(
      "the new art is damaged and does not open",
    );
  });

  it("names a film, which opens like a picture", async () => {
    await expect(assertPicture(webp(buildIntroFile()), "the backdrop")).rejects.toThrow(
      "the backdrop is an introduction, not a picture",
    );
  });
});

describe("encodeUploadImageVariants", () => {
  // jsdom never decodes a blob URL, so createImageBitmap puts these on the real passthrough branch.
  function decodesAs(width: number, height: number) {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width, height, close: () => {} }) as unknown as ImageBitmap),
    );
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("labels every variant with a type the server accepts, from an empty-type file", async () => {
    // The server reads the type off the prefix, so an empty type failed with no hint.
    decodesAs(1, 1);
    const file = new File([new Uint8Array([1, 2, 3])], "card.png", { type: "" });
    const sizes = await encodeUploadImageVariants(file);
    expect(sizes.large).toMatch(SERVER_ACCEPTS);
    expect(sizes.medium).toMatch(SERVER_ACCEPTS);
    expect(sizes.thumb).toMatch(SERVER_ACCEPTS);
  });

  const SECRET = "gary--00000000-0000-4000-8000-00000000ce01--1767225600000";
  it.each([`${SECRET}-maps.webp`, `${SECRET}.backdrop (1).webp`])(
    "refuses %s, which would replace somebody's real art",
    async (name) => {
      decodesAs(1, 1);
      const layer = new File([new Uint8Array([1])], name, { type: "image/webp" });
      await expect(encodeUploadImageVariants(layer)).rejects.toThrow(
        `${name} is a depth file, not card art. Use Add files in Secret Cards`,
      );
      expect(createImageBitmap).not.toHaveBeenCalled();
    },
  );

  it("sends new art to the box that takes its depth along", async () => {
    const art = new File(["x"], `${SECRET}-new-art.webp`, { type: "image/webp" });
    await expect(encodeUploadImageVariants(art)).rejects.toThrow(
      `${SECRET}-new-art.webp goes up with its depth files. Use Add files in Secret Cards`,
    );
  });

  it.each(["alice-introduction.webp", "alice-front.webp", "card.png"])(
    "AC 11: refuses an introduction film called %s, and every picture box comes through here",
    async (name) => {
      decodesAs(1, 1);
      const film = new File([buildIntroFile()], name, { type: "image/webp" });
      await expect(encodeUploadImageVariants(film)).rejects.toThrow(
        `${name} is an introduction, not a picture. Use Bulk Card Upload for it`,
      );
      await expect(encodeUploadImage(film)).rejects.toThrow("is an introduction");
      expect(createImageBitmap).not.toHaveBeenCalled();
    },
  );

  it.each([
    // By its name first, so one that lost its film on the way is still not taken for art.
    [`${SECRET}-introduction.webp`, TINY_WEBP, "is an introduction, not card art. Use Add files in Secret Cards"], // prettier-ignore
    [`${SECRET}-introduction (1).webp`, buildIntroFile(), "is an introduction, not card art. Use Add files in Secret Cards"], // prettier-ignore
    // Renamed to look like the art itself. What is in it gives it away.
    [`${SECRET}.webp`, buildIntroFile(), "is an introduction, not a picture. Use Add files in Secret Cards for it"], // prettier-ignore
  ])("sends a secret's own film %s to Secret Cards", async (name, bytes, says) => {
    decodesAs(1, 1);
    const film = new File([Uint8Array.from(bytes)], name, { type: "image/webp" });
    await expect(encodeUploadImageVariants(film)).rejects.toThrow(`${name} ${says}`);
    expect(createImageBitmap).not.toHaveBeenCalled();
  });

  it("takes a plain WebP picture whatever its name says", async () => {
    decodesAs(1, 1);
    const face = new File([Uint8Array.from(TINY_WEBP)], "the-intro.webp", { type: "image/webp" });
    expect((await encodeUploadImageVariants(face)).large).toMatch(SERVER_ACCEPTS);
  });

  it("still takes a touched-up copy of the downloaded art", async () => {
    decodesAs(1, 1);
    const art = new File([new Uint8Array([1])], `${SECRET}-retouched.webp`, { type: "image/webp" });
    expect((await encodeUploadImageVariants(art)).large).toMatch(SERVER_ACCEPTS);
  });

  it("repairs the zero-dimension passthrough too", async () => {
    // The !w || !h branch, which returns the raw read for all three sizes.
    decodesAs(0, 0);
    const file = new File([new Uint8Array([1, 2, 3])], "card.webp", { type: "" });
    const sizes = await encodeUploadImageVariants(file);
    expect(sizes.large.startsWith("data:image/webp;base64,")).toBe(true);
  });

  it("still labels a file the browser typed itself", async () => {
    decodesAs(1, 1);
    const file = new File([new Uint8Array([1, 2, 3])], "card.webp", { type: "image/webp" });
    const sizes = await encodeUploadImageVariants(file);
    expect(sizes.large.startsWith("data:image/webp;base64,")).toBe(true);
  });

  it("refuses a gif wearing a .png name rather than relabelling it", async () => {
    decodesAs(1, 1);
    const file = new File([new Uint8Array([1, 2, 3])], "card.png", { type: "image/gif" });
    const sizes = await encodeUploadImageVariants(file);
    expect(sizes.large).not.toMatch(SERVER_ACCEPTS);
  });

  it("re-encodes a file that is small in pixels but not in bytes", async () => {
    // Under 1600px but over the byte budget; storing the original as `large` served the full PNG.
    decodesAs(1200, 900);
    const ENCODED = "data:image/webp;base64,RU5DT0RFRA==";
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation((type?: string) =>
      type === "image/webp" ? ENCODED : "data:,",
    );
    const file = new File([new Uint8Array(400_001)], "card.png", { type: "image/png" });
    const sizes = await encodeUploadImageVariants(file);
    expect(sizes.large).toBe(ENCODED);
  });

  it("refuses a file it cannot re-encode instead of storing the original as every size", async () => {
    // Needs a canvas that is gone; returning the original stored it as medium. A throw sends
    // nothing.
    decodesAs(4000, 3000);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const file = new File([new Uint8Array(2_000_000)], "huge.png", { type: "image/png" });
    await expect(encodeUploadImageVariants(file)).rejects.toThrow(/huge\.png/);
  });

  it("refuses a canvas that will not encode rather than fall back to the original", async () => {
    // toDataURL answers "data:," when the canvas is too big to encode. Every slot falls
    // back to `large`, which used to be the untouched file — and so was `medium`.
    decodesAs(4000, 3000);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:,");
    const file = new File([new Uint8Array(2_000_000)], "huge.png", { type: "image/png" });
    await expect(encodeUploadImageVariants(file)).rejects.toThrow(/huge\.png/);
  });

  it("keeps the underlying failure as the cause", async () => {
    decodesAs(4000, 3000);
    const gone = new Error("no 2d context");
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
      throw gone;
    });
    const file = new File([new Uint8Array(2_000_000)], "huge.png", { type: "image/png" });
    await expect(encodeUploadImageVariants(file)).rejects.toMatchObject({ cause: gone });
  });

  it("still refuses a file it can identify no other way", async () => {
    // Nothing to read a type off, so the server's "Unsupported image format" is
    // the honest answer and this must not invent one.
    decodesAs(1, 1);
    const file = new File([new Uint8Array([1, 2, 3])], "mystery", { type: "" });
    const sizes = await encodeUploadImageVariants(file);
    expect(sizes.large).not.toMatch(SERVER_ACCEPTS);
  });
});

describe("snapshotFile MIME repair", () => {
  it("carries the repaired type onto the staged copy", async () => {
    const file = new File([new Uint8Array([1, 2, 3])], "card.png", { type: "" });
    expect((await snapshotFile(file)).type).toBe("image/png");
  });
});
