import { LivePose } from "@/components/brand/live-mascot";

/**
 * Who you are here, as the card that gets you in.
 *
 * Paper with ink on it, the one light surface on a dark screen, so your own name is the
 * first thing the page says. It carries three numbers and no more, and a number nobody can
 * vouch for yet is a dash rather than a zero.
 */
export function CollectorPass({
  name,
  kind,
  facts,
}: {
  /** Null while it is still being read whose it is. */
  name: string | null;
  kind: string;
  facts: { label: string; value: string }[];
}) {
  return (
    <section aria-label="Collector pass" className="nf-pass">
      <div className="nf-pass-stub">
        <span>Nobody Famous</span>
        {/* The brand's own number, printed on every pass. */}
        <span aria-hidden>Nº 0717</span>
      </div>
      <div className="nf-pass-id">
        <div className="min-w-0">
          <p className="nf-mark">{kind}</p>
          <h1>
            {name ?? (
              <>
                <span className="sr-only">You</span>
                {/* The line a name takes up, so nothing under it moves when it is there. */}
                <span aria-hidden>&nbsp;</span>
              </>
            )}
          </h1>
          <span aria-hidden className="nf-pass-code" />
        </div>
        <LivePose pose="cards" className="w-[clamp(92px,27vw,128px)]" />
      </div>
      <dl className="nf-pass-strip">
        {facts.map((fact) => (
          <div key={fact.label}>
            <dt>{fact.label}</dt>
            <dd>{fact.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
