import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import { needsRoom, room } from "@/lib/art-fit";

/** How much of the print the strip beside it is made of: its outermost few pixels, pulled wide. */
const PULLED = "25000%";
/** Soft, so that a scratch or a letter at the very edge does not run on beside it as a line. */
const SOFT = 5;
/** And past its own ends by twice that, where a blur fades. The card cuts off what is outside it. */
const SPILL = 2 * SOFT;

type Shape = { aspect: number; src: string };

/**
 * One face of a card, as a picture.
 *
 * Trimmed to the card everywhere but where it is `whole`. There a print of another shape shows
 * all of itself, and the card goes on beside it in the colours of its edge (art-fit.ts).
 */
export function CardPicture({
  whole = false,
  imgRef,
  className,
  style,
  ...img
}: Omit<ComponentProps<"img">, "ref"> & {
  whole?: boolean;
  imgRef?: RefObject<HTMLImageElement | null>;
}) {
  const own = useRef<HTMLImageElement>(null);
  const ref = imgRef ?? own;
  // What the browser has on the screen, so the old print keeps its shape until the next is there.
  const [shape, setShape] = useState<Shape | null>(null);
  const measure = () => {
    const el = ref.current;
    if (!whole || !el?.complete || !el.naturalWidth) return;
    const next = { aspect: el.naturalWidth / el.naturalHeight, src: el.currentSrc || el.src };
    setShape((was) => (was?.aspect === next.aspect && was.src === next.src ? was : next));
  };
  // One that was there before this was: no `load` is coming for it.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `measure` is made anew every render
  useLayoutEffect(measure, [whole, img.src]);

  const fitted = whole && shape !== null && needsRoom(shape.aspect);
  return (
    <>
      {fitted && <Beside shape={shape} filter={style?.filter} />}
      <img
        {...img}
        ref={ref}
        onLoad={whole ? measure : undefined}
        className={cn(
          "relative h-full w-full",
          fitted ? "object-contain" : "object-cover",
          className,
        )}
        // Fitted only once it is there, and what stood in for it until then is trimmed to the
        // card: left behind it, that would show in the room beside it.
        style={fitted ? { ...style, background: undefined } : style}
      />
    </>
  );
}

function Beside({ shape, filter }: { shape: Shape; filter: CSSProperties["filter"] }) {
  const { side, share } = room(shape.aspect);
  const deep = `calc(${(share * 100).toFixed(3)}% + ${2 * SPILL}px)`;
  const both =
    side === "x"
      ? ([
          ["left", { left: -SPILL, insetBlock: -SPILL, width: deep }],
          ["right", { right: -SPILL, insetBlock: -SPILL, width: deep }],
        ] as const)
      : ([
          ["top", { top: -SPILL, insetInline: -SPILL, height: deep }],
          ["bottom", { bottom: -SPILL, insetInline: -SPILL, height: deep }],
        ] as const);
  return both.map(([edge, box]) => (
    <span
      key={edge}
      aria-hidden
      data-testid="card-surround"
      className="absolute"
      style={{
        ...box,
        filter: `${filter ?? ""} blur(${SOFT}px)`.trim(),
        background: `url(${JSON.stringify(shape.src)}) ${edge} / ${side === "x" ? `${PULLED} 100%` : `100% ${PULLED}`} no-repeat`,
      }}
    />
  ));
}
