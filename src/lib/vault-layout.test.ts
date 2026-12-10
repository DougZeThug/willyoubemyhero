// The vault's per-device layout.
//
// Two pure functions carry almost all of the behaviour worth pinning: which
// order the shelves come out in once a stored arrangement meets whatever is
// actually on screen, and that a move at either end of the list stays put. The
// hook is tested for the hydration dance and for the one failure mode that would
// otherwise render the whole feature dead — a browser that refuses to store.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  moveSection,
  orderSections,
  ROSTER_SECTION,
  secretSectionId,
  FAVOURITES_SECTION,
  setVaultLayout,
  TROPHIES_SECTION,
  useVaultLayout,
  useVaultPrefs,
} from "./vault-layout";

const KEY = "wwbh:vault-layout";

/** The defaults every stored record now carries, so a test can vary one field. */
const EMPTY_LAYOUT = {
  order: [] as string[],
  collapsed: [] as string[],
  sort: "name" as const,
  filter: "all" as const,
  density: 2 as const,
};

const CORNHOLE = secretSectionId("cornhole");

const saved = () => JSON.parse(window.localStorage.getItem(KEY) ?? "null");
const store = (record: unknown) => window.localStorage.setItem(KEY, JSON.stringify(record));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("section ids", () => {
  it("keeps the roster clear of every set, and never renders a null collection as a word", () => {
    // Both are stored, so a collision would silently hand one shelf's position
    // and open state to the other.
    const ids = [ROSTER_SECTION, secretSectionId(null), CORNHOLE];
    expect(new Set(ids).size).toBe(ids.length);
    // "unsorted" as a suffix would be one migration away from being a real
    // collection id, and then the two would mean the same shelf.
    expect(secretSectionId(null)).toBe("secret:");
  });
});

describe("orderSections", () => {
  // prettier-ignore
  it.each([
    ["uses the default order until the device says otherwise", ["a", "b", "c"], [], ["a", "b", "c"]],
    ["follows a stored arrangement", ["a", "b", "c"], ["c", "a", "b"], ["c", "a", "b"]],
    // A set you owned on your old phone but not this one. Left in, it would hold
    // a gap in the list that nothing ever fills.
    ["drops a stored id that is no longer on screen", ["a", "c"], ["c", "b", "a"], ["c", "a"]],
    // Somebody's first Pets pull, on a device that arranged everything else. It
    // appends rather than guessing at a default neighbourhood the owner never
    // asked for, and moving it is one tap.
    ["puts a section this device has never seen at the end", ["a", "b", "new"], ["b", "a"], ["b", "a", "new"]],
    // Nothing writes one, but the value is JSON from disk and another tab, an
    // older build or a hand edit can put anything under that key.
    ["survives a stored list that repeats itself", ["a", "b"], ["b", "b", "a", "b"], ["b", "a"]],
  ])("%s", (_, present, stored, expected) => {
    expect(orderSections(present, stored)).toEqual(expected);
  });
});

describe("moveSection", () => {
  // prettier-ignore
  it.each([
    ["moves one step up", "b", -1, ["b", "a", "c"]],
    ["moves one step down", "b", 1, ["a", "c", "b"]],
    // A wrap would send the shelf you are dragging upward to the very bottom,
    // which reads as the app losing it.
    ["stops at the top rather than wrapping", "a", -1, ["a", "b", "c"]],
    ["stops at the bottom rather than wrapping", "c", 1, ["a", "b", "c"]],
    ["ignores an id that is not in the list", "ghost", 1, ["a", "b", "c"]],
  ] as const)("%s, and leaves the input alone", (_, id, step, expected) => {
    const order = ["a", "b", "c"];
    expect(moveSection(order, id, step)).toEqual(expected);
    expect(order).toEqual(["a", "b", "c"]);
  });
});

