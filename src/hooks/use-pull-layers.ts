import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useBackStep } from "./use-back-step";
import type { PullCard } from "@/lib/pull-activity";

declare module "@tanstack/react-router" {
  interface HistoryState {
    pullSheet?: true;
  }
}

export type PullSelection = { key: string; card: PullCard };

export function usePullLayers(member: string | null) {
  const router = useRouter();
  const navigate = useNavigate();
  const [selection, select] = useState<(PullSelection & { owner: string | null }) | null>(null);
  const privacy = useBackStep("pullSettings", () => undefined);
  const viewer = useBackStep("pullViewer", () => select(null));
  const sheet = useRouterState({ select: (s) => s.location.state.pullSheet === true });
  const direct = useRouterState({
    select: (s) => s.location.pathname === "/you" && s.location.search.view === "pulls",
  });
  const entering = useRef(false);
  const owner = useRef<string | null>(null);
  const trigger = useRef<Element | null>(null);
  useEffect(() => {
    if (sheet || privacy.up || !trigger.current) return undefined;
    const button = trigger.current;
    trigger.current = null;
    // The sheet may have been replaced by the viewer and remounted, losing Vaul's opener.
    const timer = window.setTimeout(() => {
      if (button instanceof HTMLButtonElement && button.isConnected)
        button.focus({ preventScroll: true });
    }, 0);
    return () => clearTimeout(timer);
  }, [sheet, privacy.up]);
  const show = useCallback(() => {
    owner.current = member;
    trigger.current = document.activeElement;
    return navigate({
      to: "/you",
      search: { view: "pulls" },
      state: { pullSheet: true },
      resetScroll: false,
    });
  }, [member, navigate]);
  const home = useCallback(
    () => navigate({ to: "/you", search: {}, state: {}, resetScroll: false, replace: true }),
    [navigate],
  );
  useEffect(() => {
    if (!member || !direct || sheet || entering.current) return;
    // A cold push tap needs a real You entry underneath, even in a fresh standalone window.
    entering.current = true;
    home()
      .then(() => show())
      .catch(() => {
        // A cancelled navigation must not leave the old member tied to the sheet.
        owner.current = null;
      })
      .finally(() => {
        entering.current = false;
      });
  }, [member, direct, sheet, home, show]);
  useEffect(() => {
    if (!sheet && !privacy.up && !entering.current) owner.current = null;
    else if (owner.current && member !== owner.current) {
      select(null);
      home().catch(() => {
        owner.current = null;
      });
    } else if (member) owner.current = member;
  }, [member, sheet, privacy.up, home]);
  function close() {
    if (viewer.up) viewer.back();
    else if (privacy.up) privacy.back();
    else if (router.history.location.state.pullSheet && router.history.canGoBack())
      router.history.back();
    else
      home().catch(() => {
        owner.current = null;
      });
  }
  return {
    sheet: sheet && direct,
    settings: privacy.up,
    selected: viewer.up && selection?.owner === member ? selection : null,
    show,
    settingsFromHere: () => {
      owner.current = member;
      if (!sheet) trigger.current = document.activeElement;
      privacy.take();
    },
    see: (key: string, card: PullCard) => {
      select({ key, card, owner: member });
      viewer.take();
    },
    close,
  };
}

export type PullLayers = ReturnType<typeof usePullLayers>;
