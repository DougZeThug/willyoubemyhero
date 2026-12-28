// The Showcase, its title and the notes somebody made on this phone as a guest, offered to the
// name they claimed as that guest (left-behind.ts). What they were told before is stays-on-phone.tsx.
import { useId, useState, type ReactNode } from "react";
import { PrintImage } from "@/components/print-image";
import { NoteSlip } from "@/components/edition-note";
import type { StageCard } from "@/components/showcase-stage";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useCardLabels } from "@/hooks/use-secret-collections";
import { copyNotes, useNotesOf, type EditionNote } from "@/lib/edition-notes";
import { listed, plural } from "@/lib/format";
import { leaveWithGuest, noteCopied, useCopied, useGuestsBefore } from "@/lib/left-behind";
import { copyDisplay, showcaseOwner, useDisplayOf, type Display } from "@/lib/showcase";
import { cn } from "@/lib/utils";

type Thing =
  | { key: "display"; display: Display; mine: Display | null }
  | { key: string; note: EditionNote; mine: EditionNote | null };

/** What is under the guest, was not copied before and is not the same under their name already. */
function useThings(guest: string, actor: string, eventId: string | null): Thing[] {
  const notes = useNotesOf(guest);
  const myNotes = useNotesOf(actor);
  const display = useDisplayOf(showcaseOwner(guest, eventId));
  const copied = useCopied(guest);
  const mine = useDisplayOf(showcaseOwner(actor, eventId));
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return [
    ...(display && !copied.includes(showcaseOwner(guest, eventId)) && !same(display, mine)
      ? [{ key: "display" as const, display, mine }]
      : []),
    ...Object.entries(notes)
      .filter(([id, note]) => !copied.includes(id) && !same(note, myNotes[id]))
      .map(([id, note]) => ({ key: id, note, mine: myNotes[id] ?? null })),
  ];
}

/**
 * After it, on You: the copy, for the one person the phone knows was that guest.
 *
 * It asks and never copies by itself, and everything is looked at first. Whatever they have made
 * under their own name since is shown beside it, and stays unless they say otherwise.
 */
export function LeftBehind(props: Offered) {
  const guests = useGuestsBefore(props.actor);
  return <Offers {...props} guests={guests} />;
}

type Offered = {
  actor: string | null;
  name: string;
  eventId: string | null;
  held: readonly StageCard[];
  className?: string;
};

/** One guest at a time. One with nothing left to copy must not hide what another one made. */
function Offers({ guests, ...props }: Offered & { guests: readonly string[] }) {
  const [guest, ...others] = guests;
  if (!guest || !props.actor) return null;
  return (
    <Offer
      key={guest}
      {...props}
      actor={props.actor}
      guest={guest}
      otherwise={<Offers {...props} guests={others} />}
    />
  );
}

function Offer({
  guest,
  actor,
  name,
  eventId,
  held,
  className,
  otherwise,
}: Offered & { guest: string; actor: string; otherwise: ReactNode }) {
  const things = useThings(guest, actor, eventId);
  const [open, setOpen] = useState(false);
  // The sheet stays while it is open, also once everything in it has been copied.
  if (things.length === 0 && !open) return otherwise;
  const display = things.some((thing) => thing.key === "display");
  const notes = things.length - (display ? 1 : 0);
  return (
    <section
      aria-label="Made before you had a name"
      className={cn("surface-panel rounded-xl border border-line p-4", className)}
    >
      <h2 className="font-bold">Still with the guest on this phone</h2>
      <p className="mt-1 text-meta text-muted-foreground">
        {listed([
          ...(display ? ["A display"] : []),
          ...(notes > 0 ? [plural(notes, "edition note")] : []),
        ])}
        , from before you were {name}.
      </p>
      <button
        type="button"
        className="nf-btn nf-btn-alt nf-btn-sm mt-3"
        onClick={() => setOpen(true)}
      >
        See what to copy
      </button>
      <Drawer open={open} onOpenChange={setOpen} shouldScaleBackground={false} autoFocus>
        <DrawerContent className="max-h-[92dvh]">
          <Review
            things={things}
            name={name}
            held={held}
            onCopy={(keys) => {
              const notes = copyNotes(guest, actor, keys);
              const stage =
                !keys.includes("display") ||
                copyDisplay(showcaseOwner(guest, eventId), showcaseOwner(actor, eventId));
              if (!notes || !stage) return false;
              const shown = showcaseOwner(guest, eventId);
              noteCopied(
                guest,
                keys.map((key) => (key === "display" ? shown : key)),
              );
              return true;
            }}
            onLeave={() => leaveWithGuest(guest)}
            onClose={() => setOpen(false)}
          />
        </DrawerContent>
      </Drawer>
    </section>
  );
}

