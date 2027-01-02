import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Newspaper } from "lucide-react";
import { rememberCommunityTarget, useCommunity, useFreshThrough } from "@/hooks/use-community";
import { useMemberSession } from "@/lib/member-token";
import { plainClick } from "@/lib/plain-click";
import type { Summary } from "@/lib/community";
import { LineLink } from "./line-row";

const Preview = lazy(async () => ({ default: (await import("./community")).CommunityPreview }));
const Privacy = lazy(async () => ({ default: (await import("./community")).CommunityPrivacy }));

export function PausedSharing() {
  return (
    <Suspense fallback={null}>
      <Privacy />
    </Suspense>
  );
}

export function CommunityEntry({ summary, posted }: { summary: Summary; posted?: string | null }) {
  const member = useMemberSession();

  const detail = summary.detail && summary.detail.length <= 48 ? summary.detail : null;
  return (
    <LineLink
      to="/community"
      onClick={(e) => {
        if (plainClick(e)) rememberCommunityTarget(posted ?? (detail ? summary.key : null), member);
      }}
      icon={<Newspaper className="text-violet" />}
      title={posted ? "View in What’s Happening" : "What’s Happening"}
      detail={
        posted ? "Check You → Clubhouse for reactions." : (detail ?? "See this week’s highlights")
      }
      className="w-full [overflow-wrap:anywhere]"
    />
  );
}

// Mounted only once the whole stand is face up. Waiting one beat also lets
// any award or private invitation drawer take the screen first.
export function RecapCommunity({ day }: { day: string }) {
  const { summary, scope, request } = useCommunity();
  if (!summary?.enabled || !scope) return null;
  return <RecapLine key={scope + day} {...{ summary, day, scope, request }} />;
}
function RecapLine({
  summary,
  day,
  scope,
  request,
}: {
  summary: Summary;
  day: string;
  scope: string;
  request: ReturnType<typeof useCommunity>["request"];
}) {
  const [posted, setPosted] = useState<{ key: string; at: number } | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const [settled, settle] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function wait() {
      if (document.querySelector('[role="dialog"], [role="alertdialog"]'))
        timer = setTimeout(wait, 300);
      else settle(true);
    }
    timer = setTimeout(wait, 350);
    return () => clearTimeout(timer);
  }, []);
  const preview = useQuery({
    queryKey: ["community-preview", scope, day],
    enabled: settled,
    queryFn: async ({ signal }) => ({
      start: Date.now(),
      result: await request({ action: "preview", day }, signal),
    }),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 45000,
  });
  useEffect(() => {
    if (posted) container.current?.querySelector("a")?.focus({ preventScroll: true });
  }, [posted]);
  const fresh = useFreshThrough(preview.data?.start ?? 0);
  if (!fresh || preview.isError || preview.isPending) return null;
  const value = preview.data.result;
  const key = posted && posted.at >= preview.data.start ? posted.key : value?.posted;
  return (
    <div ref={container} className="w-full max-w-[390px]">
      <span className="sr-only" role="status">
        {posted && key ? "Posted to What’s Happening." : ""}
      </span>
      {key ? (
        <CommunityEntry summary={summary} posted={key} />
      ) : value?.token ? (
        <Suspense fallback={null}>
          <Preview
            preview={value}
            onPosted={(story) => setPosted({ key: story.key, at: Date.now() })}
          />
        </Suspense>
      ) : summary.detail ? (
        <CommunityEntry summary={summary} />
      ) : null}
    </div>
  );
}
