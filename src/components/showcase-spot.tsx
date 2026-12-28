import { useEffect, useState } from "react";
import { Pin } from "lucide-react";
import { PrintImage } from "@/components/print-image";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import type { DisplayPin } from "@/hooks/use-display-pin";
import { useFocusBack } from "@/hooks/use-focus-back";
import { useCardLabels } from "@/hooks/use-secret-collections";
import { featuredSpot, SHOWCASE_SPOTS } from "@/lib/showcase";

/** What was just done to the display from here, and how it stood before. */
type Change = {
  before: readonly string[];
  after: readonly string[];
  says: string;
  /** The phone has it, and not only this page. */
  saved: boolean;
};

const IN = "In your Showcase";
const OUT = "Out of your Showcase";

const same = (a: readonly string[], b: readonly string[]) => a.join() === b.join();

/**
 * Whether this card stands in the Showcase, and the way in or out.
 *
 * In it, that is a state and reads as one: a quiet line with its own Remove. It used to be the
 * same wide gold button as the way in, lit, which looked like the next thing to do and took
 * the card down when somebody did it.
 *
 * A full one asks which card comes off. It used to give up its third spot by itself, under a
 * title that was about the three before, and to say so in a message nobody saw: messages stay
 * away as long as a card has the screen. So the Undo is here too, in the place of the button.
 */
export function ShowcaseSpot({
  display,
  id,
  name,
  asking,
  onAsking,
  container,
}: {
  display: DisplayPin;
  /** The card's favourite id, which is what the Showcase knows it by. */
  id: string;
  name: string;
  /** The sheet with that question is up. Held by the page, which has to keep still under it. */
  asking: boolean;
  onAsking: (open: boolean) => void;
  /** Where the sheet is drawn, when that is over a viewer and not over the page. */
  container?: HTMLElement | null;
}) {
  const now = display.spots.map((spot) => spot.id);
  // Every press puts another button in this one's place. The focus goes along, or a keyboard and
  // a screen reader are thrown back to the top of the page by their own press.
  const button = useFocusBack(asking);
  // Goes by the press and not by what is on display: a card can also come and go because it was
  // traded, and that is nobody's reason to move the focus.
  const [presses, setPresses] = useState(0);
  useEffect(() => {
    if (presses > 0) button.current?.focus({ preventScroll: true });
  }, [presses, button]);
  const [change, setChange] = useState<Change | null>(null);
  // Only while the display is still as it was left. Changed since, from another tab or because a
  // card was traded, there is nothing left to undo that would not undo that too.
  const done = change && same(change.after, now) ? change : null;

  const put = (
    after: readonly string[],
    sound: "cardPick" | "cardPut",
    says: string,
    /** What Undo goes back to, when that is not what is up there now. */
    before: readonly string[] = now,
  ) => {
    const saved = display.set(after, sound);
    setChange({ before, after, says, saved });
    setPresses((n) => n + 1);
  };
  const undo = (to: Change) => {
    const back = to.before.includes(id);
    const saved = display.set(to.before, back ? "cardPick" : "cardPut");
    // Undone on this page only, that is one more thing the phone did not save, and it says so with
    // the same way to try again. A reload would bring back what they have just taken back.
    setChange(saved ? null : { before: to.after, after: to.before, says: back ? IN : OUT, saved });
    setPresses((n) => n + 1);
  };
  const add = () => {
    if (now.length >= SHOWCASE_SPOTS) onAsking(true);
    else put([...now, id], "cardPick", IN);
  };
  const remove = () => {
    const rest = now.filter((pin) => pin !== id);
    put(rest, "cardPut", OUT);
  };

  return (
    <>
      {done || now.includes(id) ? (
        <p className="nf-staged">
          <Pin
            aria-hidden
            className="h-4 w-4 shrink-0"
            fill={now.includes(id) ? "currentColor" : "none"}
          />
          <span role={done ? "status" : undefined} className="min-w-0 flex-1">
            {done ? done.says : IN}
            {done && !done.saved && ". This phone didn't save it, and a reload loses it."}
          </span>
          {done && !done.saved && (
            <button
              type="button"
              onClick={() => put(done.after, "cardPick", done.says, done.before)}
              className="nf-turn"
            >
              Try again
            </button>
          )}
          {done ? (
            <button
              key="undo"
              ref={button}
              type="button"
              onClick={() => undo(done)}
              className="nf-turn -mr-2.5"
            >
              Undo
            </button>
          ) : (
            <button
              key="out"
              ref={button}
              type="button"
              disabled={!display.ready}
              onClick={remove}
              aria-label={`Remove ${name} from your Showcase`}
              className="nf-turn -mr-2.5"
            >
              Remove
            </button>
          )}
        </p>
      ) : (
        <button
          key="in"
          ref={button}
          type="button"
          disabled={!display.ready}
          onClick={add}
          className="nf-btn grow"
        >
          <Pin aria-hidden className="h-4 w-4" />
          Add to Showcase
        </button>
      )}
      <Drawer
        open={asking}
        onOpenChange={onAsking}
        shouldScaleBackground={false}
        container={container}
        autoFocus
      >
        <DrawerContent className="max-h-[92dvh]">
          <WhichComesOff
            display={display}
            name={name}
            onPick={(out, label) => {
              onAsking(false);
              // Another tab answered it while the question was up. A second go would put the card
              // there twice, and the display would be one short.
              if (now.includes(id) || !now.includes(out)) return;
              put(
                now.map((pin) => (pin === out ? id : pin)),
                "cardPick",
                `In your Showcase. ${label} came off.`,
              );
            }}
            onCancel={() => onAsking(false)}
          />
        </DrawerContent>
      </Drawer>
    </>
  );
}

