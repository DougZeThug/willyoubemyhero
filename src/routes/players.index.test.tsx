// The vault's one exception to silence: a single mystery tile ending an open set, never two, never
// a number, never on a finished set. Two of those rules live at the render site.
import { find } from "@/test/dom";
import { finishSheetExit } from "@/test/sheet";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import PlayersPage from "./players.index";
import { rosterFavouriteId, setVaultFavourites } from "@/lib/vault-favourites";
import { markVaultSeen } from "@/lib/vault-last-seen";
import { setVaultLayout, type VaultFilter } from "@/lib/vault-layout";
import { engine, loadIntroFilm, resetIntroductions } from "@/test/introductions";
import { setMatchMedia } from "@/test/setup";
import { showcaseOwner } from "@/lib/showcase";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { EVENT_ID, makeBundle, makeParticipant, resetFixtureIds } from "@/test/fixtures";

/** The fronts handed to a full-size HoloCard, which stays the real one. */
const heroFronts = vi.hoisted(() => [] as unknown[]);
vi.mock("@/components/holo-card", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/holo-card")>();
  const HoloCard = (props: ComponentProps<typeof actual.HoloCard>) => {
    if (props.tilt === "hero") heroFronts.push(props.frontUrl);
    return <actual.HoloCard {...props} />;
  };
  return { ...actual, HoloCard };
});

vi.mock("@/lib/intro-films", () => import("@/test/introductions"));

const toast = vi.hoisted(() => vi.fn());
const navigate = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast }));

const useEventBundle = vi.fn();
const useCollectionTrophies = vi.fn();
const useMySecrets = vi.fn();
const useMemberSession = vi.fn();
const useMyCollection = vi.fn();
const useMilestoneClaim = vi.fn();

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    Link: (props: {
      to: string;
      children: ReactNode;
      className?: string;
      state?: { binder?: readonly string[] };
      "aria-label"?: string;
    }) => (
      <a
        href={props.to}
        className={props.className}
        data-binder={props.state?.binder?.join()}
        aria-label={props["aria-label"]}
      >
        {props.children}
      </a>
    ),
    useNavigate: () => navigate,
  };
});

vi.mock("@/hooks/use-quiet-stage", () => import("@/test/quiet-stage"));
const stepTaken = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-back-step", async () => {
  const fake = await import("@/test/back-step");
  const useBackStep: typeof fake.useBackStep = (...args) => {
    const step = fake.useBackStep(...args);
    return { ...step, take: () => (stepTaken(), step.take()) };
  };
  return { useBackStep };
});
vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useServerFn: (fn: unknown) => fn };
});

// The set list is the one direct react-query call; it resolves empty and falls back to shipped
// labels.
vi.mock("@tanstack/react-query", () => ({ useQuery: vi.fn(() => ({ data: undefined })) }));

vi.mock("@/hooks/use-event-bundle", () => ({ useEventBundle: () => useEventBundle() }));

/** What the hook hands back once the bundle has settled. */
const settledBundle = (over: Record<string, unknown> = {}) => ({
  event: { id: EVENT_ID, name: "Draft Combine", year: 2026, active: true },
  bundle: makeBundle(),
  error: null,
  loading: false,
  failedTables: [] as string[],
  realtimeDegraded: false,
  refetch: vi.fn(() => Promise.resolve()),
  ...over,
});

vi.mock("@/hooks/use-photo-urls", () => ({
  useEventCardUrls: () => ({ data: undefined }),
  useEventCardBack: () => ({ data: undefined }),
}));

const actor = vi.hoisted(() => ({ current: "m:me" as string | null }));
const packProgress = vi.hoisted(() => ({ current: { state: "done", left: 0, now: 0 } }));
vi.mock("@/hooks/use-pack-progress", () => ({ usePackProgress: () => packProgress.current }));

vi.mock("@/hooks/use-account", () => ({ useAuthUser: () => ({ user: null, loading: false }) }));
vi.mock("@/hooks/use-daily-secret", () => ({
  useSecretActor: () => actor.current,
  useSecretStatus: () => ({ data: undefined }),
  useMySecrets: (...args: unknown[]) => useMySecrets(...args),
}));

vi.mock("@/hooks/use-collection-trophies", () => ({
  useCollectionTrophies: () => useCollectionTrophies(),
}));

vi.mock("@/hooks/use-card-pulls", () => ({ useCardPullCounts: () => ({ data: undefined }) }));
vi.mock("@/hooks/use-trade-badge", () => ({ useTradeBadge: () => 0 }));
vi.mock("@/hooks/use-streak", () => ({
  useStreakStatus: () => ({ data: null, isPending: false }),
}));
vi.mock("@/hooks/use-dust", () => ({ useDustBalance: () => ({ data: undefined }) }));
vi.mock("@/hooks/use-online", () => ({ useIsOnline: () => true }));
const acquired = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("@/hooks/use-recent-acquisitions", () => ({
  useRecentAcquisitions: () => ({ data: acquired.current }),
}));
vi.mock("@/hooks/use-milestone-claim", () => ({
  useMilestoneClaim: (...args: unknown[]) => useMilestoneClaim(...args),
}));
vi.mock("@/hooks/use-my-collection", () => ({
  useMyCollection: (...args: unknown[]) => useMyCollection(...args),
}));

// Partial, because both of these modules export helpers the page calls as well as
// the hook it reads.
vi.mock("@/lib/member-token", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useMemberSession: () => useMemberSession() };
});

vi.mock("lucide-react", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const stubs: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(actual)) {
    stubs[name] =
      typeof value === "function"
        ? (props: Record<string, unknown>) => <svg data-lucide-stub={name} {...props} />
        : value;
  }
  return stubs;
});

const ME = "p-me";

/** A card from the shipped Pets set; only what tells the two apart varies. */
const pet = (
  id: string,
  name: string,
  tier: string,
  firstPulledOn: string,
  ownerCount: number,
) => ({
  id,
  name,
  flavour: null,
  foil: "rosette",
  borderFx: "spin",
  collection: "pets",
  artUrl: null,
  backUrl: null,
  tier,
  firstPulledOn,
  count: 1,
  ownerCount,
});

/** Two cards from one shipped set, so the shelf is "Pets" rather than the pile. */
const PETS = [
  pet("sec-gary", "Gary The Grill", "rare", "2026-07-28", 2),
  pet("sec-gazebo", "The Gazebo", "common", "2026-07-27", 1),
];

/** The Pets shelf, found by its heading and read as a whole. */
function petsShelf() {
  const heading = screen.getByRole("heading", { level: 2, name: /pets/i });
  const shelf = heading.closest("section");
  if (!shelf) throw new Error("Pets shelf has no section around it");
  return shelf;
}

/** The cards themselves, not the shelf heading, or a shelf with no cards could still pass. */
const cardsOnShelf = () =>
  within(petsShelf()).getAllByRole("button", { name: /^(Gary The Grill|The Gazebo)/ });

beforeEach(() => {
  resetFixtureIds();
  useEventBundle.mockReturnValue(settledBundle());
  useMySecrets.mockReturnValue({ data: { cards: PETS, pulled: PETS.length } });
  useCollectionTrophies.mockReturnValue({ data: { trophies: [] } });
  useMemberSession.mockReturnValue({ participantId: ME });
  useMyCollection.mockReturnValue({
    collection: {},
    collectedCount: 0,
    ready: true,
    countKnown: true,
    recount: vi.fn(),
    markCollected: vi.fn(),
  });
  useMilestoneClaim.mockReturnValue({ milestoneReveal: null, claim: vi.fn(), claiming: false });
});

const named = (name: string, running_order = 1) =>
  makeParticipant({ running_order, participant: { id: `p-${name}`, name, nickname: null } });

