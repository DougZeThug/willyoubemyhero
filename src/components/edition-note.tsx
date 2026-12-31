import { useId, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { PenLine, Undo2 } from "lucide-react";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useSecretActor } from "@/hooks/use-daily-secret";
import { useFocusBack } from "@/hooks/use-focus-back";
import { storageWorks } from "@/lib/device-store";
import {
  cleanNote,
  MAX_POINTS,
  MAX_STROKES,
  NOTE_LENGTH,
  PAD,
  sameNote,
  strokePath,
  useEditionNote,
  type EditionNote,
  type Stroke,
} from "@/lib/edition-notes";
import { cn } from "@/lib/utils";

/** The strip of paper itself: what somebody wrote, or what they drew. */
export function NoteSlip({ note, className }: { note: EditionNote; className?: string }) {
  return (
    <figure aria-label="Edition note" className={cn("nf-note", className)}>
      {"text" in note ? (
        <p>{note.text}</p>
      ) : (
        <svg role="img" aria-label="A doodle" viewBox={`0 0 ${PAD.width} ${PAD.height}`}>
          <Ink strokes={note.ink} />
        </svg>
      )}
    </figure>
  );
}

function Ink({ strokes }: { strokes: readonly Stroke[] }) {
  return strokes.map((stroke, i) => <path key={i} d={strokePath(stroke)} />);
}

/** The slip under a card that is being held up. Drawn only once its owner has asked for it. */
export function CardNote({ id }: { id: string }) {
  const { note } = useEditionNote(useSecretActor(), id);
  return note && <NoteSlip note={note} />;
}

/**
 * Whether a held-up card has its note out, and nothing at all for a card without one.
 *
 * It says that there is a note and never a word of it: the person looking at the screen by now
 * may be the one it is about.
 */
export function NoteToggle({
  id,
  shown,
  onToggle,
}: {
  id: string;
  shown: boolean;
  onToggle: () => void;
}) {
  const { note } = useEditionNote(useSecretActor(), id);
  return (
    note && (
      <button type="button" onClick={onToggle} className="nf-turn">
        {shown ? "Hide note" : "Show note"}
      </button>
    )
  );
}

/**
 * The button on a card's own screen that a note is written and read from.
 *
 * Here and not on the quiet stage: that one is for handing the phone to somebody, and nothing on
 * it asks anybody to write.
 */
export function EditionNoteButton({
  id,
  name,
  open,
  onOpenChange,
  container,
}: {
  /** The card's favourite id. */
  id: string;
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where the sheet is drawn: over the viewer, which has the screen and the focus. */
  container: HTMLElement | null;
}) {
  const actor = useSecretActor();
  const { note, onPhone, keep } = useEditionNote(actor, id);
  const button = useFocusBack(open);
  return (
    <>
      <button ref={button} type="button" onClick={() => onOpenChange(true)} className="nf-textlink">
        <PenLine aria-hidden className="h-4 w-4" />
        {note ? "View note" : "Leave a note"}
      </button>
      <Drawer
        open={open}
        onOpenChange={onOpenChange}
        shouldScaleBackground={false}
        container={container}
        autoFocus
      >
        <DrawerContent className="max-h-[92dvh]">
          {/* Mounted with the sheet, so a draft nobody kept is gone the next time it opens. And
              with whoever is using the phone: what one of them wrote is not kept as the next one's. */}
          <Editor
            key={actor}
            name={name}
            note={note}
            onPhone={onPhone}
            keep={keep}
            onClose={() => onOpenChange(false)}
          />
        </DrawerContent>
      </Drawer>
    </>
  );
}

type Step = "kept" | "erase" | "unerased" | "write" | "check" | "refused";

