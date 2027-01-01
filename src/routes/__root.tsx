import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
  // Router 1.170.38+ widened ErrorRouteComponent's props; `error` is now
  // `unknown` rather than `Error`, so the boundary must accept the type itself.
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode } from "react";
import { MotionConfig } from "motion/react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { AppToaster } from "@/components/app-toaster";
import { Paparazzi } from "@/components/brand/paparazzi";
import { SiteNav } from "@/components/site-nav";
import { PresentationProvider } from "@/components/presentation-mode";
import { OfflineBanner } from "@/components/offline-banner";
import { AccountBridge } from "@/components/account-bridge";
import { usePullDeviceCleanup } from "@/hooks/use-pull-device";
import { TrophyCeremonyHost } from "@/components/trophy-ceremony-host";
import { useIsPresenting } from "@/hooks/use-presentation";
import { useIsOnline } from "@/hooks/use-online";
import { hydrateCardSfxMuted, hydrateHapticsOff } from "@/lib/card-sfx";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { EARLY_TAP_SCRIPT } from "@/lib/early-tap";
import { followMotionPref, hydrateMotionOff } from "@/lib/motion-pref";
import { isChromeless } from "@/lib/nav";
import { dropAskOffPath } from "@/lib/trade-ask";
import { cn } from "@/lib/utils";
import { MascotPose } from "@/components/brand/brand-art";

function NotFoundComponent() {
  return (
    <div className="card-bg flex min-h-dvh items-center justify-center px-page-x">
      <div className="w-full max-w-md text-center">
        <MascotPose pose="shrug" className="mx-auto w-36" />
        <p className="nf-mark mt-3 text-muted-foreground">404</p>
        <h1 className="nf-title mt-1">Nobody here</h1>
        <p className="mt-3 text-muted-foreground">
          The page you&apos;re looking for doesn&apos;t exist or has been moved.
        </p>
        <Link to="/" className="nf-btn mt-6">
          Go home
        </Link>
      </div>
    </div>
  );
}

