import { useState } from "react";
import { ArrowLeft, Plus, X } from "lucide-react";
import { PrintImage } from "@/components/print-image";
import type { StageCard } from "@/components/showcase-stage";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { SHOWCASE_SPOTS } from "@/lib/showcase";

/**
 * Choosing what stands on the stage.
 *
 * Nothing changes behind the sheet until Save: three cards are one arrangement, and a stage
 * that re-dealt itself on every tap would have somebody chasing it.
 */
export function ShowcaseSheet(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  held: readonly StageCard[];
  staged: readonly string[];
  onSave: (ids: string[]) => void;
  /** Where it is drawn, when that is over a stage and not over the page. */
  container?: HTMLElement | null;
}) {
  return (
    <Drawer
      open={props.open}
      onOpenChange={props.onOpenChange}
      shouldScaleBackground={false}
      container={props.container}
      // Vaul leaves the focus where it was unless told, which over a stage is on a button that
      // has just gone out of reach.
      autoFocus
    >
      <DrawerContent className="max-h-[90dvh]">
        {/* Mounted with the sheet, so an abandoned draft is gone the next time it opens. */}
        <Editor {...props} />
      </DrawerContent>
    </Drawer>
  );
}

function Editor({
  held,
  staged,
  onSave,
  onOpenChange,
}: {
  held: readonly StageCard[];
  staged: readonly string[];
  onSave: (ids: string[]) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const [pins, setPins] = useState<string[]>(() => [...staged]);
  const byId = new Map(held.map((card) => [card.id, card]));
  const full = pins.length >= SHOWCASE_SPOTS;

  const moveLeft = (at: number) =>
    setPins((now) => {
      const next = [...now];
      const [card] = next.splice(at, 1);
      if (card) next.splice(at - 1, 0, card);
      return next;
    });

  return (
    <>
      <DrawerHeader>
        <DrawerTitle>Edit showcase</DrawerTitle>
        <DrawerDescription>Up to three cards. Kept on this phone.</DrawerDescription>
      </DrawerHeader>
      <div className="overflow-y-auto px-5">
        <ol className="grid grid-cols-3 gap-3" aria-label="On the stage">
          {Array.from({ length: SHOWCASE_SPOTS }, (_, i) => {
            const card = byId.get(pins[i] ?? "");
            if (!card)
              return (
                <li key={`empty-${i}`} className="nf-pin-empty">
                  <Plus aria-hidden className="h-5 w-5" />
                  <span className="sr-only">Empty spot {i + 1}</span>
                </li>
              );
            return (
              <li key={card.id}>
                <button
                  type="button"
                  aria-label={`Take ${card.name} off the stage`}
                  onClick={() => setPins((now) => now.filter((id) => id !== card.id))}
                  className="nf-pin"
                >
                  <PrintImage url={card.url} name={card.name} />
                  <X aria-hidden className="nf-pin-x" />
                </button>
                {i > 0 && (
                  <button
                    type="button"
                    aria-label={`Move ${card.name} left`}
                    onClick={() => moveLeft(i)}
                    className="nf-textlink w-full justify-center"
                  >
                    <ArrowLeft aria-hidden className="h-4 w-4" />
                    Left
                  </button>
                )}
              </li>
            );
          })}
        </ol>
        <h3 className="mt-4 font-bold">Your cards</h3>
        <p role="status" className="min-h-5 text-label text-muted-foreground">
          {full ? "Take one off the stage to free a spot." : null}
        </p>
        <ul className="mt-1 grid grid-cols-4 gap-2 pb-4 sm:grid-cols-6">
          {held
            .filter((card) => !pins.includes(card.id))
            .map((card) => (
              <li key={card.id}>
                <button
                  type="button"
                  aria-label={`Put ${card.name} on the stage`}
                  disabled={full}
                  onClick={() =>
                    setPins((now) => (now.length < SHOWCASE_SPOTS ? [...now, card.id] : now))
                  }
                  className="nf-pin disabled:opacity-45"
                >
                  <PrintImage url={card.url} name={card.name} sizes="110px" />
                </button>
              </li>
            ))}
        </ul>
      </div>
      <DrawerFooter>
        <button
          type="button"
          onClick={() => {
            onSave(pins);
            onOpenChange(false);
          }}
          className="nf-btn nf-btn-lg w-full"
        >
          Save display · {pins.length} / {SHOWCASE_SPOTS}
        </button>
      </DrawerFooter>
    </>
  );
}
