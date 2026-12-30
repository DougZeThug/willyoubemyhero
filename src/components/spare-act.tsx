import { useRef, useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { offlineReason } from "@/hooks/use-online";
import { NOW_SAYS, type HeldCopy } from "@/lib/pack-now";
import { finishesOf } from "@/lib/spare-titles";
import { cn } from "@/lib/utils";

type Doing = {
  /** The card, as whoever goes by ear hears it: a pack can have three of these. */
  name: string;
  offline: boolean;
  /** The card went with the choice open, or the signal did: there is no button to go back to. */
  onGone: () => void;
};

const OPTION =
  "min-h-11 rounded-sm px-3 py-2 text-left text-sm font-semibold hover:bg-accent focus-visible:bg-accent disabled:opacity-55";

/**
 * What can be done with a spare, at the end of its line on the receipt.
 *
 * Without a way to trade it there is one thing to do, and the button says it with its price.
 *
 * With one there are two, behind one word. Handing it to somebody comes first: a sale to the house
 * is final and nobody else is in it. Nothing goes from here either way. The one opens the Trading
 * Post with this copy in mind, the other the question that every sale from a receipt asks.
 */
export function SpareAct({
  value,
  onSell,
  onTrade,
  ...doing
}: Doing & { value: number; onSell: () => void; onTrade?: () => void }) {
  const { name, offline } = doing;
  if (!onTrade) {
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
  return (
    <Act word="Trade or sell" className="grid w-52 p-1" {...doing}>
      {(press) => (
        <>
          <button
            type="button"
            aria-label={`Trade this spare, ${name}`}
            className={OPTION}
            {...press(onTrade)}
          >
            Trade this spare
          </button>
          <button
            type="button"
            aria-label={`Sell for ${value} dust, ${name}`}
            className={OPTION}
            {...press(onSell, true)}
          >
            Sell for {value} dust
          </button>
        </>
      )}
    </Act>
  );
}

/**
 * The copies of a card this pack had a better one of, side by side.
 *
 * "This spare" would be the better one: it is what the line is about. Which of them goes is theirs
 * to say, so each stands there by its finish, with what stays when it leaves and with buttons of
 * its own, and none is ever put in the place of another.
 */
export function CompareCopies({
  short,
  copies,
  onSell,
  onTrade,
  ...doing
}: Doing & {
  /** The card without a finish in its name, which here would be one of two. */
  short: string;
  /** Every one of them they hold, the plainest first. */
  copies: readonly HeldCopy[];
  onSell: (copy: HeldCopy) => void;
  onTrade: (copy: HeldCopy) => void;
}) {
  return (
    <Act
      word="Compare copies"
      // Five finishes of one card, or large letters, are more than there is room for on a phone.
      className="max-h-(--radix-popover-content-available-height) w-68 overflow-y-auto overscroll-contain p-1.5"
      {...doing}
    >
      {(press) => (
        <ul className="divide-y divide-border">
          {alike(copies).map(({ copy, count }) => {
            const { id, finish, dealt, value, committed } = copy;
            const which = count > 1 ? `one ${finish}` : `the ${finish}`;
            return (
              <li key={id} className="px-2 py-2.5">
                <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                  <strong>{count > 1 ? `${count} × ${finish}` : finish}</strong>
                  <span className="text-meta text-muted-foreground">
                    {dealt ? "From this pack" : "Yours before"}
                  </span>
                </p>
                <p className="text-meta text-muted-foreground">
                  {committed
                    ? NOW_SAYS[committed]
                    : `Without it you keep ${finishesOf(copies.filter((other) => other !== copy))}`}
                </p>
                {!committed && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      aria-label={`Trade ${which}, ${short}`}
                      className={cn(OPTION, "grow bg-secondary text-center")}
                      {...press(() => onTrade(copy))}
                    >
                      Trade
                    </button>
                    <button
                      type="button"
                      aria-label={`Sell ${which} for ${value} dust, ${short}`}
                      className={cn(OPTION, "grow bg-secondary text-center")}
                      {...press(() => onSell(copy), true)}
                    >
                      Sell for {value}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Act>
  );
}

/** Copies there is nothing to tell apart by, once. The one from this pack is always by itself. */
function alike(copies: readonly HeldCopy[]) {
  const each = new Map<string, { copy: HeldCopy; count: number }>();
  for (const copy of copies) {
    const key = [copy.finish, copy.value, copy.committed, copy.dealt].join();
    const seen = each.get(key);
    if (seen) seen.count += 1;
    else each.set(key, { copy, count: 1 });
  }
  return [...each.values()];
}

type Press = (
  go: () => void,
  /** It opens a question of its own, which takes the focus and gives it back itself. */
  asks?: boolean,
) => { disabled: boolean; onClick: () => void };

/** One button at the end of the line, and what there is to press beside it once it is open. */
function Act({
  word,
  name,
  offline,
  onGone,
  className,
  children,
}: Doing & { word: string; className: string; children: (press: Press) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // The sale's question has the focus by the time this is off the screen.
  const asking = useRef(false);
  const press: Press = (go, asks = false) => ({
    disabled: offline,
    ...offlineReason(offline),
    onClick: () => {
      asking.current = asks;
      setOpen(false);
      go();
    },
  });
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
        aria-label={`${word}, ${name}`}
        className="nf-receipt-act"
      >
        {word}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={12}
        aria-label={`${word}, ${name}`}
        className={cn("max-w-[calc(100vw-1.5rem)] motion-reduce:animate-none", className)}
        onCloseAutoFocus={(event) => {
          if (asking.current) event.preventDefault();
          else if (button.current?.disabled !== false && document.activeElement === document.body)
            onGone();
        }}
      >
        {children(press)}
      </PopoverContent>
    </Popover>
  );
}