// The router hands this `unknown` now — it normalises thrown values that are
// not Error instances, so it no longer promises an Error. Both consumers below
// take `unknown`, so the value passes straight through unnormalised.
function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="card-bg flex min-h-dvh items-center justify-center px-page-x">
      <div className="surface-panel w-full max-w-md rounded-xl border p-6 text-center">
        <h1 className="nf-title text-[2rem]">This page didn&apos;t load</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="nf-btn nf-btn-sm"
          >
            Try again
          </button>
          {/* A raw anchor, not a Link: this is the way out of a router tree that
              has already thrown, and a client-side navigation would stay in it. */}
          <a href="/" className="nf-btn nf-btn-alt nf-btn-sm">
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      // Google Search Console ownership proof for https://willyoubemyhero.com/.
      { name: "google-site-verification", content: "70BVEIK7P4PKlQfaFfn4LYTsk1g-Q7f7p2lSmVkcXGo" },
      // viewport-fit=cover is what makes env(safe-area-inset-*) report anything
      // at all on iOS. Without it every inset is 0, and the header's top padding,
      // the tab bar's bottom spacer and --above-tab-bar are all writing zero into
      // a calc. The page now runs edge to edge and each bar pays for its own
      // bezel.
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      },
      { title: "Nobody Famous — The Vault" },
      {
        name: "description",
        content:
          "Open a daily pack of people you know. Collect friends, family and pets, then trade with your group.",
      },
      { name: "author", content: "Nobody Famous" },
      { name: "theme-color", content: "#0a0b1b" },
      { property: "og:title", content: "Nobody Famous — The Vault" },
      {
        property: "og:description",
        content:
          "Open a daily pack of people you know. Collect friends, family and pets, then trade with your group.",
      },
      { property: "og:type", content: "website" },
      // Absolute, because a group chat fetches this without ever knowing the page's
      // origin. The brand's own picture and nobody's card: a preview is public.
      { property: "og:image", content: "https://willyoubemyhero.com/brand/share.jpg" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: "Nobody Famous, a sealed pack on a violet stage" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon" },
      { rel: "apple-touch-icon", href: "/icons/apple-touch-icon.png" },
      // The two faces every first screen sets, fetched beside the stylesheet that names
      // them rather than after it. The other two arrive when something asks.
      ...["inter-latin-wght-normal", "barlow-condensed-latin-900-italic"].map((face) => ({
        rel: "preload",
        href: `/fonts/${face}.woff2`,
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous" as const,
      })),
      {
        rel: "manifest",
        href: "https://progressier.app/exUpvbkPunrEKfGQew3K/progressier.json",
      },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "WebSite",
              name: "Nobody Famous",
              url: "https://willyoubemyhero.com/",
            },
            {
              "@type": "Organization",
              name: "Nobody Famous",
              url: "https://willyoubemyhero.com/",
            },
          ],
        }),
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
        {/* Before the first button is drawn, and for the reason below not in the route's `scripts`. */}
        <script dangerouslySetInnerHTML={{ __html: EARLY_TAP_SCRIPT }} />
      </head>
      <body suppressHydrationWarning>
        {children}
        {/* Here and not in the route's `scripts`: the router takes those out of the page and puts
            them in again on every change of screen, and a script put in again runs again. The
            install service then left one more badge in the corner per screen, on the same spot. */}
        <script src="https://progressier.app/exUpvbkPunrEKfGQew3K/script.js" defer />
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  usePullDeviceCleanup();
  const { queryClient } = Route.useRouteContext();

  // Focus follows the route. Without this a screen reader stayed wherever
  // the previous page left it while the whole document changed underneath,
  // which is also why the skip link below could only ever be used once.
  const mainRef = useRef<HTMLElement>(null);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const firstRoute = useRef(true);
  useEffect(() => {
    // Not on the first render: stealing focus on load is its own problem.
    //
    // "/" is not a render, it is a redirect — src/routes/index.tsx sends it
    // straight to the vault — so arriving there is still that first load, and
    // spending the guard on it left the real landing to fire the focus call.
    // The cost was the skip link: on the one URL people actually paste, the
    // first Tab went into main and the link could never be reached. So the
    // guard waits for the route that actually draws something.
    if (firstRoute.current) {
      if (pathname === "/") return;
      firstRoute.current = false;
      return;
    }
    // preventScroll: <main> starts under the sticky header, so letting the browser bring
    // it "into view" tucked every new page's title behind the bar.
    mainRef.current?.focus({ preventScroll: true });
  }, [pathname]);

  useEffect(() => dropAskOffPath(pathname), [pathname]);

  // The saved mute preference has to be in module state before the first card
  // is tapped, and card-sfx is imported by components far below this one.
  useEffect(() => {
    hydrateCardSfxMuted();
    hydrateHapticsOff();
    hydrateMotionOff();
    return followMotionPref();
  }, []);

  // "always" only when the app or the phone has said so; "user" would hear the phone and
  // not the switch in the menu.
  const quiet = usePrefersReducedMotion();

  return (
    <QueryClientProvider client={queryClient}>
      {/* Motion does not read the OS preference unless it is told to, so five
          components animated through it while the ten prefers-reduced-motion
          blocks in styles.css held their CSS counterparts at a still frame. One
          context above the router covers every motion element, the portalled
          ones included. It disables transform and layout animations only — an
          opacity crossfade still runs, which is the right reading of the
          preference, and why the components that pass
          `initial={reduced ? false : ...}` are still doing work this cannot do
          for them. */}
      <MotionConfig reducedMotion={quiet ? "always" : "user"}>
        <AccountBridge />
        <PresentationProvider>
          {/* Inside the provider, not beside the Toaster: it uses PresentationMode
              to fade the nav, and that context's default is a no-op. A set can close
              while you are anywhere in the app — an admin grant runs on the
              commissioner's phone, and the far side of a trade never sees the accept
              response — so the ceremony for those has to live above the routes
              rather than in one of them. */}
          <TrophyCeremonyHost />
          <div className="flex min-h-dvh flex-col">
            {/* The first thing in the tab order, and invisible until it has
                focus. Without it every screen began with the whole nav. */}
            <a
              href="#main"
              className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-primary-foreground"
            >
              Skip to content
            </a>
            <SiteNav />
            {/* The bottom nav's reserved space stays reserved while presenting.
                Releasing it is a reflow of the whole page on the exact frame the
                ceremony wants to be the only thing moving — the same trade the
                pack route already makes for its own header row. The nav above it
                is gone from sight and from the tab order either way, which is the
                part that matters. */}
            {/* Focused on every route change, so a screen reader lands on the
                new page rather than staying wherever the old one left it.
                tabIndex -1 makes it focusable without adding a tab stop. */}
            <main
              id="main"
              ref={mainRef}
              tabIndex={-1}
              // The one number for "how much room the bottom bar wants", shared
              // with the toaster and the offline banner so a change to the bar
              // cannot move one of them and forget the others. From `wide` up the bar
              // is gone and the clearance goes with it, and a screen without the
              // shell owes it nothing at all.
              className={cn(
                "flex-1 focus:outline-none",
                !isChromeless(pathname) && "pb-[var(--above-tab-bar)] wide:pb-0",
              )}
            >
              <Outlet />
            </main>
          </div>
          <ShellFeedback />
          <Paparazzi />
        </PresentationProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}

/**
 * The two things that float over every screen: what just happened, and why the
 * buttons have gone quiet.
 *
 * One component because they share a slot. The banner stands in the strip above
 * the tab bar and the toaster stacks on top of it, so the offset the toaster
 * gets depends on whether the banner is there — which is a thing to decide once,
 * here, rather than a number copied into two files.
 *
 * Inside `PresentationProvider` rather than beside it, which is the whole reason
 * this is a component at all: `useIsPresenting` is a context read, and a screen
 * playing something cinematic gets the device to itself. The nav is already
 * faded and inert under a ceremony (see SiteNav); a toast landing over the card
 * you just pulled would be the one piece of chrome that ignored that.
 */
function ShellFeedback() {
  const presenting = useIsPresenting();
  const online = useIsOnline();
  if (presenting) return null;

  // Both offsets, and the same value in each: sonner switches to `mobileOffset`
  // below 600px while the tab bar it is clearing survives to 960px, so the
  // breakpoint that matters is inside the custom property rather than in sonner.
  const offset = { bottom: online ? "var(--above-tab-bar)" : "var(--above-offline-banner)" };
  return (
    <>
      {!online && <OfflineBanner />}
      {/* bottom-center, not top: a phone is held by its bottom half, and a toast
          that reports a trade belongs next to the thumb that just made it. */}
      <AppToaster offset={offset} />
    </>
  );
}
