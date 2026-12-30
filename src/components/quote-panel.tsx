import type { ReactNode } from "react";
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
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Which page of it is showing, where the title is the same for more than one. */
  step?: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
      <DrawerContent className="max-h-[85dvh]">
        <SheetBody open={open}>
          <DrawerHeader>
            <DrawerTitle>{title}</DrawerTitle>
            <DrawerDescription>{description}</DrawerDescription>
          </DrawerHeader>
          {/* Each step starts at its top. A card picked from far down the list left its terms
              scrolled just as far, and at large text that hid which card they were for. */}
          <div key={step} className="overflow-y-auto overscroll-contain px-5 pb-6">
            {children}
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
  /** Copies in the vault now and afterwards; null while nobody can say. */
  held?: { now: number; after: number } | null;
  warning?: ReactNode;
  note?: ReactNode;
  /** The buttons. */
  children: ReactNode;
}) {
  return (
    <div>
      {card && (
        <div className="mb-2 flex items-center gap-4">
          <CardThumb url={card.url} name={card.name} className="w-16 rounded-[5px]" />
          <div className="min-w-0">
            <p className="text-lg font-bold leading-tight">{card.name}</p>
            {card.detail && (
              <div className="mt-1 text-meta text-muted-foreground">{card.detail}</div>
            )}
          </div>
        </div>
      )}
      <dl>
        {held && <QuoteLine label="Copies held">{`${held.now} → ${held.after}`}</QuoteLine>}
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
