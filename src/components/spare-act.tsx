import { useRef, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { offlineReason } from "@/hooks/use-online";

type Doing = {
  /** The card, as whoever goes by ear hears it: a pack can have three of these. */
  name: string;
  value: number;
  offline: boolean;
  onSell: () => void;
};

/**
 * What can be done with a spare, at the end of its line on the receipt.
 *
 * Without a way to trade it there is one thing to do, and the button says it with its price.
 */
export function SpareAct({
  onTrade,
  onGone,
  ...sale
}: Doing & {
  onTrade?: () => void;
  /** The card went with the choice open, or the signal did: there is no button to go back to. */
  onGone: () => void;
}) {
  const { name, value, offline, onSell } = sale;
  if (onTrade) return <Choice {...sale} onTrade={onTrade} onGone={onGone} />;
  return (
    <button
      type="button"
      onClick={onSell}
      disabled={offline}
      {...offlineReason(offline)}
      // Three of them in a row read "Sell for 15" to whoever goes by ear.
      aria-label={`Sell for ${value} dust, ${name}`}
      className="nf-receipt-act"
    >
      Sell for {value}
    </button>
  );
}

/**
 * Both ways, behind one word.
 *
 * Handing it to somebody comes first: a sale to the house is final and nobody else is in it.
 * Nothing goes from here either way. The one opens the Trading Post with this copy in mind, the
 * other the question that every sale from a receipt asks.
 */
function Choice({
  name,
  value,
  offline,
  onTrade,
  onSell,
  onGone,
}: Doing & { onTrade: () => void; onGone: () => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // The sale's question has the focus by the time this is off the screen, and gives it back itself.
  const asking = useRef(false);
  const options = [
    { does: "Trade this spare", go: onTrade },
    { does: `Sell for ${value} dust`, go: onSell },
  ];
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        asking.current = false;
        setOpen(next);
      }}
    >
      <PopoverTrigger
        ref={button}
        disabled={offline}
        {...offlineReason(offline)}
        aria-label={`Trade or sell, ${name}`}
        className="nf-receipt-act"
      >
        Trade or sell
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={12}
        aria-label={`Trade or sell, ${name}`}
        className="grid w-52 max-w-[calc(100vw-1.5rem)] p-1 motion-reduce:animate-none"
        onCloseAutoFocus={(event) => {
          if (asking.current) event.preventDefault();
          else if (button.current?.disabled !== false && document.activeElement === document.body)
            onGone();
        }}
      >
        {options.map(({ does, go }) => (
          <button
            key={does}
            type="button"
            disabled={offline}
            {...offlineReason(offline)}
            aria-label={`${does}, ${name}`}
            onClick={() => {
              asking.current = go === onSell;
              setOpen(false);
              go();
            }}
            className="min-h-11 rounded-sm px-3 py-2 text-left text-sm font-semibold hover:bg-accent focus-visible:bg-accent disabled:opacity-55"
          >
            {does}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
