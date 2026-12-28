import { useId, useState } from "react";
import { ArrowLeft, Plus, X } from "lucide-react";
import { PrintImage } from "@/components/print-image";
import { ReadFailed } from "@/components/read-failed";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useCardLabels } from "@/hooks/use-secret-collections";
import type { StageEditor } from "@/hooks/use-stage";
import { featuredSpot, LINE_LENGTH, SHOWCASE_SPOTS } from "@/lib/showcase";

/**
 * Choosing what stands on the stage.
 *
 * Nothing changes behind the sheet until Save: three cards are one arrangement, and a stage
 * that re-dealt itself on every tap would have somebody chasing it.
 */
export function ShowcaseSheet(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stage: StageEditor;
  /** False when the phone would not save it. The sheet stays then, with the draft in it. */
  onSave: (ids: string[], line: string) => boolean;
  /** Read again whatever would not come. */
  onRetry: () => void;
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
  stage: { held, start, unread, late, line: before },
  onSave,
  onRetry,
  onOpenChange,
}: {
  stage: StageEditor;
  onSave: (ids: string[], line: string) => boolean;
  onRetry: () => void;
  onOpenChange: (open: boolean) => void;
}) {
  const [draft, setDraft] = useState<readonly string[]>(() => start ?? []);
  const [line, setLine] = useState(before);
  const [refused, setRefused] = useState(false);
  const lineId = useId();
  const labelOf = useCardLabels(held);
  const byId = new Map(held.map((card) => [card.id, card]));
  // Looked at again on every render: a card that was still on its way when the sheet opened
  // can turn out to be one they have since traded away.
  const pins = draft.filter((id) => byId.has(id) || unread(id));
  const full = pins.length >= SHOWCASE_SPOTS;
  const featured = pins.length > 0 ? featuredSpot(pins.length) : -1;

  const take = (id: string) => setDraft(pins.filter((pin) => pin !== id));
  const moveLeft = (at: number) => {
    const next = [...pins];
    const [id] = next.splice(at, 1);
    if (id) next.splice(at - 1, 0, id);
    setDraft(next);
  };

  return (
    <>
      <DrawerHeader>
        <DrawerTitle>Edit showcase</DrawerTitle>
        <DrawerDescription>
          Up to three cards, kept on this phone. It opens on the featured one.
        </DrawerDescription>
      </DrawerHeader>
      <div className="overflow-y-auto px-5">
        <ol className="grid grid-cols-3 gap-3" aria-label="On the stage">
          {Array.from({ length: SHOWCASE_SPOTS }, (_, i) => {
            const id = pins[i];
            if (id === undefined)
              return (
                <li key={`empty-${i}`}>
                  <SpotMark />
                  <div className="nf-pin-empty">
                    <Plus aria-hidden className="h-5 w-5" />
                    <span className="sr-only">Empty spot {i + 1}</span>
                  </div>
                </li>
              );
            const card = byId.get(id);
            const label = card ? labelOf(card) : `card ${i + 1}`;
            return (
              <li key={id}>
                <SpotMark featured={i === featured} />
                {card ? (
                  <button
                    type="button"
                    aria-label={`Take ${label} off the stage`}
                    onClick={() => take(id)}
                    className="nf-pin"
                  >
                    <PrintImage url={card.url} name={card.name} />
                    <X aria-hidden className="nf-pin-x" />
                  </button>
                ) : late === "loading" ? (
                  <div className="nf-pin-empty text-label">Loading…</div>
                ) : (
                  // It can still come down by hand. Not while it is on its way: nobody knows
                  // yet which card they would be taking down.
                  <button
                    type="button"
                    aria-label={`Take ${label} off the stage. It could not be read.`}
                    onClick={() => take(id)}
                    className="nf-pin-empty cursor-pointer text-label"
                  >
                    Couldn't read this one
                    <X aria-hidden className="nf-pin-x" />
                  </button>
                )}
                {i > 0 && (
                  <button
                    type="button"
                    aria-label={`Move ${label} left`}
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
        {/* From the second one on: before that there is no together, and the first thing in the
            sheet would be a field, which brings the keyboard up over the cards. */}
        {pins.length > 1 && (
          <>
            <label htmlFor={lineId} className="mt-3 block font-bold">
              What are they together?
            </label>
            <input
              id={lineId}
              value={line}
              onChange={(e) => setLine(e.target.value)}
              maxLength={LINE_LENGTH}
              placeholder="My emergency contacts"
              autoComplete="off"
              aria-describedby={`${lineId}-note`}
              className="nf-field mt-1.5"
            />
            <p id={`${lineId}-note`} className="mt-1 text-label text-muted-foreground">
              Only if you like. It stands over them on this phone and is never part of a share.
            </p>
          </>
        )}
        <h3 className="mt-4 font-bold">Your cards</h3>
        <p role="status" className="min-h-5 text-label text-muted-foreground">
          {full
            ? "Take one off the stage to free a spot."
            : late === "loading"
              ? "The rest of your cards are on their way."
              : null}
        </p>
        {late === "failed" && (
          <ReadFailed
            says="Some of your cards couldn't be read. What is on the stage keeps its place."
            onRetry={onRetry}
          />
        )}
        <ul className="mt-1 grid grid-cols-4 gap-2 pb-4 sm:grid-cols-6">
          {held
            .filter((card) => !pins.includes(card.id))
            .map((card) => (
              <li key={card.id}>
                <button
                  type="button"
                  aria-label={`Put ${labelOf(card)} on the stage`}
                  disabled={full}
                  onClick={() => setDraft([...pins, card.id])}
                  className="nf-pin disabled:opacity-45"
                >
                  <PrintImage url={card.url} name={card.name} sizes="110px" />
                </button>
              </li>
            ))}
        </ul>
      </div>
      <DrawerFooter>
        {refused && (
          <p role="alert" className="text-label">
            This phone didn't save it: its browser is full, or blocks storage. It is on the stage
            for now, and reloading or closing the app loses it.
          </p>
        )}
        <button
          type="button"
          onClick={() => (onSave(pins, line) ? onOpenChange(false) : setRefused(true))}
          className="nf-btn nf-btn-lg w-full"
        >
          {refused ? "Try again" : "Save display"} · {pins.length} / {SHOWCASE_SPOTS}
        </button>
        {refused && (
          <button
            type="button"
            className="nf-btn nf-btn-alt w-full"
            onClick={() => onOpenChange(false)}
          >
            Leave it there for now
          </button>
        )}
      </DrawerFooter>
    </>
  );
}

/** Over the spot the Showcase opens on. The others keep the room, so the prints stay level. */
function SpotMark({ featured = false }: { featured?: boolean }) {
  return <p className="nf-mark mb-1 h-5 text-center text-gold">{featured && "Featured"}</p>;
}
