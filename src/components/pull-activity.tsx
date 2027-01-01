import { useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  ChevronRight,
  Layers,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { type PullActivity, usePullHistory, useSeenPull } from "@/hooks/use-pull-activity";
import type { PullLayers } from "@/hooks/use-pull-layers";
import { editionLabel } from "@/lib/card-edition";
import type {
  PullCard,
  PullHistory,
  PullMoment,
  PullPreview,
  PullSummary,
} from "@/lib/pull-activity";
import { secretTierLabel } from "@/lib/secret-rarity";
import { MascotPose } from "./brand/brand-art";
import { LineButton, LineFact } from "./line-row";
import { PullCardViewer } from "./pull-card-viewer";
import { PullPreferences } from "./pull-preferences";
import { ReadFailed } from "./read-failed";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "./ui/drawer";

const EMPTY = "Your first appearance will show up here.";
const SETTINGS = "Pull alerts & privacy";
const TITLE = "Who pulled you";
const date = (day: string, year = true) =>
  new Date(day).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: year ? "numeric" : undefined,
  });

function when(day: string, today: string) {
  if (day === today) return "Today";
  // These are league dates already. Comparing calendar midnights avoids either DST transition.
  if (Date.parse(today) - Date.parse(day) === 86_400_000) return "Yesterday";
  return date(day, day.slice(0, 4) !== today.slice(0, 4));
}
function headline({ name, count }: PullPreview) {
  return `${name || "Someone"} pulled you${count === 1 ? "" : count === 2 ? " twice" : ` ${count} times`}`;
}
function preview(summary: PullSummary, fresh: boolean) {
  const { latest, today, week } = summary;
  if (!latest) return EMPTY;
  if (!fresh)
    return week
      ? `${week} ${week === 1 ? "pull" : "pulls"} in the last 7 days`
      : `Last pull · ${date(latest.day)}`;
  const day = when(latest.day, today);
  if (latest.count > 1 && day === "Today") return headline(latest);
  const suffix = day === "Today" || day === "Yesterday" ? day.toLowerCase() : `on ${day}`;
  return `${headline(latest)} ${suffix}`;
}

export function PullEntry({ activity, open }: { activity: PullActivity; open: () => void }) {
  const { summary, pending, refreshing, failed, retry, newPull } = activity;
  if (failed)
    return (
      <div className="mt-4">
        <ReadFailed says="Couldn’t read pull activity." onRetry={retry} />
      </div>
    );
  if (pending) return <div aria-busy className="mt-4 min-h-[60px]" />;
  if (!summary?.eligible) return null;
  return (
    <LineButton
      icon={<Camera />}
      title={TITLE}
      className="mt-4 border-t border-line [overflow-wrap:anywhere]"
      detail={refreshing ? "—" : preview(summary, newPull)}
      onClick={open}
      end={
        newPull ? (
          <span className="flex shrink-0 items-center gap-3">
            <span className="nf-mark -rotate-6 rounded-sm border px-1 text-mint">New</span>
            <ChevronRight aria-hidden size={16} />
          </span>
        ) : undefined
      }
    />
  );
}
export function PullSettingsEntry({ open }: { open: () => void }) {
  return (
    <LineButton
      icon={<SlidersHorizontal />}
      title={SETTINGS}
      detail="Choose what you share and receive."
      onClick={open}
    />
  );
}

function Receipt({ page }: { page?: PullHistory }) {
  const n = page?.collectors;
  const by =
    n == null ? "Pulled by" : `${n} different ${n === 1 ? "collector" : "collectors"} pulled you.`;
  return (
    <>
      <dl className="nf-pass-strip nf-pull-receipt">
        <div>
          <dt>Times pulled</dt>
          <dd>{page?.total ?? "—"}</dd>
        </div>
        <div aria-label={by} role="group">
          <dt>Pulled by</dt>
          <dd>{n ?? "—"}</dd>
        </div>
        <div>
          <dt>Holders now</dt>
          <dd>{page?.holders ?? "—"}</dd>
        </div>
      </dl>
      {page && (
        <p className="mt-2 text-meta text-muted-foreground">
          Pulls and distinct collectors since {date(page.since)}. Holders are other members with a
          card of you today.
        </p>
      )}
    </>
  );
}

