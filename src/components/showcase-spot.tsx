import { useEffect, useState } from "react";
import { Pin } from "lucide-react";
import { DisplaySaved } from "@/components/display-saved";
import { Drawer, DrawerContent } from "@/components/ui/drawer";
import { WhichComesOff } from "@/components/which-comes-off";
import { useDisplayChange } from "@/hooks/use-display-change";
import type { DisplayPin } from "@/hooks/use-display-pin";
import { useFocusBack } from "@/hooks/use-focus-back";
import { SHOWCASE_SPOTS } from "@/lib/showcase";

const IN = "In your Showcase";
const OUT = "Out of your Showcase";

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
  const change = useDisplayChange(display.owner, { ids: now, line: display.line }, ({ ids }) =>
    display.set(ids, ids.includes(id) ? "cardPick" : "cardPut"),
  );
  // Undone and saved, there is nothing more to say than what the button in its place says.
  const done = change.last?.back && change.last.saved ? null : change.last;

  const put = (after: readonly string[], says: string) => {
    change.put({ ids: after, line: display.line }, () => says);
    setPresses((n) => n + 1);
  };
  const undo = () => {
    change.undo(done?.before.ids.includes(id) ? IN : OUT);
    setPresses((n) => n + 1);
  };
  const retry = () => {
    change.retry();
    setPresses((n) => n + 1);
  };
  const add = () => {
    if (now.length >= SHOWCASE_SPOTS) onAsking(true);
    else put([...now, id], IN);
  };
  const remove = () =>
    put(
      now.filter((pin) => pin !== id),
      OUT,
    );
  // As it was asked, for the moment the sheet takes to go: the new card is up behind it by then.
  const [asked, setAsked] = useState<DisplayPin | null>(null);
  const { spots, line } = (!asking && asked) || display;

  return (
    <>
      {done ? (
        <DisplaySaved
          change={done}
          filled={now.includes(id)}
          onRetry={retry}
          onUndo={undo}
          buttonRef={button}
        />
      ) : now.includes(id) ? (
        <p className="nf-staged">
          <Pin aria-hidden className="h-4 w-4 shrink-0" fill="currentColor" />
          <span>{IN}</span>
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
            incoming={display.cardOf(id) ?? { id, name, collection: null }}
            spots={spots}
            line={line}
            lineNote="The title stays. Edit in your Vault changes it."
            onPick={(out, off) => {
              setAsked(display);
              onAsking(false);
              // Another tab answered it while the question was up. A second go would put the card
              // there twice, and the display would be one short.
              if (now.includes(id) || !now.includes(out)) return;
              put(
                now.map((pin) => (pin === out ? id : pin)),
                `In your Showcase. ${off} came off`,
              );
            }}
            onCancel={() => onAsking(false)}
          />
        </DrawerContent>
      </Drawer>
    </>
  );
}
