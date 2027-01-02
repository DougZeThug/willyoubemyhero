import { shortcut as loadShortcut } from "@/hooks/wish-shortcuts";
import { Matches, Opportunity, type MatchProps } from "./wish-matches";
import { useState, useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bookmark, BookmarkCheck, Search, Layers, Settings, X, ArrowLeft } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useMemberSession } from "@/lib/member-token";
import type { WishState, WishInput } from "@/lib/wishlist";
import { useWishlist, type Wishes } from "@/hooks/use-wishlist";
import { useBackStep } from "@/hooks/use-back-step";
import { Drawer, DrawerContent, DrawerTitle, DrawerDescription } from "./ui/drawer";
import { LineButton } from "./line-row";
import { MascotPose } from "./brand/brand-art";
import { SealedBack } from "./pack-card-back";

const full = "Your wishlist is full. Remove a wish to add another.";
const disclosure = "Matching is on. Matching collectors can see a relevant card.";
const privacy = "Only you can see your list until you turn on matching.";
const surprise = "Any special card I’m missing";
const retry = "Couldn’t check for trades";

export { WishLine } from "./wish-line";

function useChange(wishes: Wishes) {
  const [message, say] = useState("");
  const [busy, set] = useState(false);
  async function change(data: WishInput, success: string, done?: () => void) {
    if (busy) return;
    set(true);
    try {
      const result = await wishes.request(data);
      if (!result) throw new Error();
      say(success);
      done?.();
    } catch {
      say("Couldn’t update your wishlist. Check again.");
      wishes.retry();
    } finally {
      set(false);
    }
  }
  return { busy, change, message, say };
}

function RemoveWish({
  item,
  scope,
  change,
  busy,
  shortcut = false,
}: {
  item: WishState["items"][number];
  scope: string;
  busy: boolean;
  shortcut?: boolean;
  change: ReturnType<typeof useChange>["change"];
}) {
  const [confirmed, confirmItem] = useState<string | null>(null);
  const focus = useRef<HTMLButtonElement>(null);
  const changed = useRef(false);
  function toggle(version: string | null) {
    changed.current = true;
    confirmItem(version);
  }
  useEffect(() => {
    if (changed.current) focus.current?.focus();
    changed.current = false;
  }, [confirmed]);
  if (confirmed === item.version)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span>Remove {item.label}?</span>
        <button
          className="nf-btn nf-btn-outline"
          type="button"
          disabled={busy}
          onClick={() =>
            change(
              { action: "remove", scope, key: item.key, version: item.version },
              "Wish removed.",
            )
          }
        >
          Confirm removal
        </button>
        <button
          ref={focus}
          className="min-h-11 px-2"
          type="button"
          disabled={busy}
          onClick={() => toggle(null)}
        >
          Keep
        </button>
      </div>
    );
  return (
    <button
      type="button"
      disabled={busy}
      ref={focus}
      aria-label={shortcut ? undefined : `Remove ${item.label}`}
      aria-pressed={shortcut ? true : undefined}
      className={shortcut ? "nf-btn nf-btn-outline w-full text-mint" : undefined}
      onClick={() => toggle(item.version)}
    >
      {shortcut && (
        <>
          <BookmarkCheck aria-hidden />
          On wishlist ·{" "}
        </>
      )}
      Remove
    </button>
  );
}

type Shortcut =
  | { roster: string }
  | { collection: string }
  | { offer: string; pull: string }
  | { partner: string; pull: string };