function WhichComesOff({
  display,
  name,
  onPick,
  onCancel,
}: {
  display: DisplayPin;
  name: string;
  onPick: (id: string, label: string) => void;
  onCancel: () => void;
}) {
  // As it was asked, for the moment the sheet takes to go: the new card is up behind it by then.
  const [answered, setAnswered] = useState<DisplayPin | null>(null);
  const { spots, line } = answered ?? display;
  const labelOf = useCardLabels(spots.flatMap(({ card }) => card ?? []));
  const featured = featuredSpot(spots.length);
  return (
    <>
      <DrawerHeader>
        <DrawerTitle>Which card comes off?</DrawerTitle>
        <DrawerDescription>{name} takes its place.</DrawerDescription>
      </DrawerHeader>
      <div className="overflow-y-auto px-5">
        {line && <p className="nf-trio mb-3 mt-0">{line}</p>}
        <ul className="grid grid-cols-3 gap-3" aria-label="In your Showcase now">
          {spots.map(({ id, card }, i) => {
            const label = card ? labelOf(card) : `card ${i + 1}`;
            return (
              <li key={id}>
                <p className="nf-mark mb-1 h-5 text-center text-gold">
                  {i === featured && "Featured"}
                </p>
                <button
                  type="button"
                  aria-label={
                    card ? `Take ${label} off` : `Take ${label} off. It could not be read just now.`
                  }
                  onClick={() => {
                    setAnswered(display);
                    onPick(id, card ? label : "A card");
                  }}
                  className={card ? "nf-pin" : "nf-pin-empty cursor-pointer text-label"}
                >
                  {card ? <PrintImage url={card.url} name={card.name} /> : "Couldn't read this one"}
                </button>
                {card && (
                  <p className="mt-1.5 text-center text-label [overflow-wrap:anywhere]">{label}</p>
                )}
              </li>
            );
          })}
        </ul>
        {line && (
          <p className="mt-3 text-label text-muted-foreground">
            The title stays. Edit in your Vault changes it.
          </p>
        )}
      </div>
      <DrawerFooter>
        <button type="button" onClick={onCancel} className="nf-btn nf-btn-alt w-full">
          Cancel
        </button>
      </DrawerFooter>
    </>
  );
}