type See = PullLayers["see"];
function CopyLink({ card, open, action }: { card: PullCard; open: () => void; action: string }) {
  const label =
    card.kind === "roster"
      ? `Your roster card · ${editionLabel(card.edition) ?? "Standard"}`
      : card.name;
  return (
    <div>
      <p className="mt-1 text-meta text-muted-foreground">{label}</p>
      <button
        type="button"
        className="inline-flex min-h-[44px] items-center gap-2 text-label font-bold text-gold"
        onClick={open}
        data-pull-action={action}
      >
        See my card <ArrowRight aria-hidden size={16} />
      </button>
    </div>
  );
}

type MomentProps = {
  member: string;
  moment: PullMoment;
  today: string;
  see: See;
  enabled: boolean;
  expanded: boolean;
  toggle: () => void;
  first: boolean;
};
function Moment({ member, moment, today, see, enabled, expanded, toggle, first }: MomentProps) {
  const { row, failed, retry } = useSeenPull(member, moment.key, enabled && !moment.seen);
  const grouped = moment.count > 1;
  const detail = when(moment.day, today);
  // Repeated slots count separately, but link to the same owned print.
  const prints = new Map(moment.cards.map((card) => [`${card.kind}-${card.id}`, card]));
  const copies = Array.from(prints, ([print, card]) => (
    <CopyLink
      key={print}
      action={`${moment.key}:${print}`}
      card={card}
      open={() => see(moment.key, card)}
    />
  ));
  return (
    <article className={first ? "nf-pull-hero" : "nf-pull-prior"} ref={row}>
      <div className="min-w-0">
        {first ? (
          <>
            <p className="nf-mark text-mint">Latest pull / {detail}</p>
            <h3 className="nf-title mt-2">{headline(moment)}</h3>
          </>
        ) : (
          <LineFact
            icon={<Layers />}
            title={headline(moment)}
            detail={detail}
            className="border-0"
          />
        )}
        {copies.length > 0 && (!first || grouped) && (
          <button
            className="inline-flex min-h-[44px] items-center gap-1 text-label font-bold text-mint"
            type="button"
            aria-expanded={expanded}
            onClick={toggle}
          >
            {expanded ? "Hide" : "Show"} {copies.length === 1 ? "your card" : "your cards"}
          </button>
        )}
        {((first && !grouped) || expanded) && copies}
        {failed && <ReadFailed says="Couldn’t mark this pull as seen." onRetry={retry} />}
      </div>
      {first && <MascotPose pose="camera" className="w-full" />}
    </article>
  );
}

type Pages = ReturnType<typeof usePullHistory>;
type HistoryProps = {
  member: string;
  history: Pages;
  see: See;
  expanded: string | null;
  toggle: (key: string | null) => void;
};
function History({
  member,
  history: { query: history, restart },
  see,
  expanded,
  toggle,
}: HistoryProps) {
  const pages = history.data?.pages ?? [];
  const page = pages[0];
  if (history.isError && !history.isFetchNextPageError)
    return (
      <div className="nf-pull-pad">
        <ReadFailed says="Couldn’t read your pull history." onRetry={restart} />
      </div>
    );
  if (!page)
    return (
      <div className="nf-pull-pad" aria-busy>
        <p role="status">Reading your pulls…</p>
        <Receipt />
      </div>
    );
  const { today } = page;
  const [latest, ...earlier] = pages.flatMap((p) => p.moments);
  if (!latest)
    return (
      <div className="nf-pull-pad">
        <p className="text-lg font-bold">{EMPTY}</p>
        {page.holders > 0 && (
          <p className="mt-2">
            {page.holders} {page.holders === 1 ? "other member has" : "other members have"} a card
            of you.
          </p>
        )}
        <p className="mt-2 text-meta text-muted-foreground">Tracking since {date(page.since)}.</p>
      </div>
    );
  function render(moment: PullMoment) {
    return (
      <Moment
        key={moment.key}
        member={member}
        moment={moment}
        today={today}
        see={see}
        first={moment === latest}
        enabled={!history.isRefetching}
        expanded={expanded === moment.key}
        toggle={() => toggle(expanded === moment.key ? null : moment.key)}
      />
    );
  }
  return (
    <div
      aria-busy={history.isRefetching}
      className={history.isRefetching ? "invisible" : undefined}
    >
      {render(latest)}
      <section className="nf-pull-pad" aria-label="Pull totals">
        <Receipt page={page} />
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          {earlier.length > 0 && <h3 className="nf-heading">Earlier</h3>}
          <span className="nf-mark text-mint">
            {page.week} {page.week === 1 ? "pull" : "pulls"} in 7 days
          </span>
        </div>
        {earlier.map(render)}
        {history.isFetchNextPageError ? (
          <ReadFailed says="Couldn’t load more pulls." onRetry={() => history.fetchNextPage()} />
        ) : history.hasNextPage ? (
          <button
            className="nf-btn nf-btn-alt mt-3 w-full"
            type="button"
            disabled={history.isFetching}
            onClick={() => history.fetchNextPage()}
          >
            {history.isFetchingNextPage ? "Loading…" : "Show more"}
          </button>
        ) : (
          <p className="mt-3 text-meta text-muted-foreground">That’s all your pulls.</p>
        )}
        {page.highest && (
          <p className="mt-3 text-meta">
            Highest secret tier pulled · {secretTierLabel(page.highest)}
          </p>
        )}
      </section>
    </div>
  );
}

