import { errorMessage } from "@/lib/errors";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { callPaparazzi } from "@/lib/mascot/paparazzi";
import { renderCardPng, saveFile, shareFile, waitForPaint } from "@/lib/share-card";

/** Long enough to read the sentence and reach the button. */
const OFFER_MS = 10_000;

/**
 * Offers the offscreen share card behind `ref` to the phone's share sheet, as a picture.
 *
 * `prepare` runs first and is where a screen makes the card ready: refetching
 * the signed art it draws, or waiting the frame it takes to mount. Anything that
 * goes wrong, including a card that never mounted, becomes a toast — a share
 * that fails silently leaves a screen reader user with nothing at all.
 *
 * Closing the share sheet is not something going wrong and says nothing. Where there is no
 * sheet, or it would not take the picture, saving it is offered and never assumed.
 */
export function useCardExport<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T>(null);
  const [busy, setBusy] = useState(false);

  async function exportCard(
    filename: string,
    { fallback, prepare }: { fallback: string; prepare?: () => Promise<unknown> },
  ) {
    setBusy(true);
    try {
      const flashed = callPaparazzi();
      await prepare?.();
      const node = ref.current;
      if (!node) throw new Error("Share card not ready");
      // Waited on rather than guessed at: a fixed delay is either too long on
      // wifi or too short on a phone in a garden, and too short means a shared
      // card showing initials where a face should be.
      await waitForPaint(node);
      const file = await renderCardPng(node, filename);
      await flashed;
      const outcome = await shareFile(file);
      if (outcome === "unsupported" || outcome === "failed") {
        toast(
          outcome === "unsupported"
            ? "This browser can't share pictures"
            : "The share sheet didn't take it",
          {
            duration: OFFER_MS,
            action: { label: "Save image", onClick: () => saveFile(file) },
          },
        );
      }
    } catch (e) {
      toast.error(errorMessage(e, fallback));
    } finally {
      setBusy(false);
    }
  }

  return { ref, busy, exportCard };
}
