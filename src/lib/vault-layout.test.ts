// The vault's per-device layout: how a stored order meets the shelves on screen, moves at the ends,
// and the hook's hydration and refused storage.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  keepAbsent,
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
  view: "binder" as const,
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

describe("keepAbsent", () => {
  it.each([
    [
      "puts a new order into the slots its shelves had",
      ["a", "b", "c", "d"],
      ["d", "b"],
      ["a", "d", "c", "b"],
    ],
    ["adds one that was never stored at the end", ["a", "b"], ["b", "new", "a"], ["b", "new", "a"]],
    ["has nothing to keep the first time", [], ["b", "a"], ["b", "a"]],
    ["never writes a shelf twice", ["a", "a", "b"], ["b", "a"], ["b", "a"]],
  ])("%s", (_, stored, next, expected) => {
    // prettier-ignore
    expect(keepAbsent(stored, next)).toEqual(expected);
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
    // A new section appends rather than guessing a neighbourhood; moving it is one tap.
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
    // Opening a shelf says nothing about order; saving one would freeze an arrangement never made.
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

  it("keeps the slot of a shelf that is not on the screen while another is moved", () => {
    // Four arranged by hand, two of them away: their last card traded, or their read failed.
    const [a, b, c, d] = ["a", "b", "c", "d"].map(secretSectionId) as [string, string, string, string]; // prettier-ignore
    store({ order: [a, b, c, d], collapsed: [] });
    const { result, rerender } = renderHook(({ here }) => useVaultLayout(here), {
      initialProps: { here: [b, d] },
    });
    act(() => result.current.move(d, -1));
    expect(result.current.order).toEqual([d, b]);
    expect(saved().order).toEqual([a, d, c, b]);
    rerender({ here: [a, b, c, d] });
    expect(result.current.order).toEqual([a, d, c, b]);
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
  const choices = ({ current: { sort, filter, view } }: ReturnType<typeof prefs>) => ({
    sort,
    filter,
    view,
  });
  const DEFAULTS = { sort: "name", filter: "all", view: "binder" };

  // prettier-ignore
  it.each([
    ["starts on the defaults, so the server and the first client render agree", null],
    // Every device that has ever arranged a shelf has one of these. A sort of
    // `undefined` would leave the grid in no order at all.
    ["loads a layout written before these fields existed", { order: [], collapsed: [ROSTER_SECTION] }],
    ["falls back to the default rather than trusting junk under the key", { order: [], collapsed: [], sort: "hottest", filter: 7, density: 9, view: "wall" }],
  ])("%s", (_, record) => {
    if (record) store(record);
    expect(choices(prefs())).toEqual(DEFAULTS);
  });

  it("remembers each choice on this device", () => {
    const result = prefs();
    act(() => result.current.setSort("newest"));
    act(() => result.current.setFilter("spares"));
    act(() => result.current.setView("gallery"));
    const chosen = { sort: "newest", filter: "spares", view: "gallery" };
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
    act(() => first.current.setView("compact"));
    expect(second.current.view).toBe("compact");
  });

  it("opens on the compact view for a phone that had chosen three across", () => {
    // `density` is what the view was called before there were four of them.
    store({ order: [], collapsed: [], density: 3 });
    expect(prefs().current.view).toBe("compact");
  });

  it("leaves an older build the row count it would have stored", () => {
    const result = prefs();
    act(() => result.current.setView("compact"));
    expect(saved().density).toBe(3);
    act(() => result.current.setView("gallery"));
    expect(saved().density).toBe(2);
  });

  it("never opens on the Showcase, which would be there in the place of today's pack", () => {
    store({ order: [], collapsed: [], view: "showcase" });
    expect(prefs().current.view).toBe("binder");
  });
});

describe("the default shelf order", () => {
  // Pins the merge: no stored order means the page's order. The order itself lives in the route and
  // is guarded by e2e/secrets.spec.ts.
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
