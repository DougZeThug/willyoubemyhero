import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeftRight,
  Camera,
  Check,
  Image,
  Newspaper,
  PartyPopper,
  PenLine,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useBackStep } from "@/hooks/use-back-step";
import { useCommunity } from "@/hooks/use-community";
import { useCommunityAction, useSharing, type CommunityRequest } from "@/hooks/use-highlights";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import type { Choice, Kind, Preview, Sharing, Story } from "@/lib/community";
import { cn } from "@/lib/utils";
import { MascotPose } from "./brand/brand-art";
import { LineButton } from "./line-row";
import { ReadFailed } from "./read-failed";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "./ui/drawer";

const category = {
  set: { name: "Set complete", owner: "Your set", icon: Trophy },
  trade: { name: "Trade", owner: "Your trade", icon: ArrowLeftRight },
  mythic: { name: "Pack pull", owner: "Your pull", icon: Sparkles },
  legendary: { name: "Pack pull", owner: "Your pull", icon: Sparkles },
  hero: { name: "Hero Art", owner: "Your pull", icon: Image },
};
const choices = [
  { value: "cheer", name: "Cheer", icon: PartyPopper, pose: "cheer" },
  { value: "frame", name: "Frame it", icon: Camera, pose: "camera" },
  { value: "sign", name: "Sign it", icon: PenLine, pose: "sign" },
] as const;

function CommunityDrawerHeader({ title, close }: { title: string; close: () => void }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-2 border-b border-line py-2">
      <DrawerTitle>{title}</DrawerTitle>
      <button type="button" aria-label="Close" className="nf-round" onClick={close}>
        <X aria-hidden size={20} />
      </button>
    </div>
  );
}

function CommunityDrawer({
  title,
  description,
  close,
  children,
}: {
  title: string;
  description: string;
  close: () => void;
  children: ReactNode;
}) {
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      shouldScaleBackground={false}
    >
      <DrawerContent
        className="nf-community max-h-[92dvh]"
        onOpenAutoFocus={() => {
          const button = document.activeElement;
          if (button instanceof HTMLElement && button !== document.body) opener.current = button;
        }}
        onCloseAutoFocus={(event) => {
          if (!opener.current) return;
          event.preventDefault();
          const focus = opener.current.isConnected
            ? opener.current
            : document.querySelector<HTMLElement>("#main");
          focus?.focus({ preventScroll: true });
        }}
      >
        <div className="overflow-y-auto overscroll-contain px-5 pb-5 text-body">
          <CommunityDrawerHeader title={title} close={close} />
          <DrawerDescription className="sr-only">{description}</DrawerDescription>
          {children}
        </div>
      </DrawerContent>
    </Drawer>
  );
}

export function CommunityTicket({
  story,
  day,
  children,
}: {
  story: { kind: Kind; headline: string; mine?: boolean };
  day: string;
  children?: ReactNode;
}) {
  const { icon: Icon, name, owner } = category[story.kind];
  return (
    <article className="nf-community-ticket">
      <div className="nf-mark flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <Icon aria-hidden size={18} />
          {story.mine ? owner : name}
        </span>
        {day}
      </div>
      <p className="nf-title my-3">{story.headline}</p>
      {children}
    </article>
  );
}