export function PullSheet({
  member,
  summary,
  layers,
}: {
  member: string;
  summary: PullSummary;
  layers: PullLayers;
}) {
  const { settings, sheet, selected, close, settingsFromHere } = layers;
  const history = usePullHistory(member, sheet && summary.eligible);
  const [expanded, toggle] = useState<string | null>(null);
  const scroll = useRef(0);
  const focus = useRef<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    // Privacy replaces the body inside one drawer. There is no second focus scope to do this.
    if (settings && sheet) title.current?.focus({ preventScroll: true });
    else if (!settings) priorAction()?.focus({ preventScroll: true });
  }, [settings, sheet, selected]);
  function priorAction() {
    const el = body.current;
    if (!el || !focus.current) return undefined;
    if (focus.current === "settings")
      return el.querySelector<HTMLButtonElement>("[data-pull-settings] button");
    return Array.from(el.querySelectorAll<HTMLButtonElement>("[data-pull-action]")).find(
      (button) => button.dataset.pullAction === focus.current,
    );
  }
  function remember(action: string) {
    scroll.current = body.current?.scrollTop ?? 0;
    focus.current = action;
  }
  if (selected && summary.eligible)
    return <PullCardViewer member={member} selected={selected} close={close} />;
  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DrawerContent
        className="nf-pull-sheet max-h-[85dvh]"
        onOpenAutoFocus={(event) => {
          if (!settings) {
            const opener = priorAction();
            if (opener) {
              event.preventDefault();
              opener.focus({ preventScroll: true });
            }
          }
        }}
      >
        <DrawerHeader className="flex min-h-0 shrink-0 items-center gap-2 border-b border-line px-4 py-2">
          {settings && sheet && (
            <button
              type="button"
              aria-label="Back to pulls"
              className="grid size-[44px] shrink-0 place-items-center"
              onClick={close}
            >
              <ArrowLeft aria-hidden />
            </button>
          )}
          <DrawerTitle ref={title} tabIndex={-1} className="min-w-0 flex-1 text-[1.5rem]">
            {settings ? SETTINGS : TITLE}
          </DrawerTitle>
          <DrawerDescription className="sr-only">
            {settings
              ? "Choose how your name and alerts work."
              : "Your private pull history and current holders."}
          </DrawerDescription>
          <button
            type="button"
            aria-label="Close"
            className="grid size-[44px] shrink-0 place-items-center"
            onClick={close}
          >
            <X aria-hidden size={20} />
          </button>
        </DrawerHeader>
        {settings ? (
          <div key="settings" className="overflow-y-auto overscroll-contain">
            <PullPreferences member={member} summary={summary} close={close} />
          </div>
        ) : (
          <div
            key="history"
            className="overflow-y-auto overscroll-contain"
            ref={(el) => {
              body.current = el;
              if (el && scroll.current > 0) el.scrollTop = scroll.current;
            }}
            onScroll={(event) => {
              scroll.current = event.currentTarget.scrollTop;
            }}
          >
            {summary.eligible ? (
              <History
                member={member}
                expanded={expanded}
                toggle={toggle}
                history={history}
                see={(key, card) => {
                  remember(`${key}:${card.kind}-${card.id}`);
                  layers.see(key, card);
                }}
              />
            ) : (
              <p className="nf-pull-pad">Pull history isn’t available for this profile.</p>
            )}
            <div className="nf-pull-pad pt-0" data-pull-settings>
              <PullSettingsEntry
                open={() => {
                  remember("settings");
                  settingsFromHere();
                }}
              />
            </div>
          </div>
        )}
      </DrawerContent>
    </Drawer>
  );
}
