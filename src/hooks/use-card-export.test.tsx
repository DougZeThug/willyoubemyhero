import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { ShareOutcome } from "@/lib/share-card";

const card = vi.hoisted(() => ({
  waitForPaint: vi.fn<(node: unknown) => Promise<void>>(),
  renderCardPng: vi.fn<(node: unknown, name: string) => Promise<File>>(),
  shareFile: vi.fn<(file: File) => Promise<ShareOutcome>>(),
  saveFile: vi.fn<(file: File) => void>(),
}));
type Offer = { action: { label: string; onClick: () => void } };
const toast = vi.hoisted(() =>
  Object.assign(vi.fn<(text: string, offer: Offer) => void>(), { error: vi.fn() }),
);
vi.mock("@/lib/share-card", () => card);
const callPaparazzi = vi.hoisted(() => vi.fn<() => Promise<void>>());
vi.mock("@/lib/mascot/paparazzi", () => ({ callPaparazzi }));
vi.mock("sonner", () => ({ toast }));

import { useCardExport } from "./use-card-export";

const file = new File(["x"], "x.png");
beforeEach(() => {
  vi.clearAllMocks();
  callPaparazzi.mockResolvedValue(undefined);
  card.waitForPaint.mockResolvedValue(undefined);
  card.renderCardPng.mockResolvedValue(file);
  card.shareFile.mockResolvedValue("shared");
});

async function exportOne(prepare?: () => Promise<unknown>, mounted = true) {
  const { result } = renderHook(() => useCardExport());
  const node = document.createElement("div");
  if (mounted) (result.current.ref as { current: HTMLDivElement | null }).current = node;
  await act(() => result.current.exportCard("x.png", { fallback: "Could not export", prepare }));
  expect(result.current.busy).toBe(false);
  return node;
}

describe("useCardExport", () => {
  it("says the card was not ready when nothing mounted behind the ref", async () => {
    await exportOne(undefined, false);
    expect(toast.error).toHaveBeenCalledWith("Share card not ready");
    expect(card.renderCardPng).not.toHaveBeenCalled();
  });

  it("prepares, waits for paint, then draws the node and offers it", async () => {
    const prepare = vi.fn().mockResolvedValue(undefined);
    const node = await exportOne(prepare);
    expect(prepare).toHaveBeenCalled();
    expect(card.waitForPaint).toHaveBeenCalledWith(node);
    expect(card.renderCardPng).toHaveBeenCalledWith(node, "x.png");
    expect(card.shareFile).toHaveBeenCalledWith(file);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("draws the card while the photographer is up, and opens the sheet after his flash", async () => {
    let flash = () => {};
    callPaparazzi.mockReturnValue(new Promise<void>((resolve) => (flash = resolve)));
    const sharing = exportOne();
    await vi.waitFor(() => expect(card.renderCardPng).toHaveBeenCalled());
    await act(async () => {});
    expect(card.shareFile).not.toHaveBeenCalled();
    flash();
    await sharing;
    expect(card.shareFile).toHaveBeenCalledWith(file);
  });

  it.each<ShareOutcome>(["shared", "cancelled"])("says nothing once it is %s", async (outcome) => {
    card.shareFile.mockResolvedValue(outcome);
    await exportOne();
    expect(toast).not.toHaveBeenCalled();
    expect(card.saveFile).not.toHaveBeenCalled();
  });

  it.each<ShareOutcome>(["unsupported", "failed"])(
    "offers to save it when it is %s, and saves nothing by itself",
    async (outcome) => {
      card.shareFile.mockResolvedValue(outcome);
      await exportOne();
      expect(card.saveFile).not.toHaveBeenCalled();
      const { action } = toast.mock.calls[0]![1];
      expect(action.label).toBe("Save image");
      action.onClick();
      expect(card.saveFile).toHaveBeenCalledExactlyOnceWith(file);
    },
  );

  it("falls back to its own sentence for a non-Error failure", async () => {
    card.renderCardPng.mockRejectedValue("boom");
    await exportOne();
    expect(toast.error).toHaveBeenCalledWith("Could not export");
  });
});
