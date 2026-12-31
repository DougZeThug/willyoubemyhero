// How one device arranges the vault's sections: what order they sit in and which
// of them are rolled up.
//
// A preference, not data — it never leaves the phone it was set on. Stored like every
// device preference here; see device-store.ts.

import { useCallback, useMemo } from "react";
import { createDeviceStore } from "./device-store";
import { STORAGE_KEYS } from "./storage-keys";

/**
 * How the roster grid is ordered. `shuffle` is the odd one out and stays in the
 * list anyway: its SEED is deliberately not stored — a frozen shuffle is not a
 * shuffle — so a device that reloads on it gets a fresh deal, which is what the
 * control has always meant.
 */
export type VaultSort = "name" | "order" | "pick" | "rarity" | "newest" | "shuffle";

/** Which roster cards the grid draws. Single-choice: owned and missing are opposites. */
export type VaultFilter = "all" | "owned" | "missing" | "spares";

/**
 * How the vault is laid out. `binder` is two sleeves a row on a phone, `gallery` one big
 * print at a time, `compact` three small ones. The Showcase was a fourth: it is held up to
 * somebody and put away again, so it is a stage over the vault now and not a way to read it.
 */
export type VaultView = "binder" | "gallery" | "compact";

/** Cards per row on a phone. The older half of `view`: `setView` writes both. */
type VaultDensity = 2 | 3;

export type VaultLayout = {
  /** Section ids, in the order this device arranged them. Ids never seen are absent. */
  order: readonly string[];
  /** Ids that are rolled up. Closed rather than open — see the note on read(). */
  collapsed: readonly string[];
  sort: VaultSort;
  filter: VaultFilter;
  density: VaultDensity;
  view: VaultView;
};

/**
 * The sort list, in the order the sheet offers it, with the words on the buttons.
 *
 * Here rather than in the sheet so the ids the store coerces against and the ids
 * a person can actually pick are one list. Two lists is how a sort gets added to
 * the UI, stored, and then silently reset to Name on the next load.
 */
export const VAULT_SORTS: readonly { key: VaultSort; label: string }[] = [
  { key: "name", label: "Name" },
  { key: "order", label: "Order" },
  { key: "pick", label: "Pick" },
  { key: "rarity", label: "Rarity" },
  // The only sort that reads the collection rather than the roster row: it asks
  // when YOU first pulled the card, so a locked slot has no answer.
  { key: "newest", label: "Newest" },
  { key: "shuffle", label: "Shuffle" },
];

export const VAULT_FILTERS: readonly { key: VaultFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "owned", label: "Owned" },
  { key: "missing", label: "Missing" },
  { key: "spares", label: "Spares" },
];

export const VAULT_VIEWS: readonly { key: VaultView; label: string }[] = [
  { key: "binder", label: "Binder" },
  { key: "gallery", label: "Gallery" },
  { key: "compact", label: "Compact" },
];

const VIEWS = VAULT_VIEWS.map((v) => v.key);
const SORTS: readonly VaultSort[] = VAULT_SORTS.map((s) => s.key);
const FILTERS: readonly VaultFilter[] = VAULT_FILTERS.map((f) => f.key);

const EMPTY: VaultLayout = {
  order: [],
  collapsed: [],
  sort: "name",
  filter: "all",
  density: 2,
  view: "binder",
};

/** The roster grid's section id. Stored, so it is add-only like a collection id. */
export const ROSTER_SECTION = "roster";

/** The pinned shelf. Only present once this device has favourited something. */
export const FAVOURITES_SECTION = "favourites";

/**
 * The trophy shelf. Only present once this device's owner has finished a set.
 *
 * Absent rather than empty, like `favourites`: a shelf that says "nothing yet"
 * is a running reminder of something you have not done, and the vault's whole
 * posture is to show what you have.
 */
export const TROPHIES_SECTION = "trophies";

/**
 * A secret set's section id. Prefixed so it can never collide with `roster`, and
 * the unsorted pile gets the empty suffix rather than a word — `null` is not a
 * collection id and must not start looking like one.
 *
 * `null` and `""` deliberately land on the same id. They are the same pile:
 * groupBySecretCollection folds an empty-string collection into the unsorted
 * one, because the column is unconstrained text and "" has never meant anything
 * different from NULL. That fold is what keeps this from being a collision.
 */