describe("the vault's summary line", () => {
  // `ready` is the collection's flag and the roster is a second request, so the
  // line used to print a count over a bundle that simply had not answered.
  const roster = () => [makeParticipant(), makeParticipant()];

  it("never says nought for a collection it could not read all of", async () => {
    // Everything this person has is a special print, and that is the answer that is missing.
    useEventBundle.mockReturnValue(
      settledBundle({ bundle: makeBundle({ participants: roster() }) }),
    );
    const refetch = vi.fn();
    useMySecrets.mockReturnValue({ data: undefined, isLoading: true });
    const { rerender } = render(<PlayersPage />);
    expect(screen.queryByText(/\d+ owned/)).toBeNull();
    useMySecrets.mockReturnValue({ data: undefined, isError: true, refetch });
    rerender(<PlayersPage />);
    expect(screen.queryByText(/\d+ owned/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
    useMySecrets.mockReturnValue({ data: { cards: PETS, pulled: 2 } });
    rerender(<PlayersPage />);
    expect(screen.getByText("2 owned")).toBeInTheDocument();
  });

  it("holds a place over the roster for sets that are on their way, and nothing under it", () => {
    const held = () => screen.queryByTestId("shelf-waiting");
    useEventBundle.mockReturnValue(
      settledBundle({ bundle: makeBundle({ participants: roster() }) }),
    );
    useMySecrets.mockReturnValue({ data: undefined, isLoading: true });
    const { rerender } = render(<PlayersPage />);
    const roof = screen.getByRole("heading", { level: 2, name: "Roster" });
    expect(held()!.compareDocumentPosition(roof)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    useMySecrets.mockReturnValue({ data: { cards: PETS, pulled: 2 } });
    rerender(<PlayersPage />);
    expect(held()).toBeNull();
  });

  it("says nought to somebody who really has nothing", () => {
    useEventBundle.mockReturnValue(
      settledBundle({ bundle: makeBundle({ participants: roster() }) }),
    );
    useMySecrets.mockReturnValue({ data: { cards: [], pulled: 0 } });
    render(<PlayersPage />);
    expect(screen.queryByText(/[1-9]\d* owned/)).toBeNull();
    expect(screen.getByText("0 owned")).toBeInTheDocument();
  });

  it("counts what is held once the bundle has landed, every card alike", () => {
    useEventBundle.mockReturnValue(
      settledBundle({ bundle: makeBundle({ participants: roster() }) }),
    );
    render(<PlayersPage />);
    // Two secrets and no players. How many secrets there are is nobody's to say.
    expect(screen.getByText("2 owned")).toBeInTheDocument();
    // The roster's size is public, so its own shelf carries the fraction.
    const shelf = screen.getByRole("heading", { name: "Roster" }).closest("section");
    expect(within(shelf!).getByText("0 / 2")).toBeInTheDocument();
  });

  it.each([
    ["while the bundle is still loading", { bundle: undefined, loading: true }],
    ["when the whole bundle failed", { bundle: undefined, error: new Error("offline") }],
  ])("stays blank %s", (_, over) => {
    useEventBundle.mockReturnValue(settledBundle(over));
    render(<PlayersPage />);
    expect(screen.queryByText(/\d+ owned/)).toBeNull();
    expect(screen.queryByText(/\d+ \/ \d+/)).toBeNull();
  });

  it("reports a failed roster read without a zero count and allows a retry", async () => {
    const refetch = vi.fn().mockResolvedValue(null);
    useEventBundle.mockReturnValue(
      settledBundle({
        bundle: makeBundle({ participants: [], failed: ["event_participants"] }),
        failedTables: ["event_participants"],
        refetch,
      }),
    );
    render(<PlayersPage />);
    expect(screen.queryByText(/\d+ owned/)).toBeNull();
    expect(screen.queryByText(/\d+ \/ \d+/)).toBeNull();
    const shelf = screen.getByRole("heading", { name: "Roster" }).closest("section");
    if (!shelf) throw new Error("Roster shelf has no section");
    expect(within(shelf).getByText("Couldn't read the roster just now.")).toBeInTheDocument();
    expect(within(shelf).queryByText("No participants yet.")).not.toBeInTheDocument();
    expect(within(shelf).queryByText("0")).not.toBeInTheDocument();
    await userEvent.click(within(shelf).getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it.each([[[]], [["runs"]]])(
    "shows a genuinely empty roster when failed tables are %s",
    (failedTables) => {
      useEventBundle.mockReturnValue(
        settledBundle({
          bundle: makeBundle({ participants: [], failed: failedTables }),
          failedTables,
        }),
      );
      render(<PlayersPage />);
      const shelf = screen.getByRole("heading", { name: "Roster" }).closest("section");
      if (!shelf) throw new Error("Roster shelf has no section");
      expect(within(shelf).getByText("No participants yet.")).toBeInTheDocument();
    },
  );
});

describe("a sort", () => {
  it("moves the cards on a shelf and never the shelves, listed among the sets or not", () => {
    // Two sets the list does not name: hidden ones, or a list that has not come. They stand in
    // the order their first cards came in, whichever of them holds the newest card.
    const inSet = (id: string, name: string, day: string, collection: string) => ({
      ...pet(id, name, "common", day, 1),
      collection,
    });
    const cards = [
      inSet("a", "Zed", "2026-07-04", "retired-one"),
      inSet("b", "Moe", "2026-07-09", "retired-two"),
      inSet("c", "Abe", "2026-07-03", "retired-one"),
    ];
    useMySecrets.mockReturnValue({ data: { cards, pulled: 3 } });
    const by = (sort: "name" | "newest") => {
      const layout = {
        order: [],
        collapsed: [],
        filter: "all",
        density: 2,
        view: "binder",
      } as const;
      setVaultLayout({ ...layout, order: [], collapsed: [], sort });
      render(<PlayersPage />);
      const names = [...document.querySelectorAll(".nf-tile-name")].map((el) => el.textContent);
      cleanup();
      return names.slice(0, 3);
    };
    expect(by("newest")).toEqual(["Zed", "Abe", "Moe"]);
    expect(by("name")).toEqual(["Abe", "Zed", "Moe"]);
  });
});

describe("an owned card in a set", () => {
  const LONG = "Bartholomew Longfellow The Third Of Westminster";
  const tile = () =>
    screen.getByRole("button", { name: new RegExp(`^${LONG}`) }).closest(".nf-tile") as HTMLElement;
  const viewer = () => screen.queryByTestId("card-viewer");
  beforeEach(() => {
    window.localStorage.clear();
    useMySecrets.mockReturnValue({
      data: { cards: [{ ...PETS[0], name: LONG, count: 2 }], pulled: 1 },
    });
  });

  it.each([
    ["its name", () => tile().querySelector(".nf-tile-name")!],
    ["its art", () => tile().querySelector(".nf-sleeve")!],
    ["its rarity", () => tile().querySelector(".nf-tile-meta")!],
  ])("opens when %s is pressed", async (_, part) => {
    render(<PlayersPage />);
    await userEvent.click(part());
    expect(viewer()).toHaveAccessibleName(LONG);
  });

  it.each(["{Enter}", " "])("is one stop for a keyboard, and opens on '%s'", async (key) => {
    render(<PlayersPage />);
    // The card and its star, side by side and neither in the other.
    const stops = within(tile()).getAllByRole("button");
    expect(stops).toHaveLength(2);
    expect(stops[0]).not.toContainElement(stops[1]);
    expect(stops[0].querySelector("button, a, [tabindex]")).toBeNull();
    stops[0].focus();
    await userEvent.keyboard(key);
    expect(viewer()).toHaveAccessibleName(LONG);
  });

  it("is starred without being opened", async () => {
    render(<PlayersPage />);
    const star = within(tile()).getAllByRole("button")[1];
    expect(star).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(star);
    expect(viewer()).toBeNull();
    // It has a shelf of its own now, with the same star on it.
    const starred = screen
      .getAllByRole("button", { name: new RegExp(LONG) })
      .filter((button) => button.getAttribute("aria-pressed") === "true");
    expect(starred.length).toBeGreaterThan(0);
  });
});

describe("a shelf with one card on it", () => {
  const grid = () => petsShelf().querySelector(".nf-grid")!;
  const guestWith = (cards: typeof PETS) => {
    // No name, so no mystery slot: the shelf is the cards on it and nothing else.
    useMemberSession.mockReturnValue(null);
    useMySecrets.mockReturnValue({ data: { cards, pulled: cards.length } });
  };

  it("lays the caption beside a single card, and goes back to the page for two", () => {
    guestWith([PETS[0]]);
    const view = render(<PlayersPage />);
    expect(grid()).toHaveAttribute("data-lone");
    expect(grid().children).toHaveLength(1);
    guestWith(PETS);
    view.rerender(<PlayersPage />);
    expect(grid()).not.toHaveAttribute("data-lone");
    expect(grid().children).toHaveLength(2);
  });

  it("counts the mystery slot, which is a second thing to see", () => {
    useMySecrets.mockReturnValue({ data: { cards: [PETS[0]], pulled: 1 } });
    render(<PlayersPage />);
    expect(screen.getByRole("img", { name: "Unknown cards remain" })).toBeInTheDocument();
    expect(grid()).not.toHaveAttribute("data-lone");
  });

  it("keeps the whole caption in the compact view, which has none on a full page", () => {
    const compact = {
      order: [],
      collapsed: [],
      sort: "name" as const,
      filter: "all" as const,
      density: 3 as const,
      view: "compact" as const,
    };
    setVaultLayout(compact);
    guestWith([PETS[0]]);
    const view = render(<PlayersPage />);
    expect(grid().querySelector(".nf-tile-meta")).not.toBeNull();
    guestWith(PETS.map((card) => ({ ...card, count: 2 })));
    view.rerender(<PlayersPage />);
    expect(grid().querySelector(".nf-tile-meta")).toBeNull();
    // The name has the line to itself: how many there are stands with the level.
    const count = grid().querySelector(".nf-tile-count")!;
    expect(count).toHaveTextContent("×2");
    expect(count.closest(".nf-tile-cap")).toBeNull();
    setVaultLayout({ ...compact, density: 2, view: "binder" });
  });
});

describe("the mystery slot on a set shelf", () => {
  it("ends an open set with one tile, and only one, outside the count", () => {
    render(<PlayersPage />);
    const shelf = petsShelf();

    expect(within(shelf).getByRole("img", { name: "Unknown cards remain" })).toBeInTheDocument();
    // The rule this exists to keep. One tile whether one card is left or twenty,
    // so a count of them can never be a count of what is missing.
    expect(within(shelf).getAllByText("More in this set")).toHaveLength(1);
    // The header says how many of this set you HOLD. The slot is not one of them,
    // and a shelf reading 3 over two cards would be a denominator by accident.
    expect(within(shelf).getByText("2 found")).toBeInTheDocument();
    expect(within(shelf).queryByText(/\b3\b/)).toBeNull();
    expect(cardsOnShelf()).toHaveLength(PETS.length);
  });

  it("says nothing at the end of a set you have finished", () => {
    // The trophy has already told you the size, so there is no horizon left to
    // point at — and a slot after it would contradict it.
    useCollectionTrophies.mockReturnValue({
      data: {
        trophies: [
          {
            participantId: ME,
            collection: "pets",
            label: "Pets",
            size: 2,
            completedOn: "2026-07-28",
            via: "pull",
          },
        ],
      },
    });
    render(<PlayersPage />);

    expect(screen.queryByRole("img", { name: "Unknown cards remain" })).toBeNull();
    expect(screen.queryByText("More in this set")).toBeNull();
    // One line in place of the panel, and it can still be moved with the other shelves.
    expect(screen.getByRole("button", { name: "1 complete set" })).toBeVisible();
  });

  it("says nothing to a guest, who has no way of knowing a set is done", () => {
    // Only a trophy says a set is finished, and guests have none, so they could be promised a
    // nonexistent card.
    useMemberSession.mockReturnValue(null);
    render(<PlayersPage />);

    // The shelf and its cards are still theirs; only the horizon is withheld. Counting
    // them means this cannot pass on a shelf that rendered no cards at all.
    expect(cardsOnShelf()).toHaveLength(PETS.length);
    expect(screen.queryByRole("img", { name: "Unknown cards remain" })).toBeNull();
    expect(screen.queryByText("More in this set")).toBeNull();
  });

  it("leaves the unsorted pile alone", () => {
    // "Secrets" is a pile, not a set: there is no set behind it that could have
    // more in it, so pointing at a horizon there would be inventing one.
    useMySecrets.mockReturnValue({
      data: { cards: PETS.map((c) => ({ ...c, collection: null })), pulled: PETS.length },
    });
    render(<PlayersPage />);

    expect(screen.getByRole("heading", { level: 2, name: /^secrets$/i })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Unknown cards remain" })).toBeNull();
  });
});

describe("a secret open in the viewer", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setVaultFavourites([]);
  });

  async function openGazebo() {
    const view = render(<PlayersPage />);
    // The second card on the shelf, so a stale index and the right one differ.
    await userEvent.click(screen.getByRole("button", { name: /^The Gazebo/ }));
    expect(screen.getByRole("dialog", { name: "The Gazebo" })).toBeInTheDocument();
    return view;
  }

  it("takes its step in the history with the card and not before it", async () => {
    // The browser may hold a change of screens back. Gone back in between, the card would open
    // with no step of its own, and the next Back would leave the vault with it still up.
    let change: (() => void) | undefined;
    const settled = Promise.resolve();
    vi.stubGlobal("CSS", { escape: (s: string) => s, supports: () => true });
    Object.assign(document, {
      startViewTransition: ({ update }: { update: () => void }) => {
        change = update;
        return { ready: settled, finished: settled };
      },
    });
    try {
      stepTaken.mockClear();
      render(<PlayersPage />);
      await userEvent.click(screen.getByRole("button", { name: /^The Gazebo/ }));
      expect(screen.queryByTestId("card-viewer")).toBeNull();
      expect(stepTaken).not.toHaveBeenCalled();
      act(() => change?.());
      expect(screen.getByRole("dialog", { name: "The Gazebo" })).toBeInTheDocument();
      expect(stepTaken).toHaveBeenCalledTimes(1);
    } finally {
      delete (document as Partial<Document>).startViewTransition;
      vi.unstubAllGlobals();
    }
  });

  it("stays on the same card after it is pinned from the viewer", async () => {
    // Pinning lifts the card out of its shelf into Favorites, which reorders the
    // list the viewer is reading. An index kept across that landed on a neighbour.
    await openGazebo();
    const viewer = within(screen.getByRole("dialog", { name: "The Gazebo" }));
    await userEvent.click(viewer.getByRole("button", { name: /^Add The Gazebo/ }));

    expect(screen.getByRole("dialog", { name: "The Gazebo" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Gary The Grill" })).toBeNull();
  });

  it.each([
    ["with its depth", { maps: "/g.maps.webp", backdrop: "/g.backdrop.webp" }],
    ["as its plain url without any", undefined],
  ])("shows the art %s", async (_label, layers) => {
    const cards = PETS.map((c) => ({ ...c, artUrl: "/g.webp", ...(layers && { layers }) }));
    useMySecrets.mockReturnValue({ data: { cards, pulled: cards.length } });
    heroFronts.length = 0;
    await openGazebo();
    const deep = { thumb: null, medium: null, large: "/g.webp", layers };
    expect(heroFronts.at(-1)).toEqual(layers ? deep : "/g.webp");
  });

  it("closes when the card leaves the list, rather than showing a neighbour", async () => {
    const view = await openGazebo();
    useMySecrets.mockReturnValue({ data: { cards: [PETS[0]], pulled: 1 } });
    view.rerender(<PlayersPage />);

    expect(screen.queryByTestId("card-viewer")).toBeNull();
  });
});

describe("the introduction of a secret in the viewer", () => {
  const FILM = "/gazebo.intro.webp?token=one";
  const vault = (over: object[] = [{}, { intro: FILM }]) => {
    const cards = over.map((extra, i) => ({ ...PETS[i], ...extra }));
    useMySecrets.mockReturnValue({ data: { cards, pulled: cards.length } });
  };
  const tile = (name: RegExp) => screen.getByRole("button", { name, hidden: true });
  const viewer = (name = "The Gazebo") => screen.queryByRole("dialog", { name });
  const film = () => screen.queryByRole("dialog", { name: "Introducing The Gazebo" });
  const control = () => screen.queryByRole("button", { name: "Introduction" });

  beforeEach(() => {
    window.localStorage.clear();
    setVaultFavourites([]);
    resetIntroductions();
    vault();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setMatchMedia(() => false);
  });

  async function openGazebo() {
    const view = render(<PlayersPage />);
    await userEvent.click(tile(/^The Gazebo/));
    expect(viewer()).toBeInTheDocument();
    return view;
  }
  async function playing() {
    const view = await openGazebo();
    await userEvent.click(control()!);
    await waitFor(() => expect(engine.film.play).toHaveBeenCalledTimes(1));
    expect(film()).toBeInTheDocument();
    return view;
  }

  it("is only on a card that has one", async () => {
    await openGazebo();
    expect(control()).toBeInTheDocument();
    await userEvent.keyboard("{ArrowLeft}");
    expect(viewer("Gary The Grill")).toBeInTheDocument();
    expect(control()).toBeNull();
  });

  it.each<[string, () => void]>([
    ["cannot draw it", () => vi.unstubAllGlobals()],
    ["was asked for less motion", () => setMatchMedia((q) => q.includes("reduce"))],
  ])("is not on a phone that %s", async (_, arrange) => {
    arrange();
    await openGazebo();
    expect(control()).toBeNull();
  });

  it("plays over the viewer, goes back to it, and leaves the focus where it was", async () => {
    await playing();
    // The viewer lies still underneath: these keys are the film's.
    fireEvent.keyDown(document, { key: "ArrowLeft" });
    act(() => engine.last().onEnd());
    await userEvent.click(await screen.findByRole("button", { name: "Done" }));
    expect(film()).toBeNull();
    expect(viewer()).toBeInTheDocument();
    expect(control()).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    expect(viewer()).toBeNull();
    expect(tile(/^The Gazebo/)).toHaveFocus();
    expect(document.body.style.overflow).toBe("");
  });

  it("is what Escape leaves, and not the viewer", async () => {
    await playing();
    await userEvent.keyboard("{Escape}");
    expect(film()).toBeNull();
    expect(viewer()).toBeInTheDocument();
    expect(control()).toHaveFocus();
    // Nothing starts again by itself on a card somebody comes back to.
    await userEvent.keyboard("{ArrowLeft}{ArrowRight}");
    expect(viewer()).toBeInTheDocument();
    expect(film()).toBeNull();
  });

  it("goes with its card, and does not come back with it", async () => {
    const view = await playing();
    // Traded away on another phone.
    vault([{}]);
    view.rerender(<PlayersPage />);
    expect(film()).toBeNull();
    expect(screen.queryByTestId("card-viewer")).toBeNull();
    expect(document.body.style.overflow).toBe("");

    vault();
    view.rerender(<PlayersPage />);
    if (!viewer()) await userEvent.click(tile(/^The Gazebo/));
    expect(viewer()).toBeInTheDocument();
    expect(film()).toBeNull();
    expect(engine.film.play).toHaveBeenCalledTimes(1);
  });
});

// Why the roster shelf is empty: same markup, different next move. The "all" fallback is
// unreachable, so untested on purpose.
describe("what a filter leaves in the binder", () => {
  const firstCard = makeParticipant();
  const secondCard = makeParticipant();

  /** Only the fields the vault reads; `count` is what a spare is made of. */
  const held = (id: string, count = 1) => ({
    eventParticipantId: id,
    pulledAt: 1,
    count,
    tier: "base",
  });

  function showBinder({
    filter,
    collection = {},
    pinned = [],
    secrets = [],
  }: {
    filter: VaultFilter;
    collection?: Record<string, unknown>;
    pinned?: string[];
    secrets?: typeof PETS;
  }) {
    // Before render: the page reads the stored filter, not a prop.
    setVaultLayout({ order: [], collapsed: [], sort: "name", filter, density: 2, view: "binder" });
    setVaultFavourites(pinned.map(rosterFavouriteId));
    useMySecrets.mockReturnValue({ data: { cards: secrets, pulled: secrets.length } });
    useEventBundle.mockReturnValue(
      settledBundle({ bundle: makeBundle({ participants: [firstCard, secondCard] }) }),
    );
    useMyCollection.mockReturnValue({
      collection,
      collectedCount: Object.keys(collection).length,
      ready: true,
      countKnown: true,
      markCollected: vi.fn(),
    });
    render(<PlayersPage />);
  }

  afterEach(() => {
    // `current` in both stores outlives the test that set it.
    setVaultLayout({
      order: [],
      collapsed: [],
      sort: "name",
      filter: "all",
      density: 2,
      view: "binder",
    });
    setVaultFavourites([]);
  });

  const both = [firstCard.id, secondCard.id];
  const owning = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, held(id)]));
  const shelves = () => screen.queryAllByRole("heading", { level: 2 }).map((h) => h.textContent);

  it("says every roster card has gone upstairs", () => {
    showBinder({ filter: "all", collection: owning(...both), pinned: both });
    expect(screen.getByText("Everybody is in your favorites.")).toBeInTheDocument();
  });

  it.each([
    ["spares", owning(firstCard.id), "No spares yet"],
    ["missing", owning(...both), "Nobody missing"],
    ["owned", {}, "Nothing packed yet"],
  ] satisfies [VaultFilter, Record<string, unknown>, string][])(
    "says why %s is empty once, for the whole binder",
    async (filter, collection, title) => {
      showBinder({ filter, collection });
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
      // Not under a heading, as if some other shelf had the rest.
      expect(screen.queryByRole("heading", { name: "Roster" })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Show every card" }));
      expect(screen.getByRole("heading", { name: "Roster" })).toBeInTheDocument();
    },
  );

  it("keeps three first pulls out of Spares, whichever shelf they stand on", () => {
    // The audit's case: "Spares only" over three singles, with "No spares yet" under them.
    showBinder({
      filter: "spares",
      collection: owning(firstCard.id),
      pinned: [firstCard.id],
      secrets: PETS,
    });
    expect(shelves()).toEqual(expect.not.arrayContaining(["Pets", "Favorites", "Roster"]));
    expect(screen.getByRole("heading", { name: "No spares yet" })).toBeInTheDocument();
  });

  it("shows a spare from every kind of shelf, and says how many each has", () => {
    showBinder({
      filter: "spares",
      collection: { ...owning(secondCard.id), [firstCard.id]: held(firstCard.id, 2) },
      secrets: [{ ...PETS[0], count: 3 }, PETS[1]],
    });
    expect(within(petsShelf()).getByText("1 with spares")).toBeInTheDocument();
    expect(cardsOnShelf()).toHaveLength(1);
    const roster = screen.getByRole("heading", { name: "Roster" }).closest("section")!;
    expect(within(roster).getByText("1 of 2")).toBeInTheDocument();
  });

  it("lists only the roster under Missing, which is all anybody can say is missing", () => {
    showBinder({ filter: "missing", collection: owning(firstCard.id), secrets: PETS });
    expect(screen.queryByRole("heading", { name: "Pets" })).toBeNull();
    expect(screen.queryByText(/still out there/i)).toBeNull();
    expect(screen.getByRole("heading", { name: "Roster" })).toBeInTheDocument();
  });

  it("says a missing card once, on the link that opens it", () => {
    showBinder({ filter: "missing", collection: owning(firstCard.id) });
    const roster = screen.getByRole("heading", { name: "Roster" }).closest("section")!;
    // One stop for a screen reader, not a picture, a name and a status that all say the same.
    expect(within(roster).getByRole("link")).toHaveAccessibleName(
      `${secondCard.participant!.name}, missing from your Vault`,
    );
    expect(within(roster).queryByRole("img")).toBeNull();
  });

  it.each(["spares", "owned"] satisfies VaultFilter[])(
    "makes no claim about %s while the roster cards could not be counted",
    (filter) => {
      showBinder({ filter });
      cleanup();
      useMyCollection.mockReturnValue({
        collection: {},
        collectedCount: 0,
        ready: true,
        countKnown: false,
        recount: vi.fn(),
        markCollected: vi.fn(),
      });
      render(<PlayersPage />);
      expect(screen.queryByText(/No spares yet|Nothing packed yet/)).toBeNull();
    },
  );

  it("does not say none while the secrets are still being counted", () => {
    showBinder({ filter: "spares" });
    cleanup();
    useMySecrets.mockReturnValue({ data: undefined });
    render(<PlayersPage />);
    expect(screen.queryByText("No spares yet")).toBeNull();
    expect(screen.getByText("Still counting your cards…")).toBeInTheDocument();
  });
});

describe("a search, a rolled-up shelf and the Showcase", () => {
  const people = ["Bea", "Abe", "Cal"].map((name, i) => named(name, i + 1));
  const names = () => [...document.querySelectorAll(".nf-tile-name")].map((el) => el.textContent);
  const idsOf = (...wanted: string[]) =>
    wanted.map((name) => people.find((p) => p.participant?.name === name)!.id).join();

  beforeEach(() => {
    window.localStorage.clear();
    setVaultFavourites([]);
    setVaultLayout({
      order: [],
      collapsed: [],
      sort: "name",
      filter: "all",
      density: 2,
      view: "binder",
    });
    useEventBundle.mockReturnValue(settledBundle({ bundle: makeBundle({ participants: people }) }));
    window.scrollTo = vi.fn();
    // The View sheet claims the pointer on press, and jsdom has none to give.
    HTMLElement.prototype.setPointerCapture = vi.fn();
  });
  afterEach(() => {
    delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
    actor.current = "m:me";
    setVaultLayout({
      order: [],
      collapsed: [],
      sort: "name",
      filter: "all",
      density: 2,
      view: "binder",
    });
  });

  const search = async (text: string) => {
    await userEvent.click(screen.getByRole("button", { name: "Find in your vault" }));
    await userEvent.type(screen.getByRole("searchbox"), text);
  };
  const openView = () => userEvent.click(screen.getByRole("button", { name: "View" }));

  it("opens a match on a rolled-up shelf at the first tap, and nothing later", async () => {
    setVaultLayout({
      order: [],
      collapsed: ["secret:pets"],
      sort: "name",
      filter: "all",
      density: 2,
      view: "binder",
    });
    render(<PlayersPage />);
    expect(screen.queryByRole("button", { name: /^The Gazebo/ })).toBeNull();
    await search("gazebo");
    await userEvent.click(screen.getByRole("button", { name: /^The Gazebo/ }));
    expect(screen.getByRole("dialog", { name: "The Gazebo" })).toBeInTheDocument();
    await userEvent.click(
      within(screen.getByTestId("card-viewer")).getByRole("button", { name: "Vault" }),
    );
    // Still searching, and still the one match.
    expect(screen.getByRole("searchbox")).toHaveValue("gazebo");
    await userEvent.clear(screen.getByRole("searchbox"));
    // Rolled up again, as it was left, with nothing waiting inside it.
    expect(screen.queryByRole("button", { name: /^The Gazebo/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /pets/i }));
    expect(screen.getByRole("button", { name: /^The Gazebo/ })).toBeInTheDocument();
    expect(screen.queryByTestId("card-viewer")).toBeNull();
  });

  it("says which cards a filtered search was over, and keeps the name for the rest", async () => {
    setVaultLayout({
      order: [],
      collapsed: [],
      sort: "name",
      filter: "spares",
      density: 2,
      view: "binder",
    });
    render(<PlayersPage />);
    await search("gazebo");
    // It is in the Vault, one of it. "No card has that name" would be wrong.
    expect(screen.getByRole("heading", { name: "No spares match “gazebo”" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Search all cards" }));
    expect(screen.getByRole("searchbox")).toHaveValue("gazebo");
    expect(names()).toEqual(["The Gazebo"]);
  });

  it("does not roll a shelf up or down behind a search", async () => {
    render(<PlayersPage />);
    await search("gazebo");
    // Nothing would move, and the shelf would be found shut once the search was gone.
    expect(screen.getByRole("button", { name: /pets/i })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: /pets/i }));
    await userEvent.clear(screen.getByRole("searchbox"));
    expect(screen.getByRole("button", { name: /^The Gazebo/ })).toBeInTheDocument();
  });

  it("closes a card for good when its shelf goes, rather than keeping it for later", async () => {
    const view = render(<PlayersPage />);
    await userEvent.click(screen.getByRole("button", { name: /^The Gazebo/ }));
    useMySecrets.mockReturnValue({ data: { cards: [PETS[0]], pulled: 1 } });
    view.rerender(<PlayersPage />);
    expect(screen.queryByTestId("card-viewer")).toBeNull();
    useMySecrets.mockReturnValue({ data: { cards: PETS, pulled: 2 } });
    view.rerender(<PlayersPage />);
    expect(screen.queryByTestId("card-viewer")).toBeNull();
  });

  it("is still searching when somebody comes back from a card's page", async () => {
    history.replaceState({ __TSR_key: "the-vault", __TSR_index: 1 }, "");
    const first = render(<PlayersPage />);
    await search("abe");
    first.unmount();
    // Back on the same entry of the history, by the phone's Back or by the link that uses it.
    const second = render(<PlayersPage />);
    expect(screen.getByRole("searchbox")).toHaveValue("abe");
    // The keyboard is not thrown up at somebody who only came back.
    expect(screen.getByRole("searchbox")).not.toHaveFocus();
    expect(names()).toEqual(["Abe"]);
    second.unmount();

    // The dock's own vault is a new visit, and the next person's is their own.
    history.replaceState({ __TSR_key: "another", __TSR_index: 2 }, "");
    const third = render(<PlayersPage />);
    expect(screen.queryByRole("searchbox")).toBeNull();
    await search("cal");
    third.unmount();
    actor.current = "m:somebody-else";
    render(<PlayersPage />);
    expect(screen.queryByRole("searchbox")).toBeNull();
    actor.current = "m:me";
    history.replaceState(null, "");
  });

  it("drops the search when the phone becomes somebody else's with the binder open", async () => {
    const view = render(<PlayersPage />);
    await search("abe");
    actor.current = "g:whoever-is-next";
    view.rerender(<PlayersPage />);
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(names()).toContain("Cal");
    // Nor does pressing Search again bring it back.
    await userEvent.click(screen.getByRole("button", { name: "Find in your vault" }));
    expect(screen.getByRole("searchbox")).toHaveValue("");
  });

  it("hands a card's page the roster as it stands on the screen", async () => {
    render(<PlayersPage />);
    const roster = () => screen.getByRole("heading", { name: "Roster" }).closest("section")!;
    const link = () => within(roster()).getAllByRole("link")[0]!;
    // By name, though they run Bea, Abe, Cal.
    expect(link()).toHaveAttribute("data-binder", idsOf("Abe", "Bea", "Cal"));
    await search("b");
    expect(link()).toHaveAttribute("data-binder", idsOf("Abe", "Bea"));
  });

  it("stands the display up over the vault, which is still there when it is put away", async () => {
    render(<PlayersPage />);
    await search("gazebo");
    await openView();
    await userEvent.click(screen.getByRole("button", { name: /^Showcase/ }));
    // What was searched for has nothing to do with what is on the display.
    const stage = screen.getByTestId("quiet-stage");
    expect(within(stage).getAllByRole("button", { name: /^Show / })).toHaveLength(2);
    expect(screen.getByRole("searchbox", { hidden: true }).closest("[inert]")).not.toBeNull();

    await userEvent.click(within(stage).getByRole("button", { name: "Back" }));
    expect(screen.queryByTestId("quiet-stage")).toBeNull();
    expect(screen.getByRole("searchbox")).toHaveValue("gazebo");
    expect(screen.getByRole("searchbox").closest("[inert]")).toBeNull();
    expect(names()).toEqual(["The Gazebo"]);
    // Back at the word it came from, and it was never one of the ways to lay the binder out.
    expect(screen.getByRole("button", { name: "View" })).toHaveFocus();
    await openView();
    expect(screen.getByRole("button", { name: /^Binder/, pressed: true })).toBeInTheDocument();
  });

  it("has words of its own for a Showcase with nothing to stand in it", async () => {
    useMySecrets.mockReturnValue({ data: { cards: [], pulled: 0 } });
    render(<PlayersPage />);
    await openView();
    await userEvent.click(screen.getByRole("button", { name: /^Showcase/ }));
    const stage = screen.getByTestId("quiet-stage");
    expect(within(stage).getByRole("heading", { name: "Nothing to show yet" })).toBeInTheDocument();
    expect(within(stage).queryByRole("link", { name: /pack/i })).toBeNull();
    await userEvent.click(within(stage).getByRole("button", { name: "Back to your vault" }));
    expect(screen.queryByTestId("quiet-stage")).toBeNull();
  });

  it("does not call a display empty while its cards are still coming", async () => {
    useMySecrets.mockReturnValue({ data: undefined, isLoading: true });
    render(<PlayersPage />);
    await openView();
    await userEvent.click(screen.getByRole("button", { name: /^Showcase/ }));
    expect(within(screen.getByTestId("quiet-stage")).getByRole("status")).toHaveTextContent(
      "Getting your cards out…",
    );
  });

  it.each([
    ["the line of the finished sets", [{ participantId: ME, collection: "pets", label: "Pets", size: 2, completedOn: "2026-07-28", via: "pull" }], ["1 complete set"], "2026-07-01T00:00:00Z"], // prettier-ignore
    ["My Vault", [], [], "2026-07-01T01:00:00Z"],
  ])(
    "has what arrived since last time under %s, and over the cards",
    async (_, trophies, sets, seen) => {
      // It comes late and it pushes, so nothing a thumb could be on its way to may be below it.
      useCollectionTrophies.mockReturnValue({ data: { trophies } });
      markVaultSeen(seen);
      acquired.current = {
        roster: [{ eventParticipantId: people[0]!.id, acquiredAt: "2026-07-20T00:00:00Z" }],
        secrets: [],
      };
      render(<PlayersPage />);
      const strip = screen.getByTestId("new-since-strip");
      for (const above of ["Edit showcase", "Find in your vault", "View", ...sets])
        expect(screen.getByRole("button", { name: above }).compareDocumentPosition(strip)).toBe(
          Node.DOCUMENT_POSITION_FOLLOWING,
        );
      const card = screen.getByRole("button", { name: /^Gary The Grill/ });
      expect(strip.compareDocumentPosition(card)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      // Under the search field comes what it found.
      await userEvent.click(screen.getByRole("button", { name: "Find in your vault" }));
      expect(screen.queryByTestId("new-since-strip")).toBeNull();
      acquired.current = undefined;
    },
  );

  it("says which levels they have now, and View both turns from the one to the other", async () => {
    markVaultSeen("2026-07-02T00:00:00Z");
    acquired.current = {
      roster: [],
      secrets: [{ id: "sec-gary", acquiredAt: "2026-07-20T00:00:00Z" }],
    };
    useMySecrets.mockReturnValue({
      data: {
        cards: [{ ...PETS[0], tier: "mythic", count: 2, levels: ["rare", "mythic"] }, PETS[1]],
        pulled: 2,
      },
    });
    render(<PlayersPage />);
    const strip = within(screen.getByTestId("new-since-strip"));
    await userEvent.click(
      strip.getByRole("button", {
        name: "2 copies Gary The Grill You now have Rare and Mythic View both",
      }),
    );
    // One card and one name on both of them, so the arrows say the level.
    await userEvent.click(screen.getByRole("button", { name: "Next: Gary The Grill, Rare" }));
    expect(screen.getByRole("button", { name: "Next: Gary The Grill, Mythic" })).toBeVisible();
    acquired.current = undefined;
  });

  it("puts a displayed card on the quiet stage, and Details takes it to the viewer", async () => {
    render(<PlayersPage />);
    await userEvent.click(screen.getByRole("button", { name: "Look at The Gazebo" }));
    const stage = screen.getByTestId("quiet-stage");
    expect(stage).toHaveAccessibleName("The Gazebo");
    // Whose vault it is, and what is waiting in it, is behind that and out of reach.
    expect(screen.getByTestId("today-card").closest("[inert]")).not.toBeNull();
    await userEvent.click(within(stage).getByRole("button", { name: "Details" }));
    expect(screen.queryByTestId("quiet-stage")).toBeNull();
    expect(screen.getByTestId("card-viewer")).toHaveAccessibleName("The Gazebo");
  });

  it("keeps the display's own line over a card tapped on it, and has none over a search", async () => {
    const lines = { [showcaseOwner("m:me", EVENT_ID)]: "The lawyers" };
    localStorage.setItem(STORAGE_KEYS.showcase, JSON.stringify({ v: 1, pins: {}, lines }));
    render(<PlayersPage />);
    const stage = () => screen.getByTestId("quiet-stage");
    await userEvent.click(screen.getByRole("button", { name: "Look at The Gazebo" }));
    expect(stage()).toHaveTextContent("The lawyers");
    await userEvent.click(within(stage()).getByRole("button", { name: "Back" }));
    await search("e");
    await userEvent.click(screen.getByRole("button", { name: /^Show / }));
    expect(stage()).not.toHaveTextContent("The lawyers");
  });
});

describe("finding a card by who is on it", () => {
  const team = (id: string, name: string, people: string[] | undefined, count = 1) => ({
    ...pet(id, name, "common", "2026-07-28", 1),
    collection: "teams",
    people,
    count,
  });
  const BEAN = team("bean", "Bean D.Bag", ["Dana", "KJ"], 2);
  const MINE = [
    BEAN,
    team("change", "Loose Change", ["Dana", "Sam"]),
    team("sequel", "Bean D.Bag Returns", ["Dana", "KJ"]),
    { ...pet("nan", "Nan of the Year", "rare", "2026-07-26", 1), people: ["Nan Rowe"] },
    pet("biscuit", "Captain Biscuit", "rare", "2026-07-25", 1),
  ];
  const [aKJ, held, other] = ["AKJ Adams", "KJ Rowe", "Dana Fox"].map((n, i) => named(n, i + 1));
  const SHELF = { order: ["roster"], collapsed: [], sort: "name", density: 2, view: "binder" } as const; // prettier-ignore

  beforeEach(() => {
    window.localStorage.clear();
    setVaultFavourites([]);
    // The roster on top, which is where it must not stay in a search.
    setVaultLayout({ ...SHELF, order: ["roster"], collapsed: [], filter: "all" });
    useEventBundle.mockReturnValue(
      settledBundle({ bundle: makeBundle({ participants: [aKJ!, held!, other!] }) }),
    );
    useMyCollection.mockReturnValue({
      collection: { [held!.id]: { count: 1, edition: "standard" } },
      collectedCount: 1,
      ready: true,
      countKnown: true,
      recount: vi.fn(),
      markCollected: vi.fn(),
    });
    useMySecrets.mockReturnValue({ data: { cards: MINE, pulled: MINE.length } });
    window.scrollTo = vi.fn();
  });
  afterEach(() => {
    actor.current = "m:me";
    setVaultLayout({ ...SHELF, order: [], collapsed: [], filter: "all" });
  });

  const search = async (text: string) => {
    await userEvent.click(screen.getByRole("button", { name: "Find in your vault" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Find a card or a person" }), text);
  };
  const names = () => [...document.querySelectorAll(".nf-tile-name")].map((el) => el.textContent);
  const status = () => screen.getAllByRole("status")[0]!;

  it("puts what they hold first, says who is on it, and the roster's missing ones last", async () => {
    render(<PlayersPage />);
    expect(names()[0]).toBe("AKJ Adams");
    await search("kj");
    expect(names()).toEqual(["Bean D.Bag", "Bean D.Bag Returns", "KJ Rowe", "AKJ Adams"]);
    expect(
      screen.getByRole("button", {
        name: "Bean D.Bag, Dana & KJ, In your Vault, Common, 2 copies, 1 current holder",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^AKJ Adams, missing from your Vault/ })).toBeVisible();
    // Three things to look at and four to have: one of them is there twice.
    expect(status()).toHaveTextContent("3 prints · 4 copies · 1 roster card still to find");
    // Its own order again once nothing is asked. What a search shows is not an arrangement.
    await userEvent.clear(screen.getByRole("searchbox"));
    expect(names()[0]).toBe("AKJ Adams");
    expect(status()).toHaveTextContent("");
  });

  it("says what a card's number is a number of, where both kinds were found", async () => {
    // Three found, and a card of the sets turned through two of them: "1 / 2" on its own read as
    // if one of the three had gone.
    render(<PlayersPage />);
    await search("kj");
    await userEvent.click(screen.getByRole("button", { name: /^Bean D.Bag, / }));
    expect(screen.getByTestId("card-viewer")).toHaveTextContent("Sets 1 / 2");
    expect(screen.getByRole("link", { name: /^KJ Rowe/, hidden: true })).toBeInTheDocument();
  });

  it("stands up what they hold and nothing else, and Back is the same search", async () => {
    render(<PlayersPage />);
    await search("dana");
    expect(names()).toEqual(["Bean D.Bag", "Bean D.Bag Returns", "Loose Change", "Dana Fox"]);
    await userEvent.click(screen.getByRole("button", { name: "Show these 3 cards" }));
    const stage = screen.getByTestId("quiet-stage");
    const seen: (string | null)[] = [];
    for (let i = 0; i < 4; i++) {
      seen.push(stage.getAttribute("aria-label"));
      await userEvent.click(within(stage).getByRole("button", { name: /^Next: / }));
    }
    // One Dana twice and another Dana once: nobody has said that they are the same, and each
    // card says for itself who is on it. The one on the roster is not theirs to hold up.
    expect(seen).toEqual(["Bean D.Bag", "Bean D.Bag Returns", "Loose Change", "Bean D.Bag"]);
    await userEvent.click(within(stage).getByRole("button", { name: "Back" }));
    expect(screen.queryByTestId("quiet-stage")).toBeNull();
    expect(screen.getByRole("searchbox")).toHaveValue("dana");
    expect(names()).toHaveLength(4);
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  /** Turns the stage to the next card, this many times. */
  const next = async (times: number) => {
    for (let i = 0; i < times; i++)
      await userEvent.click(screen.getByRole("button", { name: /^Next: / }));
  };
  const lineUp = async (query: string, count: number) => {
    await search(query);
    await userEvent.click(screen.getByRole("button", { name: `Show these ${count} cards` }));
  };

  it("keeps the place in a team while one card's details are read", async () => {
    render(<PlayersPage />);
    await lineUp("dana", 3);
    await next(1);
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    const viewer = screen.getByTestId("card-viewer");
    expect(viewer).toHaveAccessibleName("Bean D.Bag Returns");
    expect(screen.queryByTestId("quiet-stage")).toBeNull();
    await userEvent.click(within(viewer).getByRole("button", { name: "Back to 2 of 3" }));
    const stage = screen.getByTestId("quiet-stage");
    expect(stage).toHaveAccessibleName("Bean D.Bag Returns");
    expect(stage).toHaveTextContent("Card 2 of 3");
    await next(1);
    expect(stage).toHaveAccessibleName("Loose Change");
    await userEvent.click(within(stage).getByRole("button", { name: "Back" }));
    expect(screen.getByRole("searchbox")).toHaveValue("dana");
    expect(screen.getByRole("button", { name: "Show these 3 cards" })).toHaveFocus();
  });

  it("reads a player's card in the same line, and goes to the player from there", async () => {
    render(<PlayersPage />);
    await lineUp("kj", 3);
    await next(2);
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    const viewer = screen.getByTestId("card-viewer");
    expect(viewer).toHaveAccessibleName("KJ Rowe");
    expect(within(viewer).getByRole("button", { name: "Back to 3 of 3" })).toBeInTheDocument();
    // Nobody but the people who were lined up: not the eighteen others on the roster.
    expect(within(viewer).getByRole("button", { name: "Next: Bean D.Bag" })).toBeInTheDocument();
    navigate.mockClear();
    await userEvent.click(within(viewer).getByRole("button", { name: /^Player details/ }));
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: "/players/$id", params: { id: held!.id } }),
    );
    // On top of the stage and not in its place, and with nothing in it about the other cards.
    expect(navigate.mock.calls[0]![0]).not.toHaveProperty("replace");
    expect(JSON.stringify(navigate.mock.calls)).not.toMatch(/bean|dana/i);
  });

  it("goes on with the next one when a card leaves while its details are open", async () => {
    const view = render(<PlayersPage />);
    await lineUp("dana", 3);
    await next(1);
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    const left = MINE.filter((c) => c.id !== "sequel");
    useMySecrets.mockReturnValue({ data: { cards: left, pulled: left.length } });
    view.rerender(<PlayersPage />);
    expect(screen.queryByTestId("card-viewer")).toBeNull();
    const stage = screen.getByTestId("quiet-stage");
    expect(stage).toHaveAccessibleName("Loose Change");
    expect(stage).toHaveTextContent("Card 2 of 2");
    expect(stage).toHaveTextContent("The card that was up has left your Vault.");
  });

  it("leaves a card opened off its shelf with the way back it had", async () => {
    render(<PlayersPage />);
    await userEvent.click(screen.getByRole("button", { name: /^Captain Biscuit/ }));
    const viewer = screen.getByTestId("card-viewer");
    expect(within(viewer).getByRole("button", { name: "Vault" })).toBeInTheDocument();
  });

  it.each([
    ["a family member", "rowe", ["Nan of the Year", "KJ Rowe"]],
    ["a pet, by its name on the card", "biscuit", ["Captain Biscuit"]],
    ["a card nobody has written names for, by its own", "bean returns", ["Bean D.Bag Returns"]],
  ])("finds %s", async (_who, query, found) => {
    render(<PlayersPage />);
    await search(query);
    expect(names()).toEqual(found);
  });

  describe("by the set it stands in", () => {
    const LIGHTS = (id: string, name: string) => ({
      ...pet(id, name, "common", "2026-07-28", 1),
      collection: "porch-lights",
    });
    beforeEach(() => {
      const cards = [...MINE, LIGHTS("moss", "Kit Moss"), LIGHTS("cobble", "Kit Cobble")];
      useMySecrets.mockReturnValue({ data: { cards, pulled: cards.length } });
    });

    it.each([
      ["in full", "porch lights", ["Kit Cobble", "Kit Moss"]],
      ["the start of it", "porch li", ["Kit Cobble", "Kit Moss"]],
      ["with a name on the card", "moss porch", ["Kit Moss"]],
      ["the roster, theirs and the rest", "roster", ["KJ Rowe", "AKJ Adams", "Dana Fox"]],
      ["and never from the middle of a word", "ights", []],
    ])("%s", async (_what, query, found) => {
      render(<PlayersPage />);
      await search(query);
      expect(names()).toEqual(found);
    });

    it("says nothing of a set they have nothing from", async () => {
      useMySecrets.mockReturnValue({ data: { cards: MINE, pulled: MINE.length } });
      render(<PlayersPage />);
      await search("porch lights");
      expect(names()).toEqual([]);
      expect(status()).toHaveTextContent("");
      expect(document.body.innerHTML).not.toContain("Porch");
    });
  });

  it("finds a player by their nickname and their team, and says that it was that", async () => {
    const participant = { id: "p-kj", name: "KJ Rowe", nickname: "Ziggy", fantasy_team_name: "Sunday Club" }; // prettier-ignore
    const known = makeParticipant({ id: held!.id, participant }); // prettier-ignore
    useEventBundle.mockReturnValue(
      settledBundle({ bundle: makeBundle({ participants: [aKJ!, known, other!] }) }),
    );
    render(<PlayersPage />);
    await search("sunday");
    expect(names()).toEqual(["KJ Rowe"]);
    expect(screen.getByRole("link", { name: /KJ Rowe/ })).toHaveTextContent("Sunday Club");
    await userEvent.clear(screen.getByRole("searchbox"));
    await userEvent.type(screen.getByRole("searchbox"), "ziggy");
    expect(names()).toEqual(["KJ Rowe"]);
  });

  describe("a print with its team on it", () => {
    // Its own name and nobody else's: the team is only in the picture, and in what an editor wrote.
    const KIT = { ...team("kit", "Kit Moss", undefined), aliases: ["Loose Change"] };

    it("is found by the team, next to the card that is called that, and says why it is there", async () => {
      useMySecrets.mockReturnValue({ data: { cards: [KIT, ...MINE], pulled: 6 } });
      render(<PlayersPage />);
      await search("loose ch");
      expect(names()).toEqual(["Kit Moss", "Loose Change"]);
      expect(
        screen.getByRole("button", { name: /^Kit Moss, Loose Change, In your Vault/ }),
      ).toHaveTextContent("Loose Change");
      // Not a line on the tile when nobody asked for it.
      await userEvent.clear(screen.getByRole("searchbox"));
      expect(screen.getByRole("button", { name: /^Kit Moss, / })).not.toHaveTextContent("Loose");
    });

    it("is not there at all for somebody who has not got it", async () => {
      // The same search, one copy fewer: no row, no count, and no hint that there is another.
      useMySecrets.mockReturnValue({ data: { cards: [MINE[4]], pulled: 1 } });
      render(<PlayersPage />);
      await search("loose change");
      expect(screen.getByRole("heading", { name: "Nothing here" })).toBeInTheDocument();
      expect(names()).toEqual([]);
      expect(document.body.innerHTML).not.toMatch(/kit moss/i);
    });

    it("does not make a surname out of a first name on somebody's team", async () => {
      // The roster has a KJ Rowe. The team print says KJ, and nobody has said it is the same one.
      render(<PlayersPage />);
      await search("kj rowe");
      expect(names()).toEqual(["KJ Rowe"]);
    });
  });

  it("still finds a card by its title where the names were never filled in", async () => {
    useMySecrets.mockReturnValue({ data: { cards: [team("bean", "Bean D.Bag", undefined)] } });
    render(<PlayersPage />);
    await search("bean");
    expect(names()).toEqual(["Bean D.Bag"]);
    await userEvent.clear(screen.getByRole("searchbox"));
    await userEvent.type(screen.getByRole("searchbox"), "kj");
    expect(names()).toEqual(["KJ Rowe", "AKJ Adams"]);
  });

  it("keeps to the spares when those were asked for, with the way to the rest", async () => {
    setVaultLayout({ ...SHELF, order: [], collapsed: [], filter: "spares" });
    render(<PlayersPage />);
    await search("kj");
    expect(names()).toEqual(["Bean D.Bag"]);
    expect(status()).toHaveTextContent("1 print in Teams · 2 copies");
    await userEvent.clear(screen.getByRole("searchbox"));
    await userEvent.type(screen.getByRole("searchbox"), "sam");
    await userEvent.click(screen.getByRole("button", { name: "Search all cards" }));
    expect(names()).toEqual(["Loose Change"]);
  });

  it("has nothing of a card in it for an account that does not hold it, or not any more", async () => {
    const view = render(<PlayersPage />);
    await search("kj");
    expect(names()).toContain("Bean D.Bag");
    // Traded away, with the search still open.
    useMySecrets.mockReturnValue({ data: { cards: MINE.slice(1, 2), pulled: 1 } });
    view.rerender(<PlayersPage />);
    expect(names()).toEqual(["KJ Rowe", "AKJ Adams"]);
    expect(status()).toHaveTextContent("1 yours · 1 roster card still to find");
    expect(document.body.innerHTML).not.toMatch(/bean|dana & kj/i);
    // And the next person on this phone, who has no secrets at all.
    actor.current = "g:whoever-is-next";
    useMySecrets.mockReturnValue({ data: { cards: [], pulled: 0 } });
    view.rerender(<PlayersPage />);
    await search("sam");
    expect(screen.getByRole("heading", { name: "Nothing here" })).toBeInTheDocument();
    expect(document.body.innerHTML).not.toMatch(/loose change|dana & sam/i);
  });

  it("says which set theirs are in, and that what is to find is a card of the roster", async () => {
    render(<PlayersPage />);
    // The one Dana on the roster is a third card, and nobody has said whose.
    await search("dana");
    expect(status()).toHaveTextContent(
      "3 prints in Teams · 4 copies · 1 roster card still to find",
    );
    await userEvent.clear(screen.getByRole("searchbox"));
    await userEvent.type(screen.getByRole("searchbox"), "nan");
    expect(status()).toHaveTextContent(/^1 yours in Pets$/);
    // And where they are from more than one, how many.
    await userEvent.clear(screen.getByRole("searchbox"));
    await userEvent.type(screen.getByRole("searchbox"), "b");
    expect(status()).toHaveTextContent(/in 2 sets/);
  });

  it("claims nothing about anybody's cards while they could not be read", async () => {
    useMySecrets.mockReturnValue({ data: undefined, isError: true, refetch: vi.fn() });
    render(<PlayersPage />);
    await search("kj");
    expect(screen.getByText("Couldn't read your secrets just now.")).toBeInTheDocument();
    // The roster still answers. A count over half of the binder would be a wrong one.
    expect(names()).toEqual(["KJ Rowe", "AKJ Adams"]);
    expect(status()).toHaveTextContent("");
    expect(screen.queryByRole("button", { name: /^Show th/ })).toBeNull();
  });

  it.each(["gallery", "compact"] as const)(
    "starts with the cards in %s, and has the Showcase behind View",
    async (view) => {
      setVaultLayout({ ...SHELF, order: [], collapsed: [], filter: "all", view });
      render(<PlayersPage />);
      expect(screen.queryByRole("button", { name: "Edit showcase" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Show your Showcase" })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "View" }));
      expect(await screen.findByRole("button", { name: /^Showcase/ })).toBeEnabled();
    },
  );

  it("goes by the name and the people in Compact too, which has no room for either line", async () => {
    setVaultLayout({ ...SHELF, order: [], collapsed: [], filter: "all", view: "compact" });
    render(<PlayersPage />);
    expect(screen.queryByText("Dana & KJ")).toBeNull();
    await search("kj");
    expect(screen.getAllByText("Dana & KJ")).toHaveLength(2);
    expect(screen.getAllByText("In your Vault")).toHaveLength(3);
    expect(screen.getByText("Missing from your Vault")).toBeInTheDocument();
  });
});

describe("before there is a card", () => {
  const guest = () => {
    actor.current = null;
    useMemberSession.mockReturnValue(null);
    useMySecrets.mockReturnValue({ data: undefined });
  };
  const roster = () =>
    settledBundle({
      bundle: makeBundle({
        participants: ["Bea", "Abe"].map((name) => named(name)),
      }),
    });

  beforeEach(() => {
    window.localStorage.clear();
    useEventBundle.mockReturnValue(roster());
    packProgress.current = { state: "sealed", left: 0, now: 0 };
  });
  afterEach(() => {
    actor.current = "m:me";
    packProgress.current = { state: "done", left: 0, now: 0 };
  });

  it("asks a new guest who they know, and gives the screen that one job", async () => {
    guest();
    render(<PlayersPage />);
    const ticket = screen.getByTestId("first-pack");
    expect(within(ticket).getByRole("heading", { level: 1 })).toHaveTextContent(
      "Who do you know in here?",
    );
    // What it costs is on the button: neither the price nor the account is for now.
    expect(
      within(ticket).getByRole("link", {
        name: "Open your first pack Free every day. No account needed.",
      }),
    ).toHaveAttribute("href", "/players/pack");
    // Names to look at. The full list, for a screen reader too, is the roster underneath.
    expect(within(ticket).queryAllByRole("listitem")).toEqual([]);
    expect([...ticket.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Abe", "Bea"]);
    for (const way of ["Sign in", "I have a player code"])
      expect(within(ticket).getByRole("link", { name: way })).toBeInTheDocument();
    // Down to the roster, open and with the focus on it, for somebody who wants every name.
    Element.prototype.scrollIntoView = vi.fn();
    await userEvent.click(within(ticket).getByRole("button", { name: "See all 2 players" }));
    const shelf = screen.getByRole("heading", { name: "Roster" }).closest("section")!;
    await waitFor(() => expect(shelf).toContainElement(document.activeElement as HTMLElement));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    delete (Element.prototype as Partial<Element>).scrollIntoView;
    // Nothing to arrange, search or sort, and one ticket.
    expect(screen.queryByRole("button", { name: "View" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Find in your vault" })).toBeNull();
    expect(screen.queryByTestId("today-card")).toBeNull();
    expect(screen.queryByText(/display/i)).toBeNull();
    // The names themselves are still underneath.
    expect(screen.getByRole("heading", { name: "Roster" })).toBeInTheDocument();
  });

  it("gives the names the room, and says once what it means that none of them is here", () => {
    guest();
    render(<PlayersPage />);
    const shelf = screen.getByRole("heading", { name: "Roster" }).closest("section")!;
    const rows = within(shelf).getAllByRole("listitem");
    // To a screen reader too: whose card it is, and not eighteen times that it is missing.
    expect(rows.map((row) => within(row).getByRole("link").textContent)).toEqual(["Abe", "Bea"]);
    expect(within(shelf).getAllByText(/none of them is in your Vault yet/)).toHaveLength(1);
    expect(within(shelf).queryByText(/missing from your vault/i)).toBeNull();
    // Beside each a back, which is a picture and a small one, and no binder page of them.
    for (const row of rows) expect(row.querySelectorAll(".nf-who-back")).toHaveLength(1);
    expect(shelf.querySelector(".nf-grid")).toBeNull();
  });

  it("draws no binder it would have to take away again while the pack is being looked up", () => {
    guest();
    packProgress.current = { state: "loading", left: 0, now: 0 };
    const view = render(<PlayersPage />);
    const shelf = () => screen.getByRole("heading", { name: "Roster" }).closest("section")!;
    expect(within(shelf()).getAllByTestId("card-skeleton")).toHaveLength(2);
    expect(shelf().querySelector(".nf-grid")).toBeNull();
    packProgress.current = { state: "sealed", left: 0, now: 0 };
    view.rerender(<PlayersPage />);
    expect(within(shelf()).queryAllByTestId("card-skeleton")).toEqual([]);
    expect(within(shelf()).getAllByRole("listitem")).toHaveLength(2);
  });

  it("is a binder again once there is a card in it", () => {
    actor.current = "g:me";
    useMemberSession.mockReturnValue(null);
    useMySecrets.mockReturnValue({ data: { cards: PETS, pulled: 2 } });
    packProgress.current = { state: "done", left: 0, now: 0 };
    render(<PlayersPage />);
    const shelf = screen.getByRole("heading", { name: "Roster" }).closest("section")!;
    expect(shelf.querySelector(".nf-who")).toBeNull();
    expect(within(shelf).getAllByRole("link", { name: /missing from your Vault/ })).toHaveLength(2);
  });

  it("finds a name on the roster for a guest, and says so when nobody has it", async () => {
    guest();
    render(<PlayersPage />);
    const shelf = screen.getByRole("heading", { name: "Roster" }).closest("section")!;
    const names = () => [...shelf.querySelectorAll(".nf-tile-name")].map((el) => el.textContent);
    const field = within(shelf).getByRole("searchbox", { name: "Find a roster player" });
    expect(names()).toEqual(["Abe", "Bea"]);
    await userEvent.type(field, "be");
    expect(names()).toEqual(["Abe", "Bea"]);
    await userEvent.type(field, "a");
    expect(names()).toEqual(["Bea"]);
    expect(within(shelf).getByRole("status")).toHaveTextContent("1 player called “bea”.");
    // And a card that is opened from here goes on to nobody who is not on the screen.
    const onward = () => find(shelf, "[data-binder]").dataset.binder?.split(",");
    expect(onward()).toHaveLength(1);
    await userEvent.type(field, "trice");
    expect(names()).toEqual([]);
    expect(within(shelf).getByRole("status")).toHaveTextContent(
      "No roster match for “beatrice”. Packs also include teams, pets and friends.",
    );
    // The invitation above it has not gone anywhere, and the field still has what was typed.
    expect(screen.getByTestId("first-pack")).toBeInTheDocument();
    await userEvent.clear(field);
    expect(names()).toEqual(["Abe", "Bea"]);
    expect(onward()).toHaveLength(2);
  });

  // Nobody, one, and both of them, and the shelf shut again over what was typed.
  it.each([
    ["zed", 0, false],
    ["bea", 1, false],
    ["be", 2, false],
    ["bea", 1, true],
  ])("shows all of them after a search for “%s” that found %i", async (typed, found, shut) => {
    guest();
    render(<PlayersPage />);
    Element.prototype.scrollIntoView = vi.fn();
    const shelf = screen.getByRole("heading", { name: "Roster" }).closest("section")!;
    const names = () => [...shelf.querySelectorAll(".nf-tile-name")].map((el) => el.textContent);
    await userEvent.type(
      within(shelf).getByRole("searchbox", { name: "Find a roster player" }),
      typed,
    );
    expect(names()).toHaveLength(found);
    if (shut) await userEvent.click(within(shelf).getByRole("button", { name: /^Roster/ }));

    await userEvent.click(screen.getByRole("button", { name: "See all 2 players" }));
    expect(names()).toEqual(["Abe", "Bea"]);
    expect(within(shelf).getByRole("searchbox", { name: "Find a roster player" })).toHaveValue("");
    await waitFor(() => expect(shelf).toContainElement(document.activeElement as HTMLElement));
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  it("has the binder's own search, and only that, for somebody with cards", () => {
    actor.current = "m:me";
    useMySecrets.mockReturnValue({ data: { cards: PETS, pulled: 2 } });
    packProgress.current = { state: "done", left: 0, now: 0 };
    render(<PlayersPage />);
    expect(screen.queryByRole("searchbox", { name: "Find a roster player" })).toBeNull();
    expect(screen.getByRole("button", { name: "Find in your vault" })).toBeInTheDocument();
  });

  it("says nothing about a display to somebody with an empty vault and no invitation", () => {
    guest();
    packProgress.current = { state: "torn", left: 2, now: 0 };
    render(<PlayersPage />);
    expect(screen.queryByTestId("first-pack")).toBeNull();
    expect(screen.getByRole("link", { name: /^Finish pack/ })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Showcase" })).toBeNull();
  });
});

// The same banner five other screens show. It stays quiet while a reveal has the
// screen, and the condition for that lives only at the render site.
describe("the degraded-feed banner", () => {
  const BANNER = "Live feed down — refreshing every few seconds";

  it.each([
    ["shows when the live channel is down", { realtimeDegraded: true }, true],
    ["shows when the bundle failed to load", { error: new Error("offline") }, true],
    ["stays away on a healthy feed", {}, false],
  ])("%s", (_, over, shown) => {
    useEventBundle.mockReturnValue(settledBundle(over));
    render(<PlayersPage />);
    expect(screen.queryByText(BANNER) !== null).toBe(shown);
  });

  it("stays silent while a milestone reveal has the screen, even when degraded", () => {
    useEventBundle.mockReturnValue(settledBundle({ realtimeDegraded: true }));
    useMilestoneClaim.mockReturnValue({
      milestoneReveal: {
        milestone: 7,
        streak: 7,
        card: PETS[0],
        tierFloor: null,
        duplicate: false,
      },
      claim: vi.fn(),
      dismiss: vi.fn(),
      claiming: false,
    });
    render(<PlayersPage />);
    expect(screen.queryByText(BANNER)).toBeNull();
  });

  it("gives a milestone reveal the introduction of the card it bought", async () => {
    resetIntroductions();
    const [gary] = PETS;
    useMySecrets.mockReturnValue({
      data: { cards: [{ ...gary, intro: "/gary.webp" }], pulled: 1 },
    });
    useMilestoneClaim.mockReturnValue({
      milestoneReveal: { milestone: 3, streak: 3, card: gary, tierFloor: null, duplicate: false },
      claim: vi.fn(),
      dismiss: vi.fn(),
      claiming: false,
    });
    render(<PlayersPage />);
    // Got ready from the start, long before the flame has counted its days up.
    await waitFor(() => expect(loadIntroFilm).toHaveBeenCalledWith("/gary.webp"));
    vi.unstubAllGlobals();
  });
});

describe("vault mobile polish", () => {
  it("leaves the global focus ring on the roster tile link", () => {
    // A `focus:outline-none` utility beats the @layer base :focus-visible ring,
    // so keyboard users saw no focus at all on the tiles.
    useEventBundle.mockReturnValue(
      settledBundle({ bundle: makeBundle({ participants: [makeParticipant()] }) }),
    );
    render(<PlayersPage />);
    const tile = document.querySelector('a[href="/players/$id"]');
    if (!tile) throw new Error("no roster tile link rendered");
    expect(tile.className).toContain("group");
    expect(tile.className).not.toContain("focus:outline-none");
  });

  it("offsets shelf scrolling below the sticky site header", () => {
    render(<PlayersPage />);
    const shelf = petsShelf().parentElement;
    expect(shelf?.className).toContain("scroll-mt-[calc(4rem+env(safe-area-inset-top)+1rem)]");
    expect(shelf?.className).not.toContain("scroll-mt-4");
  });

  it("says the secrets read failed, and retries it", async () => {
    const refetch = vi.fn().mockResolvedValue(null);
    useMySecrets.mockReturnValue({ data: undefined, isError: true, refetch });
    render(<PlayersPage />);
    const msg = screen.getByText(/couldn.t read your secrets just now/i);
    // The count of secret cards and sets is withheld, so the copy has no number.
    expect(msg.textContent).not.toMatch(/\d/);
    await userEvent.click(
      within(msg.parentElement as HTMLElement).getByRole("button", { name: "Try again" }),
    );
    expect(refetch).toHaveBeenCalledOnce();
  });

  it.each([
    ["when the secrets read is healthy", { data: { cards: PETS, pulled: PETS.length } }],
    [
      "when a refetch fails but the last good secrets are still on screen",
      { data: { cards: PETS, pulled: PETS.length }, isError: true, refetch: vi.fn() },
    ],
  ])("shows no secrets panel %s", (_, secrets) => {
    useMySecrets.mockReturnValue(secrets);
    render(<PlayersPage />);
    expect(screen.queryByText(/couldn.t read your secrets/i)).toBeNull();
  });

  afterEach(() => {
    // jsdom has none of these natively; leaving the stubs on the prototype leaks
    // into every later test in the file.
    delete (HTMLElement.prototype as Partial<HTMLElement>).hasPointerCapture;
    delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
    delete (HTMLElement.prototype as Partial<HTMLElement>).releasePointerCapture;
  });

  it("moves shelves only while they are being rearranged, and says how to stop", async () => {
    // vaul claims the pointer on press and jsdom has no pointer capture.
    HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
    HTMLElement.prototype.setPointerCapture = vi.fn();
    HTMLElement.prototype.releasePointerCapture = vi.fn();
    render(<PlayersPage />);
    const settings = () => userEvent.click(screen.getByRole("button", { name: /^sort and filter/i })); // prettier-ignore
    const movers = () => screen.queryAllByRole("button", { name: /^move .* (up|down)$/i });
    expect(movers()).toHaveLength(0);

    await settings();
    await userEvent.click(await screen.findByRole("button", { name: "Rearrange shelves" }));
    // The closed sheet keeps the rest of the page aria-hidden until its exit
    // animation ends, which jsdom never plays.
    finishSheetExit();
    expect(movers().length).toBeGreaterThan(0);

    // Not with shelves out of sight: they would be moved past without anybody seeing it.
    await userEvent.click(screen.getByRole("button", { name: "Find in your vault" }));
    await userEvent.type(screen.getByRole("searchbox"), "gazebo");
    expect(movers()).toHaveLength(0);
    await userEvent.clear(screen.getByRole("searchbox"));
    expect(movers().length).toBeGreaterThan(0);

    await settings();
    await userEvent.click(await screen.findByRole("button", { name: "Done rearranging" }));
    finishSheetExit();
    expect(movers()).toHaveLength(0);
  });
});

// Pinning lifts a card to the top of the page, so the tap that did it says where
// it went. Unpinning sends the card back to a shelf in view and stays silent.
describe("the toast on pinning a card", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setVaultFavourites([]);
    toast.mockClear();
  });
  afterEach(() => setVaultFavourites([]));

  type PinToast = [string, { id: string; action: { label: string; onClick: () => void } }];
  const lastToast = () => toast.mock.calls.at(-1) as PinToast;
  const pin = (name: string) => screen.getByRole("button", { name: new RegExp(`^Add ${name}`) });
  const unpin = (name: string) =>
    screen.getByRole("button", { name: new RegExp(`^Remove ${name}`) });

  it("says where the card went and offers Undo", async () => {
    render(<PlayersPage />);
    await userEvent.click(pin("The Gazebo"));

    expect(toast).toHaveBeenCalledTimes(1);
    const [text, opts] = lastToast();
    expect(text).toBe("Added to favorites");
    expect(opts.action.label).toBe("Undo");
  });

  it("unpins that card when Undo is tapped", async () => {
    render(<PlayersPage />);
    await userEvent.click(pin("The Gazebo"));
    expect(unpin("The Gazebo")).toBeVisible();

    act(() => lastToast()[1].action.onClick());

    expect(pin("The Gazebo")).toBeVisible();
  });

  it("stays silent on unpin", async () => {
    render(<PlayersPage />);
    await userEvent.click(pin("The Gazebo"));
    toast.mockClear();
    await userEvent.click(unpin("The Gazebo"));

    expect(toast).not.toHaveBeenCalled();
  });

  it("never re-pins on Undo after the card was unpinned by hand", async () => {
    render(<PlayersPage />);
    await userEvent.click(pin("The Gazebo"));
    const { action } = lastToast()[1];
    await userEvent.click(unpin("The Gazebo"));

    act(() => action.onClick());

    expect(pin("The Gazebo")).toBeVisible();
  });

  it("lets an older Undo remove only its own card, never a pin made after it", async () => {
    // Undo reads the pins at tap time; a stale closure would unpin everything since.
    render(<PlayersPage />);
    await userEvent.click(pin("The Gazebo"));
    const undoGazebo = lastToast()[1].action;
    await userEvent.click(pin("Gary The Grill"));

    act(() => undoGazebo.onClick());

    expect(pin("The Gazebo")).toBeVisible();
    expect(unpin("Gary The Grill")).toBeVisible();
  });

  it("reuses one toast id so rapid pins replace rather than stack", async () => {
    render(<PlayersPage />);
    await userEvent.click(pin("The Gazebo"));
    await userEvent.click(pin("Gary The Grill"));

    expect(toast).toHaveBeenCalledTimes(2);
    expect(toast.mock.calls[0][1].id).toBe(toast.mock.calls[1][1].id);
  });
});
