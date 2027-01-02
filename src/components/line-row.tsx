import type { MouseEventHandler, ReactNode, Ref } from "react";
import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

type Content = {
  icon: ReactNode;
  title: ReactNode;
  /** The quieter second line. */
  detail?: ReactNode;
  /** In place of the chevron: a state, a count, a control's own mark. */
  end?: ReactNode;
  className?: string;
};

function Body({ icon, title, detail, end, goes }: Content & { goes: boolean }) {
  return (
    <>
      <span aria-hidden className="nf-line-icon">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold leading-tight">{title}</span>
        {detail && (
          <span className="mt-0.5 block text-meta leading-snug text-muted-foreground">
            {detail}
          </span>
        )}
      </span>
      {end ?? (goes && <ChevronRight aria-hidden className="h-4 w-4 text-muted-foreground" />)}
    </>
  );
}

/** One line of a list: what it is, a word about it, and where it goes. */
export function LineLink({
  className,
  ...content
}: Content &
  Pick<LinkProps, "to" | "search" | "state"> & { onClick?: MouseEventHandler<HTMLAnchorElement> }) {
  const { to, search, state, onClick, ...body } = content;
  return (
    <Link
      onClick={onClick}
      to={to}
      search={search}
      state={state}
      className={cn("nf-line", className)}
    >
      <Body {...body} goes />
    </Link>
  );
}

export function LineButton({
  className,
  onClick,
  pressed,
  disabled,
  ref,
  ...content
}: Content & {
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      disabled={disabled}
      className={cn("nf-line", className)}
    >
      <Body {...content} goes />
    </button>
  );
}

/** The same line where there is nothing to press: a fact, in the list with the rest. */
export function LineFact({ className, ...content }: Content) {
  return (
    <div className={cn("nf-line", className)}>
      <Body {...content} goes={false} />
    </div>
  );
}
