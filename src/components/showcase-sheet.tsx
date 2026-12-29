import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react";
import { ArrowLeft, Plus, X } from "lucide-react";
import { flushSync } from "react-dom";
import { CardSearch, worthSearching } from "@/components/card-search";
import { PrintImage } from "@/components/print-image";
import { ReadFailed } from "@/components/read-failed";
import type { StageCard } from "@/components/showcase-stage";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { PinName, SpotMark, WhichComesOff } from "@/components/which-comes-off";
import { swapped } from "@/hooks/use-display-change";
import { useCardLabels, useSetName } from "@/hooks/use-secret-collections";
import type { StageEditor } from "@/hooks/use-stage";
import { featuredSpot, LINE_LENGTH, SHOWCASE_SPOTS } from "@/lib/showcase";
import { vaultSearch } from "@/lib/vault-search";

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
  const title = useRef<HTMLHeadingElement>(null);
  const many = worthSearching(props.stage.held.length, "");
  const { open, onOpenChange } = props;
  const { owner } = props.stage;
  /** Whose sheet it is, from when it opens until it is all the way down again. */
  const [its, setIts] = useState({ open: false, owner });
  if (its.open !== open) setIts({ open, owner: open ? owner : its.owner });
  // Somebody else is signed in by now, from another tab. The draft was not theirs, and their own
  // display may not have been read yet: a sheet over that would save an empty one.
  const stale = its.owner !== owner;
  useEffect(() => {
    if (open && stale) onOpenChange(false);
  }, [open, stale, onOpenChange]);
  return (
    <Drawer
      open={open && !stale}
      onOpenChange={onOpenChange}
      shouldScaleBackground={false}
      container={props.container}
      // Vaul leaves the focus where it was unless told, which over a stage is on a button that
      // has just gone out of reach.
      autoFocus
    >
      <DrawerContent
        // One height whatever is found, or the field would sink away under the thumb typing in it.
        className={many ? "h-[94dvh]" : "max-h-[94dvh]"}
        // On the title, and not on the first thing that takes it: with nothing on the stage that
        // is the search, which brings the keyboard up over the cards.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          title.current?.focus({ preventScroll: true });
        }}
      >
        {/* Mounted with the sheet, so an abandoned draft is gone the next time it opens. */}
        {!stale && <Editor {...props} title={title} />}
      </DrawerContent>
    </Drawer>
  );
}

type EditorProps = {
  stage: StageEditor;
  onSave: (ids: string[], line: string) => boolean;
  onRetry: () => void;
  onOpenChange: (open: boolean) => void;
  title: RefObject<HTMLHeadingElement | null>;
};

