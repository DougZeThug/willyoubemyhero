import type { ReactNode } from "react";
import { Link, type LinkProps } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";

/** A screen's own name, the way back out of it, and at most one control beside it. */
export function PageHead({
  title,
  back,
  children,
  className,
}: {
  title: string;
  back?: { to: LinkProps["to"]; label: string };
  children?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("nf-page-head", className)}>
      <div className="flex min-w-0 items-center gap-3">
        {back && (
          <Link to={back.to} aria-label={back.label} className="nf-round">
            <ArrowLeft aria-hidden className="h-5 w-5" />
          </Link>
        )}
        <h1 className="nf-title">{title}</h1>
      </div>
      {children}
    </header>
  );
}

/** The two halves of game day. They are two addresses, so these are links and not tabs. */
export function CombineTabs() {
  return (
    <nav aria-label="Draft Combine" className="nf-chips">
      <Link to="/leaderboard" activeProps={{ "aria-current": "page" }}>
        Board
      </Link>
      <Link to="/league" activeProps={{ "aria-current": "page" }}>
        League
      </Link>
    </nav>
  );
}
