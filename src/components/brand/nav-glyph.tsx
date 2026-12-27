import { cn } from "@/lib/utils";

/**
 * The shop's own signs: a card in its sleeve, a swap, an awning, a crowned head.
 * Drawn for this bar rather than taken from the icon set, and all on one 32-unit grid
 * with one stroke, because five borrowed glyphs in a row never quite weigh the same.
 */
const PATHS = {
  vault: (
    <>
      <path d="M5 6 18 2l2 4M2 10l22-5 2 5M4 10h24v18H4z" />
      <path d="M10 11v16M3 15h4m-4 7h4" />
      <path fill="currentColor" d="m19 14 1.3 3.8L24 19l-3.7 1.3L19 24l-1.4-3.7L14 19l3.6-1.2z" />
    </>
  ),
  trade: (
    <>
      <path d="M3 10h22l-5-5m5 5-5 5M29 22H7l5 5m-5-5 5-5" />
      <path d="M4 20v-3m24-5v3" />
    </>
  ),
  shop: (
    <path d="M3 12 6 4h20l3 8c0 5-6 5-6.5 0 0 5-6.5 5-6.5 0 0 5-6.5 5-6.5 0C9 17 3 17 3 12ZM6 17v10h20V17m-12 10v-7h5v7M11 4l-1.5 8M21 4l1.5 8M16 4v8" />
  ),
  you: (
    <>
      <path d="M6 28c0-9 20-9 20 0ZM10 10 8 4l5 3 3-5 3 5 5-3-2 6Z" />
      <path d="M10 13a6 6 0 0 0 12 0" />
    </>
  ),
};

export type NavGlyphName = keyof typeof PATHS;

export function NavGlyph({ name, className }: { name: NavGlyphName; className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={cn("h-[26px] w-[26px] shrink-0", className)}
    >
      {PATHS[name]}
    </svg>
  );
}
