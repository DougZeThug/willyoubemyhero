import { CARD_GRID_SIZES } from "@/lib/media";
import { useSteppedImage } from "@/hooks/use-stepped-image";
import { initialsOf } from "@/lib/format";
import type { ImageUrlSet } from "@/lib/media";
import { cn } from "@/lib/utils";

/**
 * A card as a plain picture: no tilt, no foil, no button of its own.
 *
 * For the places that show a card as a thing on a table rather than one in your hand, the
 * stage, the trade felt, a price tag. HoloCard mounts a tilt controller and a blend stack
 * apiece, and a dozen of those behind somebody else's button is work nobody sees.
 */
export function PrintImage({
  url,
  name,
  alt = "",
  sizes = CARD_GRID_SIZES,
  className,
}: {
  url: ImageUrlSet | string | null;
  name: string;
  /** Empty where the control around it already says the name. */
  alt?: string;
  sizes?: string;
  className?: string;
}) {
  const image = useSteppedImage(url, false);
  if (!image.src) {
    return (
      <span
        role={alt ? "img" : undefined}
        aria-label={alt || undefined}
        aria-hidden={alt ? undefined : true}
        className={cn(
          "grid h-full w-full place-items-center bg-raised font-display text-3xl font-black italic text-paper/70",
          className,
        )}
      >
        {initialsOf(name)}
      </span>
    );
  }
  return (
    <img
      src={image.src}
      srcSet={image.srcSet}
      sizes={sizes}
      onError={image.onError}
      alt={alt}
      loading="lazy"
      decoding="async"
      draggable={false}
      className={cn("h-full w-full select-none object-cover", className)}
    />
  );
}