export function CommunityPreview({
  preview,
  onPosted,
}: {
  preview: Preview;
  onPosted: (story: Story) => void;
}) {
  const { scope, summary, request } = useCommunity();
  const [token, setOpened] = useState<string | null>(null);
  const step = useBackStep("communitySheet", () => setOpened(null));
  const { submit, pending, error, setError } = useCommunityAction();
  const button = useRef<HTMLButtonElement>(null);
  const { up, back } = step;
  const opened = token && token === preview.token ? preview : null;
  // A name or approval changed while the preview was up. Never substitute
  // another sentence under a confirmation button.
  useEffect(() => {
    if (up && token && !opened) back();
  }, [up, token, opened, back]);
  if (!scope || !summary?.enabled || !preview.token) return null;
  function post(token: string) {
    submit(
      () => request({ action: "post", token }),
      (story) => {
        if (story) {
          step.back();
          button.current?.focus({ preventScroll: true });
          onPosted(story);
        } else {
          setError("This preview has expired. Cancel and preview again.");
        }
      },
      "Couldn’t confirm your post. Try again.",
    );
  }
  return (
    <>
      <LineButton
        ref={button}
        disabled={pending}
        title="Post highlight"
        icon={<Newspaper />}
        detail="Preview what members will see"
        onClick={() => {
          setError("");
          setOpened(preview.token);
          step.take();
        }}
      />
      {step.up && opened?.token && (
        <CommunityDrawer
          title="Post to What’s Happening?"
          description="Review the exact headline before posting."
          close={step.back}
        >
          <CommunityTicket story={opened} day="Today" />
          <p className="my-4">
            All verified members can see this for up to seven days.{" "}
            {opened.kind === "set"
              ? "Only the set name is shown with your name."
              : "Your card stays hidden."}
          </p>
          <p role="status">{error}</p>
          <button
            className="nf-btn mt-2 w-full"
            type="button"
            disabled={pending}
            onClick={() => opened.token && post(opened.token)}
          >
            {pending ? "Posting…" : "Post highlight"}
          </button>
          <button
            className="nf-btn nf-btn-ghost mt-1 w-full text-gold"
            type="button"
            onClick={step.back}
          >
            Cancel
          </button>
        </CommunityDrawer>
      )}
    </>
  );
}

type Actions = { request: CommunityRequest; close: () => void };
export function RemoveHighlight({
  story,
  request,
  close,
  removed,
  refresh,
}: Actions & {
  story: Story | null;
  removed: (success: boolean) => void;
  refresh: () => void;
}) {
  const { submit, pending, error } = useCommunityAction();
  function remove() {
    submit(
      () => request(story ? { action: "remove", key: story.key } : { action: "withdraw" }),
      (result) => removed(Boolean(result)),
      "Couldn’t confirm removal. Try again.",
      refresh,
    );
  }
  const label = story ? "Remove highlight" : "Remove all highlights";
  return (
    <CommunityDrawer
      title={`${label}?`}
      description="Remove from What’s Happening for everyone."
      close={close}
    >
      {story && <p className="mb-3 font-bold">{story.headline}</p>}
      <p>
        This removes {story ? "the post" : "all your posts"} and {story ? "its" : "their"} reactions
        for everyone. Pack, trophy and trade records stay as they are.
      </p>
      {!story && (
        <p className="mt-3">
          This also turns off trade sharing and removes any unposted pack highlight.
        </p>
      )}
      <p role="status">{error}</p>
      <button className="nf-btn mt-5 w-full" type="button" disabled={pending} onClick={remove}>
        {pending ? "Removing…" : label}
      </button>
      <button className="nf-btn nf-btn-ghost mt-1 w-full text-gold" type="button" onClick={close}>
        Cancel
      </button>
    </CommunityDrawer>
  );
}