export function secretSectionId(collection: string | null): string {
  return `secret:${collection ?? ""}`;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/**
 * Anything unrecognised falls back to the default, which is the same call
 * `strings` makes above and matters more here: these three fields did not exist
 * before the sort sheet, so every layout stored by an older build is missing all
 * of them, and a sort of `undefined` would leave the grid in no order at all.
 */
function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/**
 * Collapsed ids are stored, not open ones, so a set appearing for the first time
 * — somebody's first Pets pull — arrives open. Storing open ids would hide every
 * new shelf behind a tap nobody knows to make.
 */
const store = createDeviceStore<VaultLayout>({
  key: STORAGE_KEYS.vaultLayout,
  empty: EMPTY,
  parse: (raw) => {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return EMPTY;
    const { order, collapsed, sort, filter, density, view } = parsed as Record<string, unknown>;
    return {
      order: strings(order),
      collapsed: strings(collapsed),
      sort: oneOf(sort, SORTS, EMPTY.sort),
      filter: oneOf(filter, FILTERS, EMPTY.filter),
      density: density === 3 ? 3 : 2,
      // Stored before there were views: three across is what Compact is called now.
      view: oneOf(view, VIEWS, density === 3 ? "compact" : "binder"),
    };
  },
  serialize: JSON.stringify,
});

export const setVaultLayout = store.set;

/**
 * Merge the sections actually on screen with the order this device chose.
 *
 * Stored ids that no longer render are dropped, and sections the device has never
 * seen fall in behind in their default order. New sets landing at the end is the
 * predictable rule rather than the clever one: the alternative — restoring a new
 * set to its default neighbours — guesses at an intent the owner never expressed,
 * and moving it takes one tap.
 */
export function orderSections(present: readonly string[], stored: readonly string[]): string[] {
  const here = new Set(present);
  const taken = new Set<string>();
  const out: string[] = [];
  for (const id of stored) {
    if (here.has(id) && !taken.has(id)) {
      out.push(id);
      taken.add(id);
    }
  }
  for (const id of present) {
    if (!taken.has(id)) {
      out.push(id);
      taken.add(id);
    }
  }
  return out;
}

/** One step up (-1) or down (+1). Clamped: an end-of-list move is a no-op, not a wrap. */
export function moveSection(order: readonly string[], id: string, delta: number): string[] {
  const from = order.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= order.length) return [...order];
  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

/**
 * A new order for what is on the screen, laid back into everything stored.
 *
 * A shelf can be away for a moment, because its last card was traded or its read failed, and
 * the order written used to be the visible one alone: the shelf came back at the bottom.
 * Ids that are not here keep the slots they had, and the others fill the rest in their new order.
 */
export function keepAbsent(stored: readonly string[], next: readonly string[]): string[] {
  const here = new Set(next);
  const queue = [...next];
  const out = stored.map((id) => (here.has(id) ? (queue.shift() ?? id) : id));
  return [...new Set([...out, ...queue])];
}

/**
 * The vault's layout, reactive.
 *
 * Starts at the default so the server and the first client render agree, then
 * reads storage in an effect — the same hydration dance every other preference in
 * this app does, and for the same reason: SSR has no localStorage and a
 * mismatched first paint is the bug use-photo-urls.ts is written around. The page
 * already settles once when the collection reconciles; this settles with it.
 */
export function useVaultLayout(present: readonly string[]) {
  const layout = store.useValue();

  const order = useMemo(() => orderSections(present, layout.order), [present, layout.order]);
  const collapsed = useMemo(() => new Set(layout.collapsed), [layout.collapsed]);

  const toggle = useCallback((id: string) => {
    // BOTH halves off the stored value. Deciding from the render's snapshot and
    // writing from the module value is how a shelf another tab just collapsed
    // gets its id written twice, or a toggle turns into a no-op.
    const next = store.get().collapsed.includes(id)
      ? store.get().collapsed.filter((x) => x !== id)
      : [...store.get().collapsed, id];
    // The stored value and not the render's `layout`, throughout these setters. The
    // record now carries the reading preferences as well as the arrangement,
    // and two hooks write it — so a setter spreading the snapshot it was
    // rendered with can silently undo a write that landed after that render.
    // The module value is the last thing actually written, which is the only
    // thing a merge should be built on.
    //
    // Keeps the STORED order rather than the merged one: opening a shelf is
    // not a statement about where it sits, and pinning the order here would
    // freeze a layout the owner never arranged.
    setVaultLayout({ ...store.get(), collapsed: next });
  }, []);

  const move = useCallback(
    (id: string, delta: number) => {
      // The merged order, so the first move pins everything currently on screen
      // instead of writing a one-item list the merge would scatter next time.
      const now = store.get();
      setVaultLayout({ ...now, order: keepAbsent(now.order, moveSection(order, id, delta)) });
    },
    [order],
  );

  /** What its owner put first, whether or not it is here yet. */
  const first = layout.order[0] ?? null;
  return { order, first, collapsed, toggle, move };
}

/**
 * How the binder READS — sort, filter, view — without the arrangement.
 *
 * Its own hook because of where the two are needed. The arrangement needs the
 * list of sections on screen, and that list is only known after the grid has
 * been built; the sort is what BUILDS the grid. One hook taking `present` could
 * only ever be called after the thing it has to come before. Both read the same
 * record, the same module value and the same event, so they cannot disagree.
 */
export function useVaultPrefs() {
  const layout = store.useValue();

  // One setter per field rather than a general `patch`, so a caller cannot write
  // a layout it did not mean to — the order and the collapsed list are the two
  // things on this record that are expensive to lose, and neither is this hook's
  // to touch.
  const setSort = useCallback((sort: VaultSort) => setVaultLayout({ ...store.get(), sort }), []);
  const setFilter = useCallback(
    (filter: VaultFilter) => setVaultLayout({ ...store.get(), filter }),
    [],
  );
  // `density` is written along with it, so a phone that goes back to an older build
  // finds the binder the way it left it rather than reset.
  const setView = useCallback(
    (view: VaultView) =>
      setVaultLayout({ ...store.get(), view, density: view === "compact" ? 3 : 2 }),
    [],
  );

  return {
    sort: layout.sort,
    filter: layout.filter,
    view: layout.view,
    setSort,
    setFilter,
    setView,
  };
}