function Review({
  things: now,
  name,
  held,
  onCopy,
  onLeave,
  onClose,
}: {
  things: readonly Thing[];
  name: string;
  held: readonly StageCard[];
  /** False when the phone would not save them. */
  onCopy: (keys: readonly string[]) => boolean;
  onLeave: () => void;
  onClose: () => void;
}) {
  // As they were when the sheet came up: what has been copied is no longer among them.
  const [things] = useState(now);
  // Nothing of their own is replaced unless they tick it.
  const [ticked, setTicked] = useState<readonly string[]>(() =>
    things.filter((thing) => !thing.mine).map((thing) => thing.key),
  );
  const [refused, setRefused] = useState(false);
  const labelOf = useCardLabels(held);
  const byId = new Map(held.map((card) => [card.id, card]));
  const titleOf = (thing: Thing) => {
    if ("display" in thing) return "Your Showcase";
    const card = byId.get(thing.key);
    return card ? `The note on ${labelOf(card)}` : "A note on a card that can't be shown now";
  };
  return (
    <>
      {/* Everything but the one button scrolls. With large text the title and three buttons had the
          sheet to themselves, and what they were about was a line and a half high. */}
      <div className="overflow-y-auto">
        <DrawerHeader>
          <DrawerTitle>Copy to {name}?</DrawerTitle>
          <DrawerDescription>
            What is ticked is copied, on this phone only. The guest keeps the first ones.
          </DrawerDescription>
        </DrawerHeader>
        <ul className="space-y-5 px-5">
          {things.map((thing) => (
            <Row
              key={thing.key}
              title={titleOf(thing)}
              clash={thing.mine !== null}
              on={ticked.includes(thing.key)}
              onToggle={(on) =>
                setTicked(on ? [...ticked, thing.key] : ticked.filter((key) => key !== thing.key))
              }
              theirs={<Shown thing={thing} cards={byId} />}
              mine={<Shown thing={thing} cards={byId} own />}
            />
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap justify-center gap-x-6 px-5">
          <button type="button" className="nf-textlink" onClick={onClose}>
            {refused ? "Leave it for now" : "Not now"}
          </button>
          {!refused && (
            <button
              type="button"
              className="nf-textlink"
              onClick={() => {
                onLeave();
                onClose();
              }}
            >
              Leave them with the guest
            </button>
          )}
        </div>
      </div>
      <DrawerFooter>
        {refused && (
          <p role="alert" className="text-label">
            This phone didn't save them: its browser is full, or blocks storage. They are in place
            for now, and reloading the app loses the copies. The guest still has the first ones.
          </p>
        )}
        <button
          type="button"
          disabled={ticked.length === 0}
          className="nf-btn nf-btn-lg w-full disabled:opacity-50"
          onClick={() => (onCopy(ticked) ? onClose() : setRefused(true))}
        >
          {refused ? "Try again" : `Copy ${ticked.length} of ${things.length}`}
        </button>
      </DrawerFooter>
    </>
  );
}

function Row({
  title,
  clash,
  on,
  onToggle,
  theirs,
  mine,
}: {
  title: string;
  /** They have made one of their own since. */
  clash: boolean;
  on: boolean;
  onToggle: (on: boolean) => void;
  theirs: ReactNode;
  mine: ReactNode;
}) {
  const id = useId();
  return (
    <li>
      <label htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-3 font-bold">
        <Checkbox
          id={id}
          checked={on}
          onCheckedChange={(checked) => onToggle(checked === true)}
          aria-describedby={clash ? `${id}-clash` : undefined}
        />
        <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
      </label>
      {theirs}
      {clash && (
        <div className="mt-2 border-l border-line pl-3">
          <p id={`${id}-clash`} className="mb-1.5 text-label text-muted-foreground">
            {on
              ? "This one of yours goes, and the guest's takes its place:"
              : "You have one of your own, and it stays:"}
          </p>
          {mine}
        </div>
      )}
    </li>
  );
}

/** One of them as it looks, the guest's or their own. */
function Shown({
  thing,
  cards,
  own = false,
}: {
  thing: Thing;
  cards: ReadonlyMap<string, StageCard>;
  own?: boolean;
}) {
  if ("note" in thing) {
    const note = own ? thing.mine : thing.note;
    return note && <NoteSlip note={note} />;
  }
  const display = own ? thing.mine : thing.display;
  if (!display) return null;
  const there = display.ids.flatMap((id) => cards.get(id) ?? []);
  const away = display.ids.length - there.length;
  return (
    <>
      {display.line && <p className="mb-1.5">{display.line}</p>}
      <ul className="grid max-w-64 grid-cols-3 gap-2" aria-label="The cards in it">
        {there.map((card) => (
          <li key={card.id} className="aspect-[5/7] overflow-hidden rounded-md bg-ink">
            <PrintImage url={card.url} name={card.name} alt={card.name} sizes="90px" />
          </li>
        ))}
      </ul>
      {away > 0 && (
        <p className="mt-1.5 text-label text-muted-foreground">
          {away === 1 ? "One card" : `${away} cards`} in it can't be shown now.
        </p>
      )}
    </>
  );
}
