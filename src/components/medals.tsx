import type { ReactNode } from "react";

export type Medal = {
  key: string;
  icon: ReactNode;
  title: string;
  /** What it was for, or what it still takes. Says "earned" in words, not in gold alone. */
  note: string;
  won: boolean;
};

/** Things that have really been done, hung in a row, with the next ones still in grey. */
export function Medals({ medals }: { medals: readonly Medal[] }) {
  return (
    <ul className="nf-medals">
      {medals.map((medal) => (
        <li key={medal.key} data-won={medal.won ? "" : undefined}>
          <span aria-hidden className="nf-medal">
            {medal.icon}
          </span>
          <span className="block font-bold leading-tight">{medal.title}</span>
          <span className="nf-medal-note">{medal.note}</span>
        </li>
      ))}
    </ul>
  );
}
