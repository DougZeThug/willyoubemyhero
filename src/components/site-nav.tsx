import { Fragment, useEffect, useRef, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { motion } from "motion/react";
import { Menu } from "lucide-react";
import { Mascot, Wordmark } from "@/components/brand/brand-art";
import { LiveMascot, useLively } from "@/components/brand/live-mascot";
import { NavGlyph, type NavGlyphName } from "@/components/brand/nav-glyph";
import { DustChip } from "@/components/dust-chip";
import { SiteMenu } from "@/components/site-menu";
import { useDustBalance } from "@/hooks/use-dust";
import { useIsPresenting } from "@/hooks/use-presentation";
import { usePullBadge } from "@/hooks/use-pull-activity";
import { useTradeBadge } from "@/hooks/use-trade-badge";
import { useSecretActor } from "@/hooks/use-daily-secret";
import { usePackProgress } from "@/hooks/use-pack-progress";
import { usePackStatus } from "@/hooks/use-pack-status";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { backToBinder } from "@/lib/binder-place";
import { PACK_FOIL_MINI } from "@/lib/brand";
import { dustHolder } from "@/lib/collection-view";
import { dustLive } from "@/lib/dust";
import { takeEarlyTap } from "@/lib/early-tap";
import { useMemberSession } from "@/lib/member-token";
import { packWaiting as packStillSealed } from "@/lib/pack";
import { activeTab, dockTabs, eventTabs, isChromeless, navTabs, type DockTab } from "@/lib/nav";
import { EASE_OUT } from "@/lib/motion";
import { useActiveEvent } from "@/hooks/use-active-event";
import { useNavShape } from "@/lib/nav-shape";
import { cn } from "@/lib/utils";

/** Which sign each tab wears. The pack wears its own foil instead. */
const GLYPH: Partial<Record<DockTab["id"], NavGlyphName>> = {
  vault: "vault",
  trade: "trade",
  shop: "shop",
  you: "you",
};

export function SiteNav() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  // Rendered by __root.tsx on every screen, so this is also where the app joins
  // its own nudge topic — useTradeBadge carries the subscription.
  const tradeUnread = useTradeBadge();
  const newPull = usePullBadge();
  // The other thing that arrives while you are looking at something else. Cheap
  // to ask from up here: the query is disabled until a token resolves, it opens
  // no realtime channel, and /players holds the same key — so the vault and the
  // nav share one round trip rather than making two.
  const packStatus = usePackStatus(useSecretActor());
  const packWaiting = packStillSealed(packStatus.data);
  // A pack left half open. The dot is the same dot, and the words beside it are not. The
  // stored pack row is the same one the vault reads for "Finish your pack", so
  // the bar and the Today card can never disagree about which it is.
  //
  // It reads IndexedDB rather than the network, but it does reach usePackIdentity,
  // which mints a device id if there is not one — so the shell now mints on every
  // screen rather than only on the vault. Cheap in practice: `/` redirects to
  // /players, which has always minted one, and the only person newly affected is
  // somebody who lands straight on /tv or /leaderboard and never opens the cards.
  const packTorn = usePackProgress().state === "torn";
  // Which rows the bar holds: the shop answers to the dust switch, the rest to
  // the commissioner's hidden set. Both ride the same event, so this is one read
  // and not two. useActiveEvent rather than useEventBundle on purpose — see the
  // note on that hook: the bundle one opens a realtime channel, and this
  // component renders on every screen. It shares the bundle's query key, so on
  // any page that already has the event this is a cache read rather than a
  // request.
  const event = useActiveEvent().data;
  // Through the device store rather than straight off the event: until the query
  // answers, the bar draws the shape this device last saw instead of the
  // five-row default, so a league with dust on stops gaining a sixth tab — and
  // narrowing every other one — a beat after the page arrives.
  const rows = navTabs(useNavShape(event));
  const links = dockTabs(rows);
  // A screen playing something cinematic gets the whole device. Faded and inert
  // rather than unmounted: unmounting the header reflows every page under it, and
  // the flag flips mid-ceremony. `inert` is the load-bearing half — chrome dimmed
  // to nothing is still chrome a thumb or a tab key can reach.
  const presenting = useIsPresenting();
  const reduced = usePrefersReducedMotion();
  const lively = useLively();
  const greeted = useRef(-Infinity);
  // Fading *out* is part of the ceremony taking the screen. Coming back is not:
  // `inert` lifts the moment the flag clears, so a 300ms fade-in would leave the
  // nav tappable and focusable while it was still invisible.
  const step = { duration: reduced || !presenting ? 0 : 0.3, ease: EASE_OUT } as const;
  const active = activeTab(
    path,
    links.map((l) => l.to),
  );
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (takeEarlyTap("menu")) setMenuOpen(true);
  }, []);
  // The dust total stands once, in the header, so no screen has to carry its own. Gated
  // the way the vault always gated it: no switch or no player, no question asked.
  const holder = dustHolder(dustLive(event), useMemberSession());
  const dust = useDustBalance(holder).data?.balance;

  /**
   * What, if anything, is waiting behind a tab.
   *
   * Two independent cues on two different tabs, which is why this is a lookup
   * rather than the old single `TRADE_PARENT` test. The wording is the whole
   * badge as far as a screen reader is concerned — the dot is aria-hidden — so
   * each one has to name its own thing rather than share a generic "something
   * is waiting".
   */
  const badge = (id: DockTab["id"]): string | null => {
    if (id === "you" && newPull) return "new activity in Who pulled you";
    if (id === "trade" && tradeUnread > 0) return "a trade offer is waiting";
    // "Unopened", not "a secret is waiting": whether a secret is in the pack is the
    // pack's news to break.
    if (id === "pack" && packTorn) return "today's pack is half open";
    if (id === "pack" && packWaiting) return "today's pack is unopened";
    return null;
  };

  // After every hook: the pack's own route draws no shell at all.
  if (isChromeless(path)) return null;

  const tab = (l: DockTab, bar: "dock" | "header") => {
    const waiting = badge(l.id);
    const here = active === l.to;
    const glyph = GLYPH[l.id];
    return (
      <Link
        to={l.to}
        onClick={l.id === "vault" ? backToBinder : undefined}
        // Exact, because the router marks a link current on a prefix match and every
        // card screen starts with the vault's own path: two tabs lit on the Market.
        activeOptions={{ exact: true }}
        // The active tab was conveyed by colour alone, so a screen reader had no
        // way to know which page it was on.
        aria-current={here ? "page" : undefined}
        aria-label={waiting ? `${l.label} — ${waiting}` : undefined}
        className={cn("nf-tab", bar === "dock" ? "nf-tab-dock" : "nf-tab-wide")}
      >
        {l.id === "pack" ? (
          // The one tab that is a picture: it is the day's pack, lying in the bar.
          <span className="nf-tab-pack" aria-hidden>
            <img src={PACK_FOIL_MINI} width={180} height={270} alt="" draggable={false} />
          </span>
        ) : (
          glyph && <NavGlyph name={glyph} />
        )}
        <span>{l.label}</span>
        {waiting && <span aria-hidden className="nf-tab-dot" />}
      </Link>
    );
  };

  return (
    <>
      <motion.header
        inert={presenting}
        animate={{ opacity: presenting ? 0 : 1 }}
        transition={step}
        // pt-safe: the notch sits over a sticky header, so the bar owes it the
        // same room the bottom nav already gives the home indicator. px-safe is
        // for landscape, where the notch is beside the content rather than above
        // it — zero in portrait, so it costs nothing on the common case.
        className="sticky top-0 z-30 border-b border-white/10 bg-ink/95 pt-safe px-safe"
      >
        <div className="mx-auto flex max-w-[1270px] items-center justify-between gap-2 px-page-x py-2.5 wide:h-[77px] wide:py-0">
          {/* Pictures, so they keep their size when the type grows. The width is for the balance
              then, and the lettering gives way to it instead of standing under it. */}
          <div className="flex min-w-0 items-center gap-1">
            {/* A thumb's worth of button round the same head in the same place, so the lettering
                doesn't move when he wakes up. */}
            {lively && (
              <LiveMascot
                offstage={presenting}
                greetedRef={greeted}
                className="-mx-1 h-[44px] w-[44px] shrink-0 px-1 min-[361px]:-mx-px min-[361px]:px-px wide:mx-0 wide:h-12 wide:w-12 wide:px-0"
              />
            )}
            <Link
              to="/players"
              // The mark goes to the Vault, so only the Vault is the page it stands for. Left loose
              // it would also call itself the current page on every card, the pack and the market.
              activeOptions={{ exact: true }}
              aria-label="Nobody Famous, home"
              className="flex min-h-[44px] min-w-0 items-center gap-1 active:opacity-80"
            >
              {/* With nothing to say for himself, he is part of the mark. */}
              {!lively && <Mascot className="w-[36px] min-[361px]:w-[42px] wide:w-12" />}
              {/* The air in the picture is over the row's own, so it adds nothing to the header. */}
              <Wordmark className="-my-[6px] min-w-0 object-contain wide:my-0 wide:w-[174px]" />
            </Link>
          </div>
          <nav
            aria-label="Sections"
            className="hidden h-full flex-1 justify-center gap-2 wide:flex"
          >
            {links.map((l) => (
              <Fragment key={l.to}>{tab(l, "header")}</Fragment>
            ))}
          </nav>
          <div className="flex shrink-0 items-center gap-1 wide:gap-3">
            <DustChip balance={dust} to="/players/shop" />
            <button
              type="button"
              aria-label="Menu"
              data-early-tap="menu"
              aria-haspopup="dialog"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(true)}
              className="-mr-2.5 grid h-[44px] w-[44px] cursor-pointer place-items-center rounded-full hover:text-primary"
            >
              <Menu className="h-[24px] w-[24px]" strokeWidth={2.2} />
            </button>
          </div>
        </div>
      </motion.header>

      <motion.nav
        inert={presenting}
        animate={{ opacity: presenting ? 0 : 1 }}
        transition={step}
        aria-label="Primary"
        className="nf-dock pb-safe px-safe wide:hidden"
      >
        {/* flex rather than grid: the row count is whatever the commissioner has
            left switched on, and Tailwind scans source for literals — a computed
            `grid-cols-${n}` emits no rule at all, and a lookup map would need a
            new entry every time the bar grows. Equal `flex-1` cells give the same
            layout the grid did at every count. */}
        <ul className="mx-auto flex max-w-lg">
          {links.map((l) => (
            <li key={l.to} className="min-w-0 flex-1">
              {tab(l, "dock")}
            </li>
          ))}
        </ul>
      </motion.nav>

      <SiteMenu open={menuOpen} onOpenChange={setMenuOpen} events={eventTabs(rows)} />
    </>
  );
}
