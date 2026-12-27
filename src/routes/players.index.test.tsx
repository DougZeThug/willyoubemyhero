// The vault's one exception to silence: a single mystery tile ending an open set, never two, never
// a number, never on a finished set. Two of those rules live at the render site.
import { finishSheetExit } from "@/test/sheet";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import PlayersPage from "./players.index";
import { rosterFavouriteId, setVaultFavourites } from "@/lib/vault-favourites";
import { setVaultLayout, type VaultFilter } from "@/lib/vault-layout";
import { engine, loadIntroFilm, resetIntroductions } from "@/test/introductions";
import { setMatchMedia } from "@/test/setup";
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
    Link: (props: { to: string; children: ReactNode; className?: string }) => (
      <a href={props.to} className={props.className}>
        {props.children}
      </a>
    ),
    useNavigate: () => vi.fn(),
  };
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

vi.mock("@/hooks/use-daily-secret", () => ({
  useSecretActor: () => "m:me",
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
vi.mock("@/hooks/use-recent-acquisitions", () => ({
  useRecentAcquisitions: () => ({ data: undefined }),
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
    markCollected: vi.fn(),
  });
  useMilestoneClaim.mockReturnValue({ milestoneReveal: null, claim: vi.fn(), claiming: false });
});

describe("the vault's summary line", () => {
  // `ready` is the collection's flag and the roster is a second request, so the
  // line used to print a count over a bundle that simply had not answered.
  const roster = () => [makeParticipant(), makeParticipant()];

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
    // point at — and a slot after it would contradict the plaque.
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

  it("stays on the same card after it is pinned from the viewer", async () => {
    // Pinning lifts the card out of its shelf into Favourites, which reorders the
    // list the viewer is reading. An index kept across that landed on a neighbour.
    await openGazebo();
    const viewer = within(screen.getByRole("dialog", { name: "The Gazebo" }));
    await userEvent.click(viewer.getByRole("button", { name: /^Pin The Gazebo/ }));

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
describe("why the roster shelf is empty", () => {
  const firstCard = makeParticipant();
  const secondCard = makeParticipant();

  /** Only the fields the vault reads; `count` is what a spare is made of. */
  const held = (id: string, count = 1) => ({
    eventParticipantId: id,
    pulledAt: 1,
    count,
    tier: "base",
  });

  function showRoster(filter: VaultFilter, collection: Record<string, unknown>, pinned: string[]) {
    // Before render: the page reads the stored filter, not a prop.
    setVaultLayout({ order: [], collapsed: [], sort: "name", filter, density: 2, view: "binder" });
    setVaultFavourites(pinned.map(rosterFavouriteId));
    // No secrets, so no secret shelf can stand in for the roster's own message.
    useMySecrets.mockReturnValue({ data: { cards: [], pulled: 0 } });
    useEventBundle.mockReturnValue(
      settledBundle({ bundle: makeBundle({ participants: [firstCard, secondCard] }) }),
    );
    useMyCollection.mockReturnValue({
      collection,
      collectedCount: Object.keys(collection).length,
      ready: true,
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
  it.each([
    ["every card is pinned", "all", both, both, "Every card is pinned to Favourites."],
    // firstCard is owned and pinned, secondCard is locked: the "owned" filter matches
    // firstCard, which is not on this shelf, so "Nothing packed yet" would be a lie.
    [
      "every matching card is pinned",
      "owned",
      [firstCard.id],
      [firstCard.id],
      "Every matching card is pinned to Favourites.",
    ],
    [
      "no spares yet",
      "spares",
      [firstCard.id],
      [],
      "No spares yet. A second copy of a card turns up here.",
    ],
    ["nothing is missing", "missing", both, [], "Nothing missing — you have packed every card."],
    ["to open today's pack", "owned", [], [], "Nothing packed yet. Open today's pack."],
  ] satisfies [string, VaultFilter, string[], string[], string][])(
    "says %s",
    (_, filter, owned, pinned, message) => {
      showRoster(filter, Object.fromEntries(owned.map((id) => [id, held(id)])), pinned);
      expect(screen.getByText(message)).toBeInTheDocument();
    },
  );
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
  const pin = (name: string) => screen.getByRole("button", { name: new RegExp(`^Pin ${name}`) });
  const unpin = (name: string) =>
    screen.getByRole("button", { name: new RegExp(`^Unpin ${name}`) });

  it("says where the card went and offers Undo", async () => {
    render(<PlayersPage />);
    await userEvent.click(pin("The Gazebo"));

    expect(toast).toHaveBeenCalledTimes(1);
    const [text, opts] = lastToast();
    expect(text).toBe("Pinned to Favourites");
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
