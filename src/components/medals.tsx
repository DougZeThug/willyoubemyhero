import type { ReactNode } from "react";

export type Medal = { key: string; icon: ReactNode; title: string; note: string };

/** Things that have really been done, hung in a row. */
export function Medals({ medals }: { medals: readonly Medal[] }) {
  return (
    <ul className="nf-medals">
      {medals.map((medal) => (
        <li key={medal.key}>
          <span aria-hidden className="nf-medal" data-won>
            {medal.icon}
          </span>
          <span className="block font-bold leading-tight">{medal.title}</span>{" "}
          <span className="nf-medal-note">{medal.note}</span>
        </li>
      ))}
    </ul>
  );
}