describe("useVaultLayout", () => {
  const present = [ROSTER_SECTION, CORNHOLE];
  const layout = () => renderHook(() => useVaultLayout(present)).result;

  it("starts at the default and only then reads the device", () => {
    // The server has no localStorage. Reading during render would hand the client
    // a different first paint than the one it hydrates against.
    store({ order: [CORNHOLE, ROSTER_SECTION], collapsed: [] });
    expect(layout().current.order).toEqual([CORNHOLE, ROSTER_SECTION]);
  });

  it("shrugs off junk under its key, with every shelf open", () => {
    window.localStorage.setItem(KEY, "not json");
    const result = layout();
    expect(result.current.order).toEqual(present);
    expect(result.current.collapsed.size).toBe(0);
  });

  it("opens every shelf nobody has closed, and remembers one rolled up and back down", () => {
    const result = layout();
    expect(result.current.collapsed.size).toBe(0);
    act(() => result.current.toggle(ROSTER_SECTION));
    expect(result.current.collapsed.has(ROSTER_SECTION)).toBe(true);
    expect(saved().collapsed).toEqual([ROSTER_SECTION]);
    // Opening a shelf says nothing about where it should sit. Writing an order
    // here would freeze an arrangement the owner never made, and a set arriving
    // later would be stuck behind it.
    expect(saved().order).toEqual([]);

    act(() => result.current.toggle(ROSTER_SECTION));
    expect(result.current.collapsed.has(ROSTER_SECTION)).toBe(false);
    expect(saved().collapsed).toEqual([]);
  });

  it("writes the whole visible arrangement on the first move", () => {
    // Not just the id that moved: a one-item stored list would let the merge
    // scatter everything around it next time.
    const result = layout();
    act(() => result.current.move(CORNHOLE, -1));
    expect(saved().order).toEqual([CORNHOLE, ROSTER_SECTION]);
    expect(result.current.order).toEqual(saved().order);
  });

  it("still rearranges when the browser refuses to store", () => {
    // Private mode with storage blocked. The preference is lost on reload, which
    // is the honest cost; a page that ignored the buttons entirely is not.
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    const result = layout();
    act(() => result.current.move(CORNHOLE, -1));
    expect(result.current.order).toEqual([CORNHOLE, ROSTER_SECTION]);
    act(() => result.current.toggle(ROSTER_SECTION));
    expect(result.current.collapsed.has(ROSTER_SECTION)).toBe(true);
  });

  it("follows the same page rearranged in another tab", () => {
    const result = layout();
    act(() => {
      store({ order: [CORNHOLE, ROSTER_SECTION], collapsed: [] });
      window.dispatchEvent(new StorageEvent("storage", { key: KEY }));
    });
    expect(result.current.order).toEqual([CORNHOLE, ROSTER_SECTION]);
  });

  it("shares one arrangement between two mounted views", () => {
    const [first, second] = [layout(), layout()];
    act(() => first.current.move(CORNHOLE, -1));
    expect(second.current.order).toEqual([CORNHOLE, ROSTER_SECTION]);
  });

  it("hands a caller a fresh set rather than one it can mutate into the store", () => {
    const result = layout();
    act(() => setVaultLayout({ ...EMPTY_LAYOUT, collapsed: [ROSTER_SECTION] }));
    result.current.collapsed.delete(ROSTER_SECTION);
    expect(saved().collapsed).toEqual([ROSTER_SECTION]);
  });
});

describe("useVaultPrefs", () => {
  const prefs = () => renderHook(() => useVaultPrefs()).result;
  const choices = ({ current: { sort, filter, density } }: ReturnType<typeof prefs>) => ({
    sort,
    filter,
    density,
  });
  const DEFAULTS = { sort: "name", filter: "all", density: 2 };

  // prettier-ignore
  it.each([
    ["starts on the defaults, so the server and the first client render agree", null],
    // Every device that has ever arranged a shelf has one of these. A sort of
    // `undefined` would leave the grid in no order at all.
    ["loads a layout written before these fields existed", { order: [], collapsed: [ROSTER_SECTION] }],
    ["falls back to the default rather than trusting junk under the key", { order: [], collapsed: [], sort: "hottest", filter: 7, density: 9 }],
  ])("%s", (_, record) => {
    if (record) store(record);
    expect(choices(prefs())).toEqual(DEFAULTS);
  });

  it("remembers each choice on this device", () => {
    const result = prefs();
    act(() => result.current.setSort("newest"));
    act(() => result.current.setFilter("spares"));
    act(() => result.current.setDensity(3));
    const chosen = { sort: "newest", filter: "spares", density: 3 };
    expect(choices(result)).toEqual(chosen);
    expect(saved()).toMatchObject(chosen);
  });

  it("does not scatter the arrangement when a reading choice changes", () => {
    // The two hooks write the same record. A setter that dropped the order would
    // undo a rearrange the moment somebody changed the sort.
    const reading = prefs();
    const { result: arranged } = renderHook(() => useVaultLayout([CORNHOLE, ROSTER_SECTION]));
    act(() => arranged.current.move(ROSTER_SECTION, -1));
    act(() => reading.current.setSort("rarity"));
    expect(arranged.current.order).toEqual([ROSTER_SECTION, CORNHOLE]);
    expect(saved().order).toEqual([ROSTER_SECTION, CORNHOLE]);
  });

  it("carries a choice across to another view of the same vault", () => {
    const [first, second] = [prefs(), prefs()];
    act(() => first.current.setDensity(3));
    expect(second.current.density).toBe(3);
  });
});

describe("the default shelf order", () => {
  // What this pins is the MERGE, not the route: that a device with no stored
  // arrangement gets the sections in exactly the order the page presented them,
  // trophy case and all. The order itself is a product decision — the Complete
  // shelf above the sets it is the answer to (§13), the roster last because it
  // is the one shelf everybody knows by heart — and it lives in the route,
  // where e2e/secrets.spec.ts is what actually catches it moving.
  const present = [
    FAVOURITES_SECTION,
    TROPHIES_SECTION,
    secretSectionId("pets"),
    CORNHOLE,
    ROSTER_SECTION,
  ];

  it("puts Complete above the set shelves and the roster last", () => {
    expect(orderSections(present, [])).toEqual(present);
  });

  it("still lets a device that has arranged its own shelves win", () => {
    // The default is where a shelf STARTS, never where it is held.
    const mine = [ROSTER_SECTION, TROPHIES_SECTION];
    expect(orderSections(present, mine).slice(0, 2)).toEqual(mine);
  });
});
