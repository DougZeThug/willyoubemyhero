/**
 * Wait until everything inside `node` has actually painted.
 *
 * The callers used to sleep a fixed 100ms or 350ms and hope. That is either
 * wasted time on wifi or not enough on a phone in a garden, and not enough
 * means a card shared to the group chat showing initials where a face should
 * be. Resolves on a broken image too: a missing face is worth less than no
 * card at all.
 */
export async function waitForPaint(node: HTMLElement) {
  const images = [...node.querySelectorAll("img")].filter((img) => !img.complete);
  await Promise.all([
    ...images.map(
      (img) =>
        new Promise<void>((resolve) => {
          img.addEventListener("load", () => resolve(), { once: true });
          img.addEventListener("error", () => resolve(), { once: true });
        }),
    ),
    // Webfonts are part of the picture; html-to-image inlines the glyphs it
    // finds at the moment it walks the DOM.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- not every engine has document.fonts
    document.fonts?.ready ?? Promise.resolve(),
  ]);
  // One frame, so the layout that those loads triggered has been applied.
  await new Promise((r) => requestAnimationFrame(() => r(null)));
}

/** Draws `node` to a PNG file. Nothing leaves the phone: see `shareFile` and `saveFile`. */
export async function renderCardPng(node: HTMLElement, filename: string): Promise<File> {
  const { toPng } = await import("html-to-image");
  const dataUrl = await toPng(node, {
    // NOT cacheBust. It appends a query parameter to every image URL, and the
    // artwork here is a SIGNED Supabase URL whose signature covers the query
    // string — so the fetch 400s and the card exports with initials where the
    // face should be. waitForPaint above is what makes the freshness the
    // cache-bust was reaching for.
    cacheBust: false,
    pixelRatio: 1,
    width: 1080,
    height: 1350,
  });
  const blob = await (await fetch(dataUrl)).blob();
  return new File([blob], filename, { type: "image/png" });
}

/** Whether this browser has a share sheet that takes a picture. Desktop Firefox has neither half. */
export function canShareFile(file: File): boolean {
  const nav = navigator as Partial<Pick<Navigator, "canShare" | "share">>;
  return !!nav.share && !!nav.canShare?.({ files: [file] });
}

/**
 * What came of offering a picture to the phone's share sheet.
 *
 * Four answers and not a boolean, because each one is a different sentence on screen.
 * `cancelled` is somebody changing their mind, and the answer to that is nothing at all: it
 * used to be caught along with every other error and turned into a download nobody asked for.
 */
export type ShareOutcome = "shared" | "cancelled" | "unsupported" | "failed";

export async function shareFile(file: File): Promise<ShareOutcome> {
  if (!canShareFile(file)) return "unsupported";
  try {
    await navigator.share({ files: [file] });
    return "shared";
  } catch (e) {
    return e instanceof DOMException && e.name === "AbortError" ? "cancelled" : "failed";
  }
}

/**
 * The app's own front door: the roster and a pack that opens for anybody, with no account.
 * Never the address of the page it is sent from, which can be one collector's or one card's.
 */
export const inviteLink = (origin: string) => `${origin}/players`;

/** `byHand` is a browser with neither half: the link has to be on the screen to be copied. */
export type InviteOutcome = "invited" | "copied" | "cancelled" | "byHand";

/** Hands a friend the link: through the phone's share sheet, or onto the clipboard. */
export async function sendInvite(url: string): Promise<InviteOutcome> {
  const nav = navigator as Partial<Pick<Navigator, "share" | "clipboard">>;
  if (nav.share) {
    try {
      await nav.share({
        title: "Nobody Famous",
        text: "I'm collecting cards of people we know. Your first pack is free, no account needed.",
        url,
      });
      return "invited";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
    }
  }
  if (!nav.clipboard) return "byHand";
  try {
    await nav.clipboard.writeText(url);
    return "copied";
  } catch {
    return "byHand";
  }
}

/** Saves the picture on this device. Only ever behind a button that says so. */
export function saveFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  // Not in the same breath: Safari reads the address after the click has returned.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
