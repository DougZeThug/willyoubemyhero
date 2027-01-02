import { useId, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Bell,
  Bookmark,
  RefreshCw,
  ShieldOff,
  Smartphone,
  ArrowLeftRight,
  CheckCircle2,
  Circle,
  Users,
  Tags,
} from "lucide-react";
import {
  getWishlistManagement,
  updateWishlistManagement,
} from "@/lib/wishlist-management.functions";
import type { ManagementState, ManagementCommand, Switchable } from "@/lib/wishlist-management";
import { useIsOnline } from "@/hooks/use-online";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Card } from "@/components/ui/card";
import { LineButton } from "@/components/line-row";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { PilotEditor, LabelEditor, type Review } from "./feature-editors";

const controls = [
  {
    feature: "core",
    name: "Private wishlists",
    detail: "Pilot members can save up to eight wishes.",
    icon: Bookmark,
  },
  {
    feature: "matching",
    name: "Trade matching",
    detail: "Members choose whether to find trades.",
    icon: ArrowLeftRight,
  },
  {
    feature: "notices",
    name: "In-app notices",
    detail: "Show new availability in the Trading Post.",
    icon: Bell,
  },
  {
    feature: "delivery",
    name: "Device alerts",
    detail: "Locked until device delivery is verified.",
    icon: Smartphone,
  },
] as const;

function observeVisibility(refresh: () => void) {
  document.addEventListener("visibilitychange", refresh);
  return () => document.removeEventListener("visibilitychange", refresh);
}
function visible() {
  return !document.hidden;
}

export default function FeatureManagement() {
  const online = useIsOnline();
  const foreground = useSyncExternalStore(observeVisibility, visible, () => false);
  return online && foreground ? (
    <Management />
  ) : (
    <p role="status">Connect to check feature settings.</p>
  );
}

const problems = {
  stale: "Settings or print details changed. Review the latest version and try again.",
  blocked: "Check Trade access, the pilot and the required switches first.",
  duplicate: "A label is already in use. Give each print a distinct label.",
};

function Management() {
  const read = useServerFn(getWishlistManagement);
  const change = useServerFn(updateWishlistManagement);
  const client = useQueryClient();
  // No sharing across console mounts or hydration. An idle tab may return
  // after an account change or an emergency stop from a different phone.
  const instance = useId();
  const settings = useQuery({
    queryKey: ["admin-wishlist", instance],
    queryFn: ({ signal }) => read({ signal }),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: "always",
    refetchInterval: 55000,
  });
  const [review, preview] = useState<Review | null>(null);
  const [status, say] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  async function commit(command: ManagementCommand) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    preview(null);
    say("Saving…");
    try {
      const result = await change({ data: command });
      if ("error" in result) say(problems[result.error]);
      else {
        say(command.action === "stop" ? "All Stage 3 features paused." : "Saved.");
        await client.invalidateQueries({ queryKey: ["wishlist"] });
      }
    } catch {
      say("Couldn’t confirm that change. Check the latest settings before trying again.");
    } finally {
      await settings.refetch();
      sending.current = false;
      setBusy(false);
    }
  }
  const state = settings.isError ? null : settings.data;
  return (
    <section aria-label="Feature Management" className="space-y-4 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="nf-mark mb-1 text-violet">Stage 3</p>
          <h2 className="nf-heading">Feature Management</h2>
        </div>
        <Button
          variant="outline"
          aria-label="Refresh settings"
          disabled={busy || settings.isFetching}
          onClick={() => settings.refetch()}
        >
          <RefreshCw aria-hidden />
          Refresh
        </Button>
      </div>
      <p role="status" className="text-sm font-medium empty:hidden">
        {status}
      </p>
      {settings.isPending ? <p role="status">Checking the database…</p> : null}
      {settings.isError && (
        <p role="alert">
          Couldn’t verify feature settings. Check your admin sign-in and database migration 0020,
          then refresh.
        </p>
      )}
      {settings.data === null && (
        <p role="alert">Sign in again with the current event’s admin account.</p>
      )}
      {state && (
        <fieldset className="min-w-0" disabled={busy}>
          <Dashboard key={state.revision} state={state} preview={preview} />
        </fieldset>
      )}
      {(state || settings.isError) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn/40 p-4">
          <div>
            <h3 className="font-bold">Emergency pause</h3>
            <p className="text-sm text-muted-foreground">
              Keep saved wishes and sent offers intact.
            </p>
          </div>
          <Button
            variant="outline"
            className="border-warn/40 text-warn"
            disabled={busy}
            onClick={() =>
              preview({
                title: "Pause all Stage 3 features?",
                description:
                  "Stop new saves, matches, notices and unsent alerts for everyone. Existing offers and other features stay unchanged.",
                action: "Pause all",
                command: { action: "stop" },
              })
            }
          >
            <ShieldOff aria-hidden />
            Pause all
          </Button>
        </div>
      )}
      {review && (state || review.command.action === "stop") && (
        <Confirmation review={review} close={() => preview(null)} commit={commit} />
      )}
    </section>
  );
}

