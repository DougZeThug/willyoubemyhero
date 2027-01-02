import { useState, useEffect, useRef, type ComponentProps } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTradeSpares } from "@/hooks/use-trades";
import { useFreshThrough, type Wishes } from "@/hooks/use-wishlist";
import { matchedSide, type MatchSeed } from "@/lib/match-draft";
import type { Lead, WishOutput } from "@/lib/wishlist";
import { TradeTable } from "./trade-table";

export type MatchProps = Pick<ComponentProps<typeof TradeTable>, "lookup" | "backUrl"> & {
  build: (seed: MatchSeed) => void;
};
type Props = MatchProps & { w: Wishes; scope: string; focus?: string; wish?: string };
const changed = "This trade changed. Check matches again.";
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export function Matches(props: Props & { select: (key: string) => void }) {
  const { w, scope, focus, wish } = props;
  const [cursor, setCursor] = useState<string>();
  const [hidden, hide] = useState<string>();
  const { select } = props;
  const [message, say] = useState("");
  const query = useQuery({
    queryKey: ["wishlist", w.id, scope, "matches", focus, wish, cursor],
    retry: false,
    gcTime: 0,
    refetchInterval: 40000,
    queryFn: async ({ signal }) => ({
      at: Date.now(),
      page: await w.request({ action: "matches", scope, cursor, focus, wish }, signal),
    }),
  });
  const fresh = useFreshThrough(query.data?.at ?? 0);
  const page = fresh && !query.isError ? query.data?.page : null;
  async function dismiss(key: string, undo = false) {
    try {
      const result = await w.request({ action: undo ? "undo" : "hide", scope, key });
      if (!result) throw new Error();
      hide("key" in result ? result.key : undefined);
      say(undo ? "Suggestion restored." : "Hidden for seven days.");
    } catch {
      say(changed);
    }
  }
  if (query.isPending) return <p role="status">Checking for trades…</p>;
  if (!page)
    return (
      <p>
        Couldn’t check for trades <button onClick={() => query.refetch()}>Try again</button>
        {cursor && <button onClick={() => setCursor(() => undefined)}>First page</button>}
      </p>
    );

  return (
    <section className="mb-5">
      <p role="status">
        {message} {hidden && <button onClick={() => dismiss(hidden, true)}>Undo</button>}
      </p>
      {!page.leads.length && (
        <p>
          {focus
            ? "That spare is no longer available."
            : "We’ll check for spares when you visit Trade."}
        </p>
      )}
      {[true, false].map((mutual) => {
        const list = page.leads.filter((l) => Boolean(l.give && l.get) === mutual);
        return list.length ? (
          <div key={String(mutual)}>
            <h3>{mutual ? "You can trade" : "One-way leads"}</h3>
            <ul>
              {list.map((lead) => (
                <MatchRow key={lead.key} {...{ lead, w, scope, select, dismiss }} />
              ))}
            </ul>
          </div>
        ) : null;
      })}
      {page.cursor && (
        <button onClick={() => setCursor(page.cursor ?? undefined)}>Show more</button>
      )}
      {cursor && <button onClick={() => setCursor(() => undefined)}>First page</button>}
    </section>
  );
}
function MatchRow({
  lead,
  w,
  scope,
  select,
  dismiss,
}: {
  lead: Lead;
  w: Wishes;
  scope: string;
  select: (key: string) => void;
  dismiss: (key: string) => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const { name, give, get, key, notice } = lead;
  const request = w.request;
  useEffect(() => {
    if (!notice || !ref.current || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (
          entries.some((e) => e.isIntersecting && e.intersectionRatio >= 0.5) &&
          !document.hidden
        ) {
          observer.disconnect();
          request({ action: "seen", scope, key: notice }).catch(() => undefined);
        }
      },
      { threshold: 0.5 },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [notice, request, scope]);
  return (
    <li ref={ref} className="my-3 rounded-xl border border-line p-3">
      <strong>
        {give && get ? "Trade with " : ""}
        {name}
      </strong>
      <p>
        {give && get
          ? "You each have a spare the other wants."
          : get
            ? `Has a spare · ${get}`
            : lead.exact
              ? `Wants this print · ${give}`
              : `${give} fits their wishlist.`}
      </p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <button
          className="nf-btn nf-btn-outline"
          aria-label={`See match with ${name}`}
          onClick={() => select(key)}
        >
          See match
        </button>
        <button
          className="text-meta"
          aria-label={`Hide suggestion with ${name}`}
          onClick={() => dismiss(key)}
        >
          Hide this suggestion
        </button>
      </div>
    </li>
  );
}
type OpportunityProps = Props & { token: string; back: () => void };
export function Opportunity(props: OpportunityProps) {
  const { token: key, w, scope, back } = props;
  const query = useQuery({
    queryKey: ["wishlist", w.id, scope, "prepare", key],
    queryFn: async ({ signal }) => ({
      at: Date.now(),
      deal: await w.request({ action: "prepare", scope, key }, signal),
    }),
    retry: false,
    refetchInterval: 40000,
    gcTime: 0,
  });
  const fresh = useFreshThrough(query.data?.at ?? 0);
  const deal = fresh && !query.isError ? query.data?.deal : null;
  return (
    <>
      <button onClick={back}>Back to matches</button>
      {query.isPending ? (
        <p role="status">Checking the cards…</p>
      ) : deal ? (
        <Deal {...props} deal={deal} />
      ) : (
        <p role="alert">{changed}</p>
      )}
    </>
  );
}
function hasFree(tray: NonNullable<ReturnType<typeof useTradeSpares>["data"]>) {
  return tray.secrets.some((s) => !s.committed) || tray.roster.some((s) => !s.committed);
}
function Deal({
  deal,
  token: key,
  w,
  scope,
  lookup,
  backUrl,
  build,
}: OpportunityProps & { deal: WishOutput["prepare"] }) {
  const { recipientId, give, want } = deal;
  const me = w.session?.participantId;
  const mine = useTradeSpares(me, me, 0);
  const theirs = useTradeSpares(recipientId, me, 0);
  const [busy, set] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [error, say] = useState("");
  if (mine.isError || theirs.isError)
    return (
      <button
        onClick={() => {
          mine.refetch();
          theirs.refetch();
        }}
      >
        Couldn’t check for trades · Try again
      </button>
    );
  if (!mine.data || !theirs.data || mine.isFetching || theirs.isFetching)
    return <p role="status">Checking both trays…</p>;
  const empty = !give && !hasFree(mine.data);
  const nothing = !want && !hasFree(theirs.data);
  let seed: MatchSeed;
  try {
    seed = {
      key,
      scope,
      recipientId,
      give: matchedSide(mine.data, give),
      want: matchedSide(theirs.data, want, true),
    };
  } catch {
    return <p role="alert">{changed}</p>;
  }
  async function start() {
    set(true);
    try {
      const [a, b] = await Promise.all([
        mine.refetch({ throwOnError: true }),
        theirs.refetch({ throwOnError: true }),
      ]);
      const now = await w.request({ action: "prepare", scope, key });
      if (!now || !a.data || !b.data) throw new Error();
      if (!mounted.current) return;
      build({
        key,
        scope,
        recipientId,
        give: matchedSide(a.data, now.give),
        want: matchedSide(b.data, now.want, true),
      });
    } catch {
      say(changed);
      set(false);
    }
  }
  return (
    <section className="space-y-3">
      <DealSummary {...deal} />
      <TradeTable
        compact
        give={seed.give.map((s) => s.item)}
        get={seed.want.map((s) => s.item)}
        lookup={lookup}
        backUrl={backUrl}
        heldOf={(item) =>
          (item.kind === "roster" ? item.copyId : item.pullId) === give?.copy
            ? (give.held ?? null)
            : 0
        }
        keepsOf={() => (give?.keep ? title(give.keep) : null)}
      />
      {error ? (
        <p role="alert">{error}</p>
      ) : empty || nothing ? (
        <>
          <p>{empty ? "You’ll need a card to offer." : "There’s no card to ask for right now."}</p>
          <Link className="nf-btn" to="/players">
            Back to my Vault
          </Link>
        </>
      ) : (
        <>
          <button className="nf-btn w-full" disabled={busy} onClick={() => start()}>
            {give && want ? "Build offer" : give ? "Offer this card" : "Start an offer"}
          </button>
          <p>You’ll review it before sending.</p>
        </>
      )}
    </section>
  );
}

function DealSummary({ name, give, want }: WishOutput["prepare"]) {
  return (
    <>
      {" "}
      <h3>Trade with {name}</h3>
      <p>
        {give && want
          ? "You each have a spare the other wants."
          : give
            ? "Choose what you’d like in return."
            : `Choose what to offer ${name}.`}
      </p>
      {give && (
        <p>
          You give {give.label} · {title(give.grade)}
        </p>
      )}
      {want && (
        <p>
          You get {want.label} · {title(want.grade)} · Not yours yet
        </p>
      )}
    </>
  );
}
