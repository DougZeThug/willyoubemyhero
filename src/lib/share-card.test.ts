// The shared card before rasterising. Cache-busting a signed URL broke its signature and fixed
// sleeps hoped for the best; both put initials where a face should be.
import { afterEach, describe, expect, it, vi } from "vitest";
import { canShareFile, saveFile, shareFile, waitForPaint } from "./share-card";

function nodeWith(images: { complete: boolean }[]): HTMLElement {
  const node = document.createElement("div");
  for (const spec of images) {
    const img = document.createElement("img");
    Object.defineProperty(img, "complete", { value: spec.complete });
    node.appendChild(img);
  }
  return node;
}

describe("waitForPaint", () => {
  it("resolves immediately when every image is already loaded", async () => {
    await expect(
      waitForPaint(nodeWith([{ complete: true }, { complete: true }])),
    ).resolves.toBeUndefined();
  });

  it("waits for an image that has not landed yet", async () => {
    const node = nodeWith([{ complete: false }]);
    const img = node.querySelector("img")!;
    let settled = false;
    const pending = waitForPaint(node).then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    img.dispatchEvent(new Event("load"));
    await pending;
    expect(settled).toBe(true);
  });

  it("does not hang on an image that fails", async () => {
    // A missing face is worth less than no card at all.
    const node = nodeWith([{ complete: false }]);
    const img = node.querySelector("img")!;
    const pending = waitForPaint(node);
    img.dispatchEvent(new Event("error"));
    await expect(pending).resolves.toBeUndefined();
  });

  it("waits for webfonts, which html-to-image inlines as it walks the DOM", async () => {
    let release: () => void = () => {};
    const fonts = { ready: new Promise<void>((r) => (release = r)) };
    const previous = Object.getOwnPropertyDescriptor(document, "fonts");
    Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
    try {
      let settled = false;
      const pending = waitForPaint(nodeWith([])).then(() => {
        settled = true;
      });
      await Promise.resolve();
      expect(settled).toBe(false);
      release();
      await pending;
      expect(settled).toBe(true);
    } finally {
      if (previous) Object.defineProperty(document, "fonts", previous);
    }
  });
});

describe("renderCardPng", () => {
  it("never cache-busts, because the artwork URL is signed", async () => {
    const toPng = vi.fn().mockResolvedValue("data:image/png;base64,AAAA");
    vi.doMock("html-to-image", () => ({ toPng }));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ blob: async () => new Blob([""], { type: "image/png" }) }),
    );
    const { renderCardPng } = await import("./share-card");
    const node = document.createElement("div");
    const file = await renderCardPng(node, "card.png");
    expect(toPng).toHaveBeenCalledWith(node, expect.objectContaining({ cacheBust: false }));
    expect([file.name, file.type]).toEqual(["card.png", "image/png"]);
    vi.unstubAllGlobals();
    vi.doUnmock("html-to-image");
  });
});

describe("offering a picture to the share sheet", () => {
  const file = new File(["x"], "nobody-famous-pack.png", { type: "image/png" });
  const phone = (over: Partial<Navigator>) =>
    vi.stubGlobal("navigator", { canShare: () => true, share: vi.fn(), ...over });
  // Every way of saving a file goes through a link that is clicked for you.
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  afterEach(() => {
    vi.unstubAllGlobals();
    click.mockClear();
  });

  it("is shared once the sheet has taken it", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    phone({ share });
    expect(await shareFile(file)).toBe("shared");
    expect(share).toHaveBeenCalledWith({ files: [file] });
  });

  it.each<[string, unknown, string]>([
    ["somebody changing their mind", new DOMException("no", "AbortError"), "cancelled"],
    ["a tap the browser has forgotten", new DOMException("no", "NotAllowedError"), "failed"],
    ["anything else", new Error("no"), "failed"],
  ])("knows %s from the rest, and saves nothing", async (_, thrown, outcome) => {
    phone({ share: vi.fn().mockRejectedValue(thrown) });
    expect(await shareFile(file)).toBe(outcome);
    expect(click).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<Navigator>]>([
    ["has no sheet", { share: undefined, canShare: undefined }],
    ["has one for links only", { canShare: () => false }],
  ])("says so of a browser that %s, and saves nothing", async (_, nav) => {
    phone(nav);
    expect(canShareFile(file)).toBe(false);
    expect(await shareFile(file)).toBe("unsupported");
    expect(click).not.toHaveBeenCalled();
  });

  it("saves under the file's own name", () => {
    vi.stubGlobal("URL", { createObjectURL: () => "blob:here", revokeObjectURL: vi.fn() });
    saveFile(file);
    expect(click.mock.contexts).toEqual([
      expect.objectContaining({ download: "nobody-famous-pack.png", href: "blob:here" }),
    ]);
  });
});