export function ReactionPicker({
  story,
  request,
  close,
  refresh,
  settle,
}: Actions & {
  story: Story;
  refresh: () => void;
  settle: (value: Story | null) => void;
}) {
  const reaction = story.reaction;
  const [preview, show] = useState<{ choice: Choice; version: number }>();
  const pose =
    preview && preview.version === reaction?.version
      ? preview.choice
      : (reaction?.choice ?? "cheer");
  const [success, setSuccess] = useState(false);
  const { submit, pending, error, setError } = useCommunityAction();
  const reduced = usePrefersReducedMotion();
  useEffect(() => {
    if (!success) return undefined;
    const id = window.setTimeout(close, reduced ? 0 : 200);
    return () => window.clearTimeout(id);
  }, [close, reduced, success]);
  if (!reaction || story.mine) return null;
  const saved = reaction.choice;
  function send(choice: Choice | null, version: number) {
    if (choice === saved || success || pending) return;
    show({ choice: choice ?? "cheer", version });
    submit(
      () => request({ action: "react", key: story.key, choice, version }),
      (result) => {
        settle(result);
        if (!result?.reaction) return;
        if (result.reaction.choice !== choice) {
          show({ choice: result.reaction.choice ?? "cheer", version: result.reaction.version });
          setError("Your reaction changed elsewhere. Check it and try again.");
        } else if (choice) setSuccess(true);
        else close();
      },
      "Couldn’t confirm your reaction. Check it and try again.",
      refresh,
    );
  }
  const busy = pending || success;
  return (
    <CommunityDrawer title="Your reaction" description={story.headline} close={close}>
      <div className="nf-community-pose mb-3 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="nf-mark text-mint">{category[story.kind].name}</p>
          <p className="nf-title mt-2">{story.headline}</p>
        </div>
        <MascotPose
          pose={choices.find((c) => c.value === pose)?.pose ?? "cheer"}
          className={cn("w-[min(26%,96px)]", success && !reduced && "nf-settle")}
        />
      </div>
      {choices.map(({ name, icon: Icon, value }) => {
        const preview = () => {
          if (!busy) show({ choice: value, version: reaction.version });
        };
        return (
          <button
            key={value}
            className="nf-line text-body font-bold hover:text-gold aria-pressed:text-mint first-of-type:border-t"
            type="button"
            onFocus={preview}
            onPointerEnter={preview}
            onPointerDown={preview}
            aria-pressed={saved === value}
            onClick={() => send(value, reaction.version)}
            disabled={busy}
          >
            <Icon aria-hidden className="shrink-0 text-violet" size={20} />
            <span className="flex-1">{name}</span>
            {saved === value && <Check aria-hidden size={18} />}
            <span>{reaction[value]}</span>
          </button>
        );
      })}
      <p className="mt-4 text-label text-muted-foreground">
        Members see totals. Your name isn’t listed.
      </p>
      <p role="status" className="text-label text-mint">
        {pending ? "Saving…" : success ? "Reaction saved." : error}
      </p>
      {saved && (
        <button
          className="nf-btn nf-btn-ghost mt-2 w-full text-gold"
          type="button"
          onClick={() => send(null, reaction.version)}
          disabled={busy}
        >
          Remove reaction
        </button>
      )}
    </CommunityDrawer>
  );
}

function reactionCount({ reaction, mine }: Story) {
  if (!reaction) return null;
  const total = reaction.cheer + reaction.frame + reaction.sign;
  if (!total) return mine ? "No reactions yet" : null;
  if (!mine) return `${total} ${total === 1 ? "reaction" : "reactions"}`;
  return choices
    .filter((c) => reaction[c.value] > 0)
    .map((c) => `${reaction[c.value]} ${c.name}`)
    .join(" · ");
}

export function StoryActions({
  story,
  lead,
  select,
}: {
  story: Story;
  lead: boolean;
  select: () => void;
}) {
  const { reaction, mine } = story;
  if (!reaction && !mine) return null;
  const selected = choices.find((c) => c.value === reaction?.choice);
  const label = mine ? "Remove" : (selected?.name ?? "React");
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-2 text-label",
        lead && "border-t border-dashed border-ink/30 pt-1",
      )}
    >
      <span className={cn(!lead && "text-muted-foreground")}>{reactionCount(story)}</span>
      <button
        type="button"
        onClick={select}
        aria-label={`${label} — ${story.headline}`}
        className={cn(
          "ml-auto inline-flex min-h-[44px] min-w-[44px] items-center justify-end gap-1 text-body font-bold hover:underline",
          lead ? "text-ink" : selected ? "text-mint" : "text-gold",
        )}
      >
        {selected && <Check aria-hidden size={17} />}
        {!selected && !mine && <PartyPopper aria-hidden size={16} />}
        {label}
      </button>
    </div>
  );
}

export function CommunityLine({ story, children }: { story: Story; children: ReactNode }) {
  const { icon: Icon, owner } = category[story.kind];
  return (
    <li className="flex items-start gap-3 border-b border-line pt-3 pb-1 text-body">
      <Icon aria-hidden className="mt-0.5 shrink-0 text-violet" size={19} />
      <div className="min-w-0 flex-1">
        {story.mine && <p className="nf-mark mb-1 text-mint">{owner}</p>}
        <p className="font-semibold">{story.headline}</p>
        {children}
      </div>
    </li>
  );
}

