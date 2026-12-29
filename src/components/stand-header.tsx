import type { ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { LivePose } from "@/components/brand/live-mascot";

/** One gives way to the other in the same place, and neither is ever just there or just gone. */
const FADES = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.22 } },
  exit: { opacity: 0, transition: { duration: 0.14 } },
  // A name that takes a second line all the same goes up into the room over it. The card under
  // it has been lying there since before the name was known, and is not pushed down by it.
  className: "col-start-1 row-start-1 -mt-8 max-w-full",
};

/** Past this a name takes two lines at the usual size, so it is set smaller. */
const LONG_NAME = 18;

/**
 * What is said over the card on the stand.
 *
 * Face down it says the same of every card, in words and to a screen reader: nothing here
 * may know what is coming. It is quiet while the card is turning, because the card has the
 * floor, and then it names it.
 */
export function StandHeader({
  heading,
  name,
  spare = false,
  hurried = false,
  quiet,
  children,
}: {
  /** "1 / 3". The e2e suite reads it to know the stand has the screen, and which step it is on. */
  heading: string;
  /** Null until the card has been turned and has come to rest. */
  name: string | null;
  /** Another copy of a card they hold, no better than the one they have. */
  spare?: boolean;
  /** "Reveal all" is going through the pack. A name is up for less time than a shrug takes. */
  hurried?: boolean;
  /** The light is climbing, or the card is turning. */
  quiet: boolean;
  /** The line under the name. */
  children?: ReactNode;
}) {
  const [at, of] = heading.split(" / ");
  return (
    <div className="nf-pack-head">
      <span data-testid="stand-step" className="sr-only">
        {heading}
      </span>
      <div className="grid max-w-full items-end justify-items-center">
        {/* Announced once it says something new. Nothing before the turn is news. */}
        <div role="status" className="contents">
          <AnimatePresence>
            {name && (
              <motion.div
                key={heading}
                {...FADES}
                data-long={name.length > LONG_NAME ? "" : undefined}
              >
                <div className="flex max-w-full items-end justify-center gap-2">
                  {spare && <LivePose pose="shrug" acts={!hurried} className="w-[58px]" />}
                  <div className={spare ? "min-w-0 text-left" : "min-w-0"}>
                    <h2 className="nf-title">{name}</h2>
                    {children}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <AnimatePresence>
          {!name && !quiet && (
            <motion.div key={heading} {...FADES}>
              <h2 className="nf-title">Who&apos;s inside?</h2>
              <p className="mt-1.5 text-sm text-muted-foreground">
                Card {at} of {of}
              </p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