export function WishShortcut(props: Shortcut) {
  const me = useMemberSession();
  return me ? (
    <MemberShortcut key={me.participantId + me.expiresAt + JSON.stringify(props)} {...props} />
  ) : null;
}
function shortcutLabel(props: Shortcut, label: string) {
  if ("pull" in props) return `Save this print · ${label}`;
  if ("collection" in props) return `Follow ${label}`;
  return "Add to wishlist";
}
function shortcutScope(state: WishState | null | undefined) {
  return state?.live && !state.pending ? state.scope : null;
}
function MemberShortcut(props: Shortcut) {
  const wishes = useWishlist(true);
  const scope = shortcutScope(wishes.state);
  const { change, busy, message } = useChange(wishes);
  const result = useQuery({
    queryKey: ["wishlist", wishes.id, scope, props],
    enabled: Boolean(scope),
    refetchInterval: 45000,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      if (!scope) return null;
      if (!("roster" in props)) return loadShortcut(wishes, scope, props, signal);
      const page = await wishes.request(
        {
          action: "search",
          scope,
          mode: "card",
          text: "",
          ...props,
        },
        signal,
      );
      return page?.choices.length === 1 ? page.choices[0] : null;
    },
  });
  if (!scope || !wishes.state) return null;
  const row = result.isError ? null : result.data;
  const existing = row && "saved" in row && row.saved;
  const saved = wishes.state.items.find((i) =>
    "roster" in props ? i.roster === props.roster : existing && i.key === row.key,
  );
  const choice = existing ? null : row;
  if (!choice && !saved && !message) return null;
  return (
    <div className="mt-2 text-body">
      {wishes.state.joined && choice && <p>{disclosure}</p>}
      {saved ? (
        <RemoveWish item={saved} {...{ busy, scope, change }} shortcut />
      ) : (
        choice &&
        (wishes.state.items.length === 8 ? (
          <p>{full}</p>
        ) : (
          <button
            type="button"
            className="nf-btn nf-btn-outline w-full"
            disabled={busy}
            onClick={() =>
              change({ action: "add", scope, key: choice.key }, `${choice.label} saved.`)
            }
          >
            <Bookmark aria-hidden className="text-violet" />
            {shortcutLabel(props, choice.label)}
          </button>
        ))
      )}
      <p role="status">{message}</p>
      {!("partner" in props) && message.endsWith("saved.") && !wishes.state.joined && (
        <p>
          {privacy}{" "}
          <Link to="/players/trade" search={{ wishlist: 1 }} className="nf-btn nf-btn-outline">
            Find trades
          </Link>
        </p>
      )}
    </div>
  );
}
type Page = "home" | "add" | "card" | "set" | "settings";
type Props = MatchProps & { w: Wishes; close: () => void; focus?: string; clearFocus?: () => void };
export function Wishlist({ w: wishes, close, ...match }: Props) {
  const [page, set] = useState<Page>("home");
  const [selected, select] = useState<string | null>(null);
  const inner = useBackStep("wishPicker", () => set("add"));
  const outer = useBackStep("wishPage", () => {
    select(null);
    set("home");
  });
  const { message, change, busy, say } = useChange(wishes);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
  }, [page, selected]);
  const back = selected
    ? outer.back
    : page === "home"
      ? close
      : page === "card" || page === "set"
        ? inner.back
        : outer.back;
  function go(next: Page) {
    say("");
    if (next === "card" || next === "set") inner.take();
    else if (page === "home") outer.take();
    set(next);
  }
  const state = wishes.state;
  const scope = state?.scope;
  function save(label: string, key?: string) {
    if (scope)
      change(
        key ? { action: "add", scope, key } : { action: "surprise", scope },
        `${label} saved.`,
        () => {
          if (page === "add") outer.back();
          else inner.back();
        },
      );
  }
  return (
    <Drawer
      open
      shouldScaleBackground={false}
      onOpenChange={(open) => {
        if (!open) back();
      }}
    >
      <DrawerContent className="nf-wishes">
        <div className="flex items-center gap-2 p-3">
          {page !== "home" && (
            <button aria-label="Back" onClick={back}>
              <ArrowLeft />
            </button>
          )}
          <DrawerTitle tabIndex={-1} ref={title} className="nf-title grow">
            Wishlist
          </DrawerTitle>
          {page === "home" && !selected && state && (
            <button aria-label="Wishlist settings" onClick={() => go("settings")}>
              <Settings />
            </button>
          )}
          <button aria-label="Close" onClick={back}>
            <X />
          </button>
        </div>
        <DrawerDescription className="sr-only">
          Manage the prints you’re looking for and choose who can see a match.
        </DrawerDescription>
        <div
          key={selected ?? page}
          className="overflow-y-auto overscroll-contain px-4 pb-[calc(2rem+env(safe-area-inset-bottom))]"
        >
          <p role="status" className="text-mint">
            {message}
          </p>
          {!wishes.online ? (
            <p>Connect to check matches</p>
          ) : wishes.failed ? (
            <p>
              {retry} <button onClick={() => wishes.retry()}>Try again</button>
            </p>
          ) : !state ? (
            <p role="status">
              {wishes.loading ? "Checking your wishlist…" : "Wishlist unavailable"}
            </p>
          ) : selected ? (
            <Opportunity
              w={wishes}
              scope={state.scope}
              {...match}
              token={selected}
              back={outer.back}
            />
          ) : state.pending && page !== "settings" ? (
            <p>Finish your pack to check your wishlist.</p>
          ) : page === "home" ? (
            <Home
              {...{
                state,
                w: wishes,
                busy,
                change,
                go,
                match,
                select: (key) => {
                  outer.take();
                  select(key);
                },
              }}
            />
          ) : page === "settings" ? (
            <SettingsPage {...{ state, busy, change, back }} />
          ) : (
            <AddPage {...{ page, state, busy, go, w: wishes, save, message }} />
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
function AddPage({
  page,
  state,
  busy,
  go,
  w: wishes,
  save,
  message,
}: {
  page: "add" | "card" | "set";
  state: WishState;
  busy: boolean;
  w: Wishes;
  go: (next: Page) => void;
  save: (label: string, key?: string) => void;
  message: string;
}) {
  return state.items.length === 8 ? (
    <p>{full}</p>
  ) : (
    <>
      <p className="mb-3">{state.joined ? disclosure : privacy}</p>
      {message.endsWith("saved.") && state.available && !state.joined && (
        <button className="text-violet font-bold" onClick={() => go("settings")}>
          Find trades
        </button>
      )}
      {page === "add" ? (
        <>
          <LineButton title="Find a card" icon={<Search />} onClick={() => go("card")} />
          <LineButton
            title="Choose a set"
            detail="We’ll keep looking as you collect. Remove this wish anytime."
            icon={<Layers />}
            onClick={() => go("set")}
          />
          {!state.items.some((i) => i.kind === "broad") && (
            <LineButton
              title={surprise}
              disabled={busy}
              icon={<Bookmark />}
              onClick={() => save(surprise)}
            />
          )}
        </>
      ) : (
        <Picker mode={page} w={wishes} scope={state.scope} save={save} busy={busy} />
      )}
    </>
  );
}
function Picker({
  mode,
  w: wishes,
  scope,
  save,
  busy,
}: {
  mode: "card" | "set";
  w: Wishes;
  scope: string;
  save: (label: string, key: string) => void;
  busy: boolean;
}) {
  const [text, set] = useState("");
  const [cursor, next] = useState<string>();
  const result = useQuery({
    queryKey: ["wishlist", wishes.id, scope, mode, text, cursor],
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      await new Promise((resolve) => setTimeout(resolve, 220));
      return wishes.request({ action: "search", scope, mode, text, cursor }, signal);
    },
  });
  const page = result.data;
  return (
    <>
      <label className="block">
        {mode === "card" ? "Find a card" : "Choose a set"}
        <input
          type="search"
          maxLength={80}
          className="my-3 w-full rounded-lg border p-3 text-base"
          value={text}
          onChange={(e) => {
            next(() => undefined);
            set(e.target.value);
          }}
        />
      </label>
      {result.isPending ? (
        <p role="status">Searching…</p>
      ) : !page || result.isError ? (
        <button onClick={() => result.refetch()}>Try again</button>
      ) : (
        <>
          {!page.choices.length && <p>Can’t find the print? Try a set.</p>}
          <ul>
            {page.choices.map((c) => (
              <li key={c.key}>
                <LineButton
                  disabled={busy}
                  icon={
                    mode === "card" ? (
                      <span className="block h-10 w-7">
                        <SealedBack />
                      </span>
                    ) : (
                      <Layers />
                    )
                  }
                  title={mode === "card" ? c.label : `Any ${c.label} I’m missing`}
                  end={<Bookmark className="text-violet" />}
                  onClick={() => save(c.label, c.key)}
                />
              </li>
            ))}
          </ul>
          {page.cursor && <button onClick={() => next(page.cursor ?? undefined)}>Show more</button>}
        </>
      )}
    </>
  );
}

type HomeProps = {
  state: WishState;
  w: Wishes;
  busy: boolean;
  change: ReturnType<typeof useChange>["change"];
  go: (page: Page) => void;
  match: MatchProps & { focus?: string; clearFocus?: () => void };
  select: (key: string) => void;
};

function FilteredMatches({
  state,
  w: wishes,
  match,
  select,
  wish,
  checkWish,
}: Pick<HomeProps, "state" | "w" | "match" | "select"> & {
  wish?: WishState["items"][number];
  checkWish: () => void;
}) {
  return (
    <div id="wishlist-leads">
      {(wish || match.focus) && (
        <button
          onClick={() => {
            match.clearFocus?.();
            checkWish();
          }}
        >
          All matches · Showing {wish?.label ?? "pack interest"}
        </button>
      )}
      <Matches
        key={wish ? `wish:${wish.key}` : `receipt:${match.focus ?? "all"}`}
        select={select}
        w={wishes}
        scope={state.scope}
        {...match}
        focus={wish ? undefined : match.focus}
        wish={wish?.key}
      />
    </div>
  );
}

function Home({ state, w: wishes, busy, change, go, match, select }: HomeProps) {
  const [filtered, filter] = useState<string>();
  const wish = state.items.find((i) => i.key === filtered);
  function checkWish(key?: string) {
    filter(key);
    document.getElementById("wishlist-leads")?.scrollIntoView({ block: "start" });
  }
  return (
    <>
      {!state.live && <p>Matching paused. You can still remove wishes or turn off matching.</p>}
      {state.available && state.joined && (
        <FilteredMatches {...{ state, w: wishes, match, select, wish, checkWish }} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3>My wishlist · {state.items.length} of 8</h3>
        {state.live && state.items.length < 8 && (
          <button className="nf-btn" onClick={() => go("add")}>
            {state.items.length ? "Add" : "Add cards"}
          </button>
        )}
      </div>
      {state.items.length === 8 && <p>{full}</p>}
      {!state.items.length && (
        <div className="flex items-center gap-3 py-4">
          <MascotPose pose="cards" />
          <p>Save the cards you’re looking for.</p>
        </div>
      )}
      <ul>
        {state.items.map((i) => (
          <li
            className="flex flex-wrap items-center justify-between gap-2 border-b border-current/15 py-3"
            key={i.key}
          >
            <span className="min-w-0 flex-[1_1_10rem]">
              {i.label}
              <small className="block">
                {i.kind === "exact"
                  ? "Specific print"
                  : i.kind === "set"
                    ? "Set · Keeps looking"
                    : "Surprise me · Keeps looking"}
              </small>
              {state.available && state.joined && (
                <button
                  className="text-mint underline"
                  aria-label={`Check matches for ${i.label}`}
                  onClick={() => checkWish(i.key)}
                >
                  Check matches
                </button>
              )}
            </span>
            <RemoveWish item={i} {...{ busy, change }} scope={state.scope} />
          </li>
        ))}
      </ul>
      <p className="my-3">
        {state.joined ? (state.available ? disclosure : "Matching paused") : privacy}
      </p>
      {(state.joined || state.available) && (
        <button className="nf-btn nf-btn-outline w-full" onClick={() => go("settings")}>
          {state.joined ? "Matching settings" : "Find trades"}
        </button>
      )}
    </>
  );
}

function SettingsPage({
  state,
  busy,
  change,
  back,
}: {
  state: WishState;
  busy: boolean;
  change: ReturnType<typeof useChange>["change"];
  back: () => void;
}) {
  return (
    <>
      <h3>Find trades</h3>
      <p>
        Matching collectors can see your name and a card you want or can spare. A set match can show
        which set that card belongs to. A match means the recipient is missing that print. Other
        wishes stay private. No offer is sent.
      </p>
      {!state.joined && <p>You can help with spares even with an empty list.</p>}
      {(state.joined || state.available) && (
        <button
          disabled={busy}
          className="nf-btn mt-4 w-full"
          onClick={() =>
            change(
              { action: state.joined ? "private" : "join", scope: state.scope },
              state.joined ? "Matching off" : "Matching on",
              back,
            )
          }
        >
          {state.joined ? "Turn off matching" : "Turn on matching"}
        </button>
      )}
      {!state.joined && (
        <button className="w-full" onClick={back}>
          Keep private
        </button>
      )}
      <h3 className="mt-5">Device alerts</h3>
      <p>
        At most once a day. The lock screen would say “A card on your wishlist may be available.”
      </p>
      <button role="switch" aria-checked={false} disabled>
        Off · Device alerts unavailable
      </button>
    </>
  );
}