function TradeConsent({
  sharing,
  save,
  disabled,
}: {
  sharing: Sharing;
  save: (value: boolean) => void;
  disabled: boolean;
}) {
  const [value, setValue] = useState(sharing.optedIn);
  if ((!sharing.enabled || !sharing.trades) && !sharing.optedIn) return null;
  return (
    <div className="mt-5">
      <LineButton
        title="Share completed trades"
        icon={<ArrowLeftRight />}
        pressed={value}
        end={<span aria-hidden className="nf-pull-switch" />}
        disabled={disabled}
        onClick={() => setValue(!value)}
      />
      <p className="my-3 text-label text-muted-foreground">
        Show our names when we both turn this on. Card details stay in Trade. Turning this off
        removes our shared trade highlights.
      </p>
      <button
        className="nf-btn w-full"
        type="button"
        disabled={disabled || value === sharing.optedIn}
        onClick={() => save(value)}
      >
        Save
      </button>
    </div>
  );
}

export function CommunitySharing({
  scope,
  reactions,
  request,
  close,
  changed,
}: Actions & { scope: string; reactions: boolean; changed: () => void }) {
  const { query, sharing } = useSharing(scope, request);
  const [removing, setRemoving] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const { submit, pending, error } = useCommunityAction();
  const story = sharing?.stories.find((s) => s.key === removing);
  const refresh = () => query.refetch();
  function saved(value: boolean, version: number) {
    submit(
      () => request({ action: "save", value, version }),
      (result) => {
        setMessage(
          result?.optedIn === value
            ? "Saved."
            : "Sharing changed. Check your setting and try again.",
        );
        changed();
        refresh();
      },
      "Couldn’t confirm your settings. Check them and try again.",
      refresh,
    );
  }
  if (story || (removing === "all" && sharing && !sharing.enabled)) {
    return (
      <RemoveHighlight
        story={story ?? null}
        close={() => setRemoving(null)}
        request={request}
        refresh={refresh}
        removed={(success) => {
          setRemoving(null);
          if (success && !story) {
            toast.success("Your highlights were removed.");
            close();
            changed();
            return;
          }
          setMessage(success ? "Removed." : "This highlight is no longer available.");
          changed();
          refresh();
        }}
      />
    );
  }
  return (
    <CommunityDrawer
      title="Community sharing"
      description="Manage highlights and shared trades."
      close={close}
    >
      <p>
        All verified members can see highlights for up to seven days.{" "}
        {reactions &&
          sharing?.enabled &&
          "Members can react to other people’s posts. Only totals are shown."}
      </p>
      {!sharing &&
        (query.isFetching ? (
          <p role="status">Loading…</p>
        ) : (
          <ReadFailed says="Couldn’t load sharing settings." onRetry={refresh} />
        ))}
      {sharing && (
        <>
          <h3 className="nf-heading mt-5">Your highlights</h3>
          {!sharing.enabled ? (
            <>
              <p className="mt-2">Highlights are paused. You can still remove yours.</p>
              <button
                type="button"
                className="nf-btn nf-btn-alt mt-2"
                onClick={() => setRemoving("all")}
              >
                Remove all highlights
              </button>
            </>
          ) : sharing.stories.length ? (
            <ul>
              {sharing.stories.map((item) => (
                <CommunityLine story={item} key={item.key}>
                  <StoryActions story={item} lead={false} select={() => setRemoving(item.key)} />
                </CommunityLine>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-muted-foreground">You have no highlights this week.</p>
          )}
          <TradeConsent
            key={sharing.version}
            sharing={sharing}
            disabled={pending || query.isFetching}
            save={(value) => saved(value, sharing.version)}
          />
          <p className="mt-2 text-label text-mint" role="status">
            {pending ? "Saving…" : error || message}
          </p>
        </>
      )}
    </CommunityDrawer>
  );
}

export function CommunityPrivacy() {
  const { summary, request, scope, retry } = useCommunity();
  const step = useBackStep("communitySheet", () => undefined);
  if (!summary?.privacy || !scope) return null;
  return (
    <>
      <LineButton title="Community sharing" icon={<SlidersHorizontal />} onClick={step.take} />
      {step.up && (
        <CommunitySharing
          key={scope}
          scope={scope}
          reactions={summary.reactions}
          request={request}
          close={step.back}
          changed={retry}
        />
      )}
    </>
  );
}
