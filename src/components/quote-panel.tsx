import type { ReactNode, RefObject } from "react";
import { PrintImage } from "@/components/print-image";
import { SheetBody } from "@/components/sheet-body";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import type { ImageUrlSet } from "@/lib/media";
import { cn } from "@/lib/utils";

/** A card's front at the size of a list row. */
export function CardThumb({
  url,
  name,
  className,
}: {
  url: ImageUrlSet | string | null;
  name: string;
  className?: string;
}) {
  return (
    <span
      className={cn("block aspect-[5/7] w-11 shrink-0 overflow-hidden rounded-[4px]", className)}
    >
      <PrintImage url={url} name={name} sizes="64px" className="text-base" />
    </span>
  );
}

/** A sheet over the Market: a list to choose from, or the terms of one deal. */
export function MarketSheet({
  open,
  onClose,
  title,
  step = title,
  description,
  returnTo,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Which page of it is showing, where the title is the same for more than one. */
  step?: string;
  description: ReactNode;
  /**
   * Who has the focus once it is closed, where that may not be the button that was pressed: it
   * can have left the page with the opening. A drawer finds its opener again by itself.
   */
  returnTo?: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}) {
  return (
    <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
      <DrawerContent
        className="max-h-[85dvh]"
        onCloseAutoFocus={(event) => {
          const to = returnTo?.current;
          if (!to || to.disabled) return;
          event.preventDefault();
          // Scrolled to if need be: it may not be where the page was left.
          to.focus();
        }}
      >
        <SheetBody open={open}>
          {/* Each step starts at its top. A card picked from far down the list left its terms
              scrolled just as far, and at large text that hid which card they were for.
              The title goes along: at twice the text size it is half of a small phone, and
              standing still it left the button under it a strip too low to be read in. */}
          <div key={step} className="min-h-0 overflow-y-auto overscroll-contain pb-6">
            <DrawerHeader>
              <DrawerTitle>{title}</DrawerTitle>
              <DrawerDescription>{description}</DrawerDescription>
            </DrawerHeader>
            <div className="px-5">{children}</div>
          </div>
        </SheetBody>
      </DrawerContent>
    </Drawer>
  );
}

/** One term of a deal: what it is on the left, the number on the right. */
export function QuoteLine({
  label,
  id,
  children,
}: {
  label: string;
  /** For a button that is described by this term. */
  id?: string;
  children: ReactNode;
}) {
  return (
    <div id={id} className="nf-quote-line">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/**
 * The terms of one deal, before it is done.
 *
 * Buying, burning, selling and re-rolling cannot be taken back, so every one of them is
 * read here first: the card, how many of it will be left, what it costs and what is left
 * in the purse. One shape for all four, so the number that matters is always in the
 * same place.
 */
export function QuotePanel({
  card,
  balance,
  change,
  held,
  warning,
  note,
  children,
}: {
  card?: { name: string; url: ImageUrlSet | string | null; detail?: ReactNode };
  balance: number | undefined;
  /** Dust in (positive) or out (negative). */
  change: number;
  /**
   * Copies in the vault now and afterwards; null while nobody can say. `keeps` is which ones those
   * are, by finish and by what they are promised to, and `keepsId` is for a button described by it.
   */
  held?: { now: number; after: number; keeps?: string | null; keepsId?: string } | null;
  warning?: ReactNode;
  note?: ReactNode;
  /** The buttons. */
  children: ReactNode;
}) {
  return (
    <div>
      {card && (
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          <CardThumb url={card.url} name={card.name} className="w-16 rounded-[5px]" />
          {/* Under the picture once the type is so large that its words are wider than the room
              beside it. */}
          <div className="min-w-0 flex-[1_1_8rem] [overflow-wrap:anywhere]">
            <p className="text-lg font-bold leading-tight">{card.name}</p>
            {card.detail && (
              <div className="mt-1 text-meta text-muted-foreground">{card.detail}</div>
            )}
          </div>
        </div>
      )}
      <dl>
        {held && <QuoteLine label="Copies held">{`${held.now} → ${held.after}`}</QuoteLine>}
        {held?.keeps && (
          <QuoteLine id={held.keepsId} label="You keep">
            {held.keeps}
          </QuoteLine>
        )}
        <QuoteLine label={change < 0 ? "Price" : "You earn"}>
          {`${Math.abs(change).toLocaleString()} dust`}
        </QuoteLine>
        {balance != null && balance + change >= 0 && (
          <QuoteLine label="Dust balance">
            {`${balance.toLocaleString()} → ${(balance + change).toLocaleString()}`}
          </QuoteLine>
        )}
      </dl>
      {warning}
      {note && <p className="mt-3 text-meta text-muted-foreground">{note}</p>}
      <div className="mt-5 grid gap-2">{children}</div>
    </div>
  );
}