function Confirmation({
  review,
  close,
  commit,
}: {
  review: Review;
  close: () => void;
  commit: (command: ManagementCommand) => void;
}) {
  const [origin] = useState(() => document.activeElement);
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (origin instanceof HTMLElement && origin.isConnected) origin.focus();
        }}
        className="max-h-[85dvh] overflow-y-auto [overflow-wrap:anywhere]"
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{review.title}</AlertDialogTitle>
          <AlertDialogDescription>{review.description}</AlertDialogDescription>
        </AlertDialogHeader>
        {review.summary && (
          <div
            className="max-h-[36dvh] overflow-y-auto"
            tabIndex={0}
            role="region"
            aria-label="Changes to review"
          >
            {review.summary}
          </div>
        )}
        <AlertDialogFooter className="flex-wrap gap-2">
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => commit(review.command)}>
            {review.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

type Props = { state: ManagementState; preview: (review: Review) => void };

function Dashboard({ state, preview }: Props) {
  const [editor, edit] = useState<"pilot" | "labels" | null>(null);
  const members = state.members.filter((m) => state.pilot.includes(m.id));
  const ready = state.installed && state.trade && members.length > 0;
  const checks = [
    {
      ok: state.installed,
      label: state.installed ? "Wishlist database ready" : "Check migration 0018",
    },
    {
      ok: state.trade,
      label: state.trade ? "Trade is available" : "Show Trade in Event → Navigation",
    },
    {
      ok: members.length > 0,
      label: members.length ? `${members.length} eligible in pilot` : "Choose pilot members",
    },
  ];
  const pilotTrigger = useRef<HTMLButtonElement>(null);
  const labelTrigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    const trigger = editor === "pilot" ? pilotTrigger : labelTrigger;
    edit(null);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  if (editor === "pilot") return <PilotEditor {...{ state, preview, close }} />;
  if (editor === "labels") return <LabelEditor {...{ state, preview, close }} />;
  return (
    <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="grid gap-4">
        <Card className="space-y-3 p-4 sm:p-5">
          <h3 className="nf-heading">Pilot setup</h3>
          <ul className="space-y-2 text-sm">
            {checks.map(({ ok, label }) => (
              <li key={label} className="flex items-center gap-2">
                {ok ? (
                  <CheckCircle2 aria-hidden className="size-4 shrink-0 text-mint" />
                ) : (
                  <Circle aria-hidden className="size-4 shrink-0 text-primary" />
                )}
                {label}
              </li>
            ))}
          </ul>
        </Card>
        <Card className="overflow-hidden px-4 sm:px-5">
          <LineButton
            ref={pilotTrigger}
            icon={<Users />}
            title="Pilot members"
            detail={`${state.pilot.length} selected`}
            onClick={() => edit("pilot")}
          />
          <LineButton
            ref={labelTrigger}
            icon={<Tags />}
            title="Print & set approvals"
            detail={`${state.labels.length} published · Review Hero Art`}
            onClick={() => edit("labels")}
          />
        </Card>
      </div>
      <Card className="p-4 sm:p-5">
        <h3 className="nf-heading">Wishlists & trades</h3>
        <p className="mt-2 text-sm text-muted-foreground">
          Only selected members get access. Turn on each step in order.
        </p>
        <ul className="mt-2 divide-y divide-line">
          {controls.map((control) => (
            <FeatureRow key={control.feature} {...{ state, preview, ready, control }} />
          ))}
        </ul>
      </Card>
    </div>
  );
}

const needs: Record<Switchable, (state: ManagementState) => boolean> = {
  core: () => true,
  matching: (state) => state.core,
  notices: (state) => state.matching,
};
const disableText = {
  core: "Matching, notices and device alerts will also turn off. Saved wishes and offers stay intact.",
  matching: "Notices and device alerts will also turn off. Sent offers stay intact.",
  notices: "Device alerts will also turn off. Members can still find trades.",
  delivery: "Unsent alerts will be cancelled.",
};

function FeatureRow({
  state,
  preview,
  control,
  ready,
}: Props & { control: (typeof controls)[number]; ready: boolean }) {
  const { name, detail, icon: Icon, feature } = control;
  const enabled = state[feature];
  const blocked = !enabled && (feature === "delivery" || !ready || !needs[feature](state));
  function request() {
    const revision = state.revision;
    if (feature === "delivery" && !enabled) return;
    const command: ManagementCommand =
      feature === "delivery"
        ? { action: "switch", revision, feature, enabled: false }
        : { action: "switch", revision, feature, enabled: !enabled };
    preview({
      command,
      title: `Turn ${enabled ? "off" : "on"} ${name.toLowerCase()}?`,
      description: enabled
        ? disableText[feature]
        : `${detail} This applies to the current pilot only.`,
      action: enabled ? "Turn off" : "Turn on",
    });
  }
  return (
    <li className="flex items-center gap-3 py-4">
      <Icon aria-hidden className="size-5 shrink-0 text-violet" />
      <div className="min-w-0 flex-1">
        <div className="font-bold leading-tight">{name}</div>
        <p className="mt-1 text-sm leading-snug text-muted-foreground">{detail}</p>
      </div>
      <div className="flex min-w-11 flex-col items-center gap-1">
        <span className={enabled ? "nf-mark text-mint" : "nf-mark text-muted-foreground"}>
          {enabled ? "On" : "Off"}
        </span>
        <Switch aria-label={name} checked={enabled} disabled={blocked} onCheckedChange={request} />
      </div>
    </li>
  );
}
