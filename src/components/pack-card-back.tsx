import { urlFromSet, type ImageUrlSet } from "@/lib/media";
import { cn } from "@/lib/utils";

/**
 * A back with nothing printed on it: plain foil in a thin frame.
 *
 * The back everybody knows is the one the event uploads. This is what a card wears
 * where there is none, and also for the moment before the uploaded one has arrived,
 * so it carries no picture and no name. A designed back in here would be seen by
 * everybody on every slow connection, whichever back the event had chosen.
 *
 * The opening ceremony and the stand share it: the deck one hands over has to be
 * the card the other is about to show, or the handoff is a visible cut.
 */
export function SealedBack() {
  return (
    <div aria-hidden data-testid="plain-back" className="wax-foil h-full w-full p-[5%]">
      <div className="h-full w-full rounded-lg border border-gold/35" />
    </div>
  );
}

/**
 * A face-down card, for the cards flying out of the pack.
 *
 * Deliberately not `HoloCard`. Three of those means three tilt controllers, three
 * blend-mode foil stacks and three pointer subtrees for cards nobody can touch,
 * during the busiest two seconds this app has — and `HoloCard` puts
 * `role="button" aria-pressed` on anything with a back, which is the exact
 * selector the e2e suite uses to find the card on the stand.
 */
export function PackCardBack({
  art,
  className,
  inGrid = false,
}: {
  art: ImageUrlSet | null;
  className?: string;
  /**
   * Set by the vault's locked slots, and by nothing in the ceremony.
   *
   * A shelf holds one of these per card nobody has packed yet, and every one of
   * them was decoding the same 1200px back — a full-size image per slot for a
   * picture the eye reads as "shut" at any size (§21). In a grid this takes the
   * 320px rendition and defers anything below the fold. The pack's own cards keep
   * `large` and eager: there are three of them, they are the size of the screen,
   * and a back that pops in mid-tear is a visible seam in the one animation this
   * app is built around.
   */
  inGrid?: boolean;
}) {
  const url = urlFromSet(art, inGrid ? "thumb" : "large");
  return (
    <div className={cn("h-full w-full overflow-hidden rounded-xl", className)}>
      {url ? (
        <img
          src={url}
          alt=""
          aria-hidden
          draggable={false}
          loading={inGrid ? "lazy" : "eager"}
          className="h-full w-full object-cover"
        />
      ) : (
        <SealedBack />
      )}
    </div>
  );
}