function Editor({
  name,
  note,
  onPhone,
  keep,
  onClose,
}: {
  name: string;
  note: EditionNote | null;
  /** The one the phone has saved. Another one than `note` while it would not save that. */
  onPhone: EditionNote | null | undefined;
  /** False when the phone would not. */
  keep: (note: EditionNote | null) => boolean;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step>(() => {
    // Gone from the card and still on the phone, which would not let go of it the last time.
    if (!note) return onPhone ? "unerased" : "write";
    return sameNote(note, onPhone) ? "kept" : "refused";
  });
  /** The one they had erased, for a phone that will not even say what it has any more. */
  const [erased, setErased] = useState<EditionNote | null>(null);
  const left = onPhone === undefined ? erased : onPhone;
  const [drawing, setDrawing] = useState(false);
  const [text, setText] = useState("");
  const [ink, setInk] = useState<readonly Stroke[]>([]);
  const [lasts] = useState(storageWorks);
  const draft = cleanNote(drawing ? { ink } : { text });

  if (step === "kept" && note) {
    return (
      <Sheet
        title="Edition note"
        says={`Hold ${name} up and press Show note, and it is under the card.`}
      >
        <NoteSlip note={note} />
        <DrawerFooter className="px-0">
          <button
            type="button"
            className="nf-btn nf-btn-alt w-full"
            onClick={() => setStep("write")}
          >
            Write a new one
          </button>
          <button
            type="button"
            className="nf-textlink justify-center"
            onClick={() => setStep("erase")}
          >
            Erase it
          </button>
        </DrawerFooter>
      </Sheet>
    );
  }

  if (step === "refused" && note) {
    return (
      <Refused
        title="This device didn't save it"
        says={`Its browser is full, or blocks storage. The note is under ${name} for now, and reloading or closing the app loses it.`}
        still="Still not saved"
        note={note}
        onRetry={() => {
          const kept = keep(note);
          if (kept) onClose();
          return kept;
        }}
        onLeave={onClose}
        drop="Don't keep it"
        onDrop={() => {
          keep(onPhone ?? null);
          onClose();
        }}
      />
    );
  }

  if (step === "unerased" && !note && left) {
    return (
      <Refused
        title="This device didn't erase it"
        says={`Its browser is full, or blocks storage. The note is off ${name} for now, and reloading or closing the app brings it back.`}
        still="Still not erased"
        note={left}
        onRetry={() => {
          const gone = keep(null);
          if (gone) onClose();
          return gone;
        }}
        onLeave={onClose}
        drop="Keep the note after all"
        onDrop={() => {
          keep(left);
          onClose();
        }}
      />
    );
  }

  // Asked, and not an Undo afterwards: messages stay away as long as a card has the screen.
  if (step === "erase" && note) {
    return (
      <Sheet
        title="Erase this note?"
        says="It is only on this device, so there is no getting it back."
      >
        <NoteSlip note={note} />
        <DrawerFooter className="px-0">
          <button
            type="button"
            className="nf-btn nf-btn-alt w-full"
            onClick={() => {
              if (keep(null)) return onClose();
              setErased(note);
              setStep("unerased");
            }}
          >
            Yes, erase it
          </button>
          <button
            type="button"
            className="nf-textlink justify-center"
            onClick={() => setStep("kept")}
          >
            Leave it
          </button>
        </DrawerFooter>
      </Sheet>
    );
  }

  if (step === "check" && draft) {
    return (
      <Sheet
        title="Keep this one?"
        says={`Back to whoever owns the phone. It goes with ${name}, and only shows when you say so.`}
      >
        <NoteSlip note={draft} />
        <DrawerFooter className="px-0">
          <button
            type="button"
            className="nf-btn nf-btn-lg w-full"
            onClick={() => (keep(draft) ? onClose() : setStep("refused"))}
          >
            Keep it
          </button>
          <button
            type="button"
            className="nf-btn nf-btn-alt w-full"
            onClick={() => setStep("write")}
          >
            Change it
          </button>
          <button type="button" className="nf-textlink justify-center" onClick={onClose}>
            Don't keep it
          </button>
        </DrawerFooter>
      </Sheet>
    );
  }

  return (
    <Sheet
      title="A note for this card"
      says="Hand the phone to a friend, or put down a memory of your own."
    >
      <div role="group" aria-label="How" className="mb-3 flex gap-1.5">
        {[
          { label: "Type", on: !drawing },
          { label: "Draw", on: drawing },
        ].map(({ label, on }) => (
          <button
            key={label}
            type="button"
            aria-pressed={on}
            className="nf-chip"
            onClick={() => setDrawing(label === "Draw")}
          >
            {label}
          </button>
        ))}
      </div>
      {drawing ? <Pad ink={ink} onInk={setInk} /> : <Words text={text} onText={setText} />}
      {/* Before anybody has put anything into it, and not once it is gone. */}
      <p className="mt-3 text-label text-muted-foreground">
        {lasts
          ? "It is kept on this device only, and never goes into a share or a trade. It belongs to the card and not to one copy of it. Clearing this browser loses it, and so does signing in with another name."
          : "This browser isn't saving anything just now. The note can stay under the card for a while, but reloading or closing the app loses it."}
      </p>
      <DrawerFooter className="px-0">
        <button
          type="button"
          disabled={!draft}
          className="nf-btn nf-btn-lg w-full disabled:opacity-50"
          onClick={() => setStep("check")}
        >
          Done
        </button>
        <button type="button" className="nf-textlink justify-center" onClick={onClose}>
          Cancel
        </button>
      </DrawerFooter>
    </Sheet>
  );
}

/**
 * The phone would not do as it was told, with a note or with taking one away: the browser is full,
 * or blocks storage.
 *
 * The sheet used to close as if it had. The note was under the card, and gone on the next screen,
 * or gone, and back the next morning.
 */
function Refused({
  title,
  says,
  still,
  note,
  onRetry,
  onLeave,
  drop,
  onDrop,
}: {
  title: string;
  /** Why, and what the app being closed makes of it. */
  says: string;
  /** What another try that came to nothing is called. */
  still: string;
  note: EditionNote;
  onRetry: () => boolean;
  onLeave: () => void;
  /** Giving it up, and going by what the phone has. */
  drop: string;
  onDrop: () => void;
}) {
  const [tries, setTries] = useState(0);
  return (
    <Sheet title={title} says={says}>
      <NoteSlip note={note} />
      <p role="status" className="mt-3 min-h-5 text-label text-muted-foreground">
        {tries > 0 && `${still}, after ${tries === 1 ? "another try" : `${tries} more tries`}.`}
      </p>
      <DrawerFooter className="px-0">
        <button
          type="button"
          className="nf-btn nf-btn-lg w-full"
          onClick={() => {
            if (!onRetry()) setTries((n) => n + 1);
          }}
        >
          Try again
        </button>
        <button type="button" className="nf-btn nf-btn-alt w-full" onClick={onLeave}>
          Leave it for now
        </button>
        <button type="button" className="nf-textlink justify-center" onClick={onDrop}>
          {drop}
        </button>
      </DrawerFooter>
    </Sheet>
  );
}

function Sheet({ title, says, children }: { title: string; says: string; children: ReactNode }) {
  return (
    <>
      <DrawerHeader>
        <DrawerTitle>{title}</DrawerTitle>
        <DrawerDescription>{says}</DrawerDescription>
      </DrawerHeader>
      <div className="overflow-y-auto px-5">{children}</div>
    </>
  );
}

function Words({ text, onText }: { text: string; onText: (text: string) => void }) {
  const left = useId();
  return (
    <>
      <textarea
        value={text}
        onChange={(e) => onText(e.target.value)}
        maxLength={NOTE_LENGTH}
        rows={2}
        aria-label="The note"
        aria-describedby={left}
        placeholder="Still owes me twenty dollars"
        className="nf-field resize-none"
      />
      <p id={left} className="mt-1 text-right text-meta text-muted-foreground">
        {NOTE_LENGTH - text.length} left
      </p>
    </>
  );
}

/** Closer together than this, in the sheet's own units, two points are one. */
const STEP = 5;

function Pad({
  ink,
  onInk,
}: {
  ink: readonly Stroke[];
  onInk: (change: (ink: readonly Stroke[]) => readonly Stroke[]) => void;
}) {
  const sheet = useRef<SVGSVGElement>(null);
  /** The finger that is drawing. A second one laid down meanwhile is a palm. */
  const pen = useRef<number | null>(null);
  const spent = ink.reduce((sum, stroke) => sum + stroke.length / 2, 0) >= MAX_POINTS;
  const full = spent || ink.length >= MAX_STROKES;

  const at = (e: PointerEvent) => {
    const box = sheet.current?.getBoundingClientRect();
    if (!box?.width || !box.height) return null;
    const on = (value: number, edge: number) => Math.min(edge, Math.max(0, Math.round(value)));
    return [
      on(((e.clientX - box.left) / box.width) * PAD.width, PAD.width),
      on(((e.clientY - box.top) / box.height) * PAD.height, PAD.height),
    ] as const;
  };
  const down = (e: PointerEvent) => {
    if (pen.current !== null || full || e.button !== 0) return;
    const point = at(e);
    if (!point) return;
    pen.current = e.pointerId;
    sheet.current?.setPointerCapture(e.pointerId);
    onInk((now) => [...now, point]);
  };
  const move = (e: PointerEvent) => {
    if (pen.current !== e.pointerId || spent) return;
    const point = at(e);
    if (!point) return;
    onInk((now) => {
      const line = now.at(-1);
      if (!line) return now;
      const [x = 0, y = 0] = line.slice(-2);
      if (Math.hypot(point[0] - x, point[1] - y) < STEP) return now;
      return [...now.slice(0, -1), [...line, ...point]];
    });
  };
  const up = (e: PointerEvent) => {
    if (pen.current === e.pointerId) pen.current = null;
  };

  return (
    <>
      <svg
        ref={sheet}
        role="img"
        aria-label="Drawing sheet, for a finger or a pen. Type does the same with a keyboard."
        viewBox={`0 0 ${PAD.width} ${PAD.height}`}
        // Or a line drawn downwards pulls the sheet it is on off the screen.
        data-vaul-no-drag
        className="nf-pad"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <Ink strokes={ink} />
      </svg>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <p role="status" className="text-meta text-muted-foreground">
          {full ? "That's all the ink there is." : ""}
        </p>
        <button
          type="button"
          disabled={ink.length === 0}
          onClick={() => onInk((now) => now.slice(0, -1))}
          className="nf-turn -mr-2.5"
        >
          <Undo2 aria-hidden className="h-4 w-4" />
          Undo
        </button>
      </div>
    </>
  );
}
