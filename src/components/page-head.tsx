import type { MouseEvent, ReactNode } from "react";
import { Link, type LinkProps } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useActiveEvent } from "@/hooks/use-active-event";
import { eventTabs, navTabs } from "@/lib/nav";
import { useNavShape } from "@/lib/nav-shape";
import { cn } from "@/lib/utils";

type Back = {
  to: LinkProps["to"];
  label: string;
  replace?: boolean;
  onClick?: (e: MouseEvent) => void;
};

/** The arrow on its own, for a screen whose name is not at the top of it. */
export function BackArrow({ to, label, replace, onClick }: Back) {
  return (
    <Link to={to} replace={replace} onClick={onClick} aria-label={label} className="nf-round">
      <ArrowLeft aria-hidden className="h-5 w-5" />
    </Link>
  );
}

/** A screen's own name, the way back out of it, and at most one control beside it. */
export function PageHead({
  title,
  back,
  children,
  className,
}: {
  title: string;
  back?: Back;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("nf-page-head", className)}>
      <div className="flex min-w-0 items-center gap-3">
        {back && <BackArrow {...back} />}
        <h1 className="nf-title">{title}</h1>
      </div>
      {children}
    </header>
  );
}

/**
 * The two halves of game day. They are two addresses, so these are links and not tabs.
 *
 * Both or neither: a half the commissioner has hidden from the bar does not come back in by
 * this door, and one tab on its own is not a choice.
 */
export function CombineTabs() {
  const rows = eventTabs(navTabs(useNavShape(useActiveEvent().data)));
  if (rows.length < 2) return null;
  return (
    <nav aria-label="Draft Combine" className="nf-chips">
      {rows.map((row) => (
        <Link key={row.id} to={row.to} activeProps={{ "aria-current": "page" }}>
          {row.label}
        </Link>
      ))}
    </nav>
  );
}