function Editor({ stage, onSave, onRetry, onOpenChange, title }: EditorProps) {
  const { held, unread, late } = stage;
  const [draft, setDraft] = useState<readonly string[]>(() => stage.start ?? []);
  const [line, setLine] = useState(stage.line);
  // The field once there is a title, and until the sheet closes once somebody asked for one.
  // Always there, it took the room in which the first cards to choose from are named now.
  const [titled, setTitled] = useState(stage.line !== "");
  const field = useRef<HTMLInputElement>(null);
  const addTitle = () => {
    // In the tap itself, which is when a phone lets a field have its keyboard.
    flushSync(() => setTitled(true));
    field.current?.focus();
  };
  const [refused, setRefused] = useState(false);
  const [query, setQuery] = useState("");
  /** The card that waits for a spot while the question is up. */
  const [incoming, setIncoming] = useState<string | null>(null);
  /** What the last tap did, beside the list it was made in: the stage may be far above it. */
  const [said, setSaid] = useState("");
  const labelOf = useCardLabels(held);
  const byId = new Map(held.map((card) => [card.id, card]));
  // Looked at again on every render: a card that was still on its way when the sheet opened
  // can turn out to be one they have since traded away.
  const pins = draft.filter((id) => byId.has(id) || unread(id));
  const spots = pins.map((id) => ({ id, card: byId.get(id) ?? null }));
  // From the second card on: before that there is no together, and the first thing in the sheet
  // would be a field, which brings the keyboard up over the cards.
  const several = pins.length > 1;
  const put = (ids: readonly string[], says: string) => {
    setDraft(ids);
    setSaid(says);
  };
  const { list, leave, arrive } = useListPlace();

  const waiting = incoming === null ? undefined : byId.get(incoming);
  if (waiting && pins.length >= SHOWCASE_SPOTS) {
    return (
      <WhichComesOff
        incoming={waiting}
        spots={spots}
        loading={late === "loading"}
        line={line}
        lineNote="The title stays. You can change it before you save."
        onPick={(out, off, on) => {
          put(
            pins.map((id) => (id === out ? waiting.id : id)),
            `${swapped(on, off)}.`,
          );
          leave(null);
          setIncoming(null);
        }}
        onCancel={() => setIncoming(null)}
      />
    );
  }

  return (
    <>
      <div ref={arrive} className="min-h-0 flex-1 overflow-y-auto px-5">
        {/* It goes with the rest of the sheet: at twice the text size there would be no room left
            for a card between a title that stayed and the buttons under it. */}
        <DrawerHeader className="px-0">
          {/* The button is as tall as a finger, and that takes nothing from what is under it. In
              pixels: twice the text size has no more room to give here, rather less. */}
          <div className="-my-[10px] flex min-h-11 flex-wrap items-center justify-between gap-x-2">
            <DrawerTitle ref={title} tabIndex={-1} className="outline-none">
              Edit showcase
            </DrawerTitle>
            {several && !titled && (
              <button type="button" onClick={addTitle} className="nf-textlink">
                <Plus aria-hidden className="h-4 w-4" />
                Add a title
              </button>
            )}
          </div>
          <DrawerDescription>Up to three cards, kept on this phone.</DrawerDescription>
        </DrawerHeader>
        <OnTheStage
          spots={spots}
          loading={late === "loading"}
          labelOf={labelOf}
          onOrder={(ids) => put(ids, "")}
          onTake={(id, label) =>
            put(
              pins.filter((pin) => pin !== id),
              `${label} came off.`,
            )
          }
        />
        {several && titled && <TitleField field={field} line={line} onLine={setLine} />}
        <h3 className="mt-2 font-bold">Your cards</h3>
        {late === "failed" && (
          <ReadFailed
            says="Some of your cards couldn't be read. What is on the stage keeps its place."
            onRetry={onRetry}
          />
        )}
        <Candidates
          list={list}
          held={held}
          pins={pins}
          query={query}
          onQuery={(next) => {
            setQuery(next);
            setSaid("");
          }}
          said={said}
          hint={
            late === "loading"
              ? "The rest of your cards are on their way."
              : pins.length >= SHOWCASE_SPOTS
                ? "Pick a card, then say which one comes off."
                : ""
          }
          onPick={(card) => {
            if (pins.length < SHOWCASE_SPOTS)
              return put([...pins, card.id], `${labelOf(card)} is in.`);
            leave(card.id);
            setIncoming(card.id);
          }}
        />
      </div>
      <SaveBar
        count={pins.length}
        refused={refused}
        onSave={() => (onSave(pins, line) ? onOpenChange(false) : setRefused(true))}
        onClose={() => onOpenChange(false)}
      />
    </>
  );
}

/**
 * Where the list was when the question took its place, and which card had been tapped in it.
 *
 * Answered, the sheet goes back to its top, where the card now stands, and reads out what
 * happened. Called off, it is at the very card again.
 */
function useListPlace() {
  const list = useRef<HTMLDivElement>(null);
  const place = useRef<{ top: number; card: string | null } | null>(null);
  const leave = (card: string | null) => {
    place.current = { top: card ? (list.current?.parentElement?.scrollTop ?? 0) : 0, card };
  };
  // As a ref and not an effect: the sheet puts its content on the page a beat after itself.
  const arrive = useCallback((box: HTMLDivElement | null) => {
    const back = place.current;
    if (!box || !back) return;
    place.current = null;
    box.scrollTop = back.top;
    const to = back.card ? `[data-card="${CSS.escape(back.card)}"]` : "[role=status]";
    box.querySelector<HTMLElement>(to)?.focus({ preventScroll: true });
  }, []);
  return { list, leave, arrive };
}

/** The three spots, in their order, each with its name and the ways to move or take it. */
function OnTheStage({
  spots,
  loading,
  labelOf,
  onOrder,
  onTake,
}: {
  spots: readonly { id: string; card: StageCard | null }[];
  loading: boolean;
  labelOf: (card: StageCard) => string;
  onOrder: (ids: readonly string[]) => void;
  onTake: (id: string, label: string) => void;
}) {
  const featured = spots.length > 0 ? featuredSpot(spots.length) : -1;
  const moveLeft = (at: number) => {
    const next = spots.map((spot) => spot.id);
    const [id] = next.splice(at, 1);
    if (id) next.splice(at - 1, 0, id);
    onOrder(next);
  };
  return (
    <ol className="grid grid-cols-3 gap-3" aria-label="On the stage">
      {Array.from({ length: SHOWCASE_SPOTS }, (_, i) => {
        const spot = spots[i];
        if (!spot)
          return (
            <li key={`empty-${i}`}>
              <SpotMark />
              <div className="nf-pin-empty">
                <Plus aria-hidden className="h-5 w-5" />
                <span className="sr-only">Empty spot {i + 1}</span>
              </div>
            </li>
          );
        const { id, card } = spot;
        const label = card ? labelOf(card) : `card ${i + 1}`;
        return (
          <li key={id} className="flex flex-col">
            <SpotMark featured={i === featured} />
            {card ? (
              <>
                <button
                  type="button"
                  aria-label={`Take ${label} off the stage`}
                  onClick={() => onTake(id, label)}
                  className="nf-pin"
                >
                  <PrintImage url={card.url} name={card.name} />
                  <X aria-hidden className="nf-pin-x" />
                </button>
                <PinName card={card} />
              </>
            ) : loading ? (
              <div className="nf-pin-empty text-label">Loading…</div>
            ) : (
              // It can still come down by hand. Not while it is on its way: nobody knows
              // yet which card they would be taking down.
              <button
                type="button"
                aria-label={`Take ${label} off the stage. It could not be read.`}
                onClick={() => onTake(id, "A card")}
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
                // On one line with its neighbour's, however long either name is.
                className="nf-textlink mt-auto w-full justify-center"
              >
                <ArrowLeft aria-hidden className="h-4 w-4" />
                Left
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** What they call the three. */
function TitleField({
  field,
  line,
  onLine,
}: {
  field: RefObject<HTMLInputElement | null>;
  line: string;
  onLine: (line: string) => void;
}) {
  const id = useId();
  return (
    <>
      <label htmlFor={id} className="mt-3 block font-bold">
        What are they together?
      </label>
      <input
        id={id}
        ref={field}
        value={line}
        onChange={(e) => onLine(e.target.value)}
        maxLength={LINE_LENGTH}
        placeholder="My emergency contacts"
        autoComplete="off"
        aria-describedby={`${id}-note`}
        className="nf-field mt-1.5"
      />
      <p id={`${id}-note`} className="mt-1 text-label text-muted-foreground">
        Only if you like. It stands over them on this phone and is never part of a share.
      </p>
    </>
  );
}

/**
 * Everything that could go up, by name. None of it is ever greyed out: with all three spots
 * taken a tap still picks the card, and the next question is whose spot it gets. It used to be
 * the other way round, and a hundred cards stood there dead until somebody had taken one down.
 */
function Candidates({
  list,
  held,
  pins,
  query,
  onQuery,
  said,
  hint,
  onPick,
}: {
  list: RefObject<HTMLDivElement | null>;
  held: readonly StageCard[];
  /** The ones that stand on the stage, and so are not in the list. */
  pins: readonly string[];
  query: string;
  onQuery: (query: string) => void;
  /** What the last tap did. */
  said: string;
  /** What there is to say otherwise. */
  hint: string;
  onPick: (card: StageCard) => void;
}) {
  const setName = useSetName();
  const setOf = (card: StageCard) =>
    card.collection === undefined ? "Roster" : setName(card.collection);
  const searchable = worthSearching(held.length, query);
  const finds = searchable ? vaultSearch(query) : null;
  const matches = finds
    ? held.filter((card) => finds(card.name, [...(card.known ?? []), setOf(card) ?? ""]))
    : held;
  const found = matches.filter((card) => !pins.includes(card.id));
  const none =
    found.length > 0 || !finds
      ? ""
      : matches.length > 0
        ? "Already on the stage."
        : "None of your cards goes by that.";
  // The field to the top of the sheet and the first answer right under it. Anywhere lower and a
  // keyboard has the half that the answers are in, and further down they would have gone by.
  const toTop = () => {
    const box = list.current?.parentElement;
    if (!list.current || !box) return;
    box.scrollTop += list.current.getBoundingClientRect().top - box.getBoundingClientRect().top;
  };
  return (
    // As tall as the sheet whatever is found, so that the field can always come to its top.
    <div ref={list} className="min-h-full">
      {/* It stays at the top while the cards go by under it, and what a tap did is said there. */}
      <div
        className="sticky top-0 z-10 -mx-5 bg-card px-5 pb-1 pt-1.5"
        onFocus={(e) => {
          if (e.target.tagName === "INPUT") toTop();
        }}
      >
        {searchable && (
          <CardSearch
            query={query}
            onQuery={(next) => {
              onQuery(next);
              toTop();
            }}
            label="Find one of your cards"
          />
        )}
        <p
          role="status"
          tabIndex={-1}
          className="mt-1.5 min-h-5 text-label text-muted-foreground outline-none"
        >
          {said || none || hint}
        </p>
      </div>
      <ul className="mt-1 grid grid-cols-[repeat(auto-fill,minmax(min(5.25rem,45%),1fr))] gap-x-3 gap-y-4 pb-4 sm:grid-cols-4">
        {found.map((card) => {
          const set = setOf(card);
          return (
            <li key={card.id}>
              <button
                type="button"
                data-card={card.id}
                aria-label={`Put ${card.name}${set ? `, ${set}` : ""} on the stage`}
                onClick={() => onPick(card)}
                className="group w-full cursor-pointer"
              >
                <span className="nf-pin">
                  <PrintImage url={card.url} name={card.name} sizes="110px" />
                </span>
                <PinName card={card} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function SaveBar({
  count,
  refused,
  onSave,
  onClose,
}: {
  count: number;
  refused: boolean;
  onSave: () => void;
  onClose: () => void;
}) {
  return (
    <DrawerFooter className="border-t border-line pt-3">
      {refused && (
        <p role="alert" className="text-label">
          This phone didn't save it: its browser is full, or blocks storage. It is on the stage for
          now, and reloading or closing the app loses it.
        </p>
      )}
      <div className="flex flex-wrap-reverse gap-2">
        <button type="button" onClick={onClose} className="nf-btn nf-btn-alt grow">
          {refused ? "Leave it for now" : "Cancel"}
        </button>
        <button type="button" onClick={onSave} className="nf-btn grow-[3]">
          {refused ? "Try again" : "Save display"} · {count} / {SHOWCASE_SPOTS}
        </button>
      </div>
    </DrawerFooter>
  );
}
