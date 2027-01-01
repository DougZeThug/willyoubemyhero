// The `?vs=` share link must land on the head-to-head. The `comparing` flag is seeded once at
// mount, while the card is still locked loading the collection, so this pins the sheet across that.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { Route } from "./players.$id";
import { setTiltWanted } from "@/lib/gyro";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import type { CollectionTrophy } from "@/lib/collection-trophies";
import { createQueryWrapper } from "@/test/query";
import { resetIntroductions } from "@/test/introductions";
import { EVENT_ID, makeBundle, makeParticipant, resetFixtureIds, uuid } from "@/test/fixtures";

/** The page off the route, not a default export: a second export defeats code splitting and pulls
 * this route into every bundle. `createFileRoute` is mocked, so this is the page. */
const PlayerCardPage = (Route as unknown as { component: () => ReactNode }).component;

const search = vi.hoisted(() => vi.fn(() => ({}) as Record<string, unknown>));
const params = vi.hoisted(() => vi.fn(() => ({ id: "" })));
const useMyCollection = vi.hoisted(() => vi.fn());
const navigate = vi.hoisted(() => vi.fn());
/** What the vault left on the history entry: its shelf, in the order it was showing. */
const binder = vi.hoisted(() => ({ current: undefined as string[] | undefined, amongSets: false }));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    Link: (props: { to: string; children: ReactNode }) => <a href={props.to}>{props.children}</a>,
    useNavigate: () => navigate,
    useRouterState: (opts: { select: (s: unknown) => unknown }) =>
      opts.select({ location: { state: { binder: binder.current, amongSets: binder.amongSets } } }),
    useRouter: () => ({ history: { back: vi.fn() } }),
    useCanGoBack: () => false,
    createFileRoute: () => (opts: Record<string, unknown>) => ({
      ...opts,
      useSearch: () => search(),
      useParams: () => params(),
    }),
  };
});

vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useServerFn: (fn: unknown) => fn };
});

// The sheet itself is a vaul drawer and is not what is under test — what is
// under test is whether this page ever tells it to open.
const compareProps = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock("@/components/card-compare", () => ({
  CardCompare: (props: Record<string, unknown>) => {
    compareProps.current = props;
    return <div data-testid="card-compare" data-open={String(props.open)} />;
  },
}));

// What the page hands its own card, which is the contract with the viewer over it. The real card
// still renders.
const pageCard = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock("@/components/holo-card", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/holo-card")>();
  return {
    ...actual,
    HoloCard: (props: React.ComponentProps<typeof actual.HoloCard>) => {
      // The viewer's own is on a page that scrolls as well, and always has a word for a tap.
      if (props.gestures?.pageScroll && !("clickLabel" in props)) pageCard.current = props;
      return <actual.HoloCard {...props} />;
    },
  };
});
vi.mock("@/lib/gyro", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/gyro")>()),
  hasLiveGyro: () => Promise.resolve(true),
}));

const bundleRef = vi.hoisted(() => ({ current: null as ReturnType<typeof makeBundle> | null }));
vi.mock("@/hooks/use-event-bundle", () => ({
  useEventBundle: () => ({
    event: { id: EVENT_ID, name: "Draft Combine", year: 2026, active: true },
    bundle: bundleRef.current,
    error: null,
    loading: false,
    realtimeDegraded: false,
    refetch: vi.fn(() => Promise.resolve()),
  }),
}));

vi.mock("@/hooks/use-my-collection", () => ({
  useMyCollection: (...args: unknown[]) => useMyCollection(...args),
}));

const cardUrls = vi.hoisted(() => ({ data: undefined as Record<string, unknown> | undefined }));
vi.mock("@/lib/intro-films", () => import("@/test/introductions"));
vi.mock("@/hooks/use-photo-urls", () => ({
  useEventCardUrls: () => cardUrls,
  useEventCardBack: () => ({ data: undefined }),
  useEventPhotoUrls: () => ({ data: undefined }),
}));
const secrets = vi.hoisted(() => ({
  current: { data: { cards: [] as object[] }, isLoading: false } as object,
}));
vi.mock("@/hooks/use-back-step", () => import("@/test/back-step"));
const spares = vi.hoisted(() => ({ data: undefined as object | undefined }));
vi.mock("@/hooks/use-trades", () => ({ useTradeSpares: () => spares }));
vi.mock("@/hooks/use-daily-secret", () => ({
  useSecretActor: () => "m:me",
  useMySecrets: () => secrets.current,
}));
// The pack is somebody else's test; here it is only never known.
vi.mock("@/hooks/use-pack-today", () => ({
  usePackToday: () => ({
    status: undefined,
    progress: { state: "loading", left: 0, now: 0 },
    step: { kind: "checking" },
    nextPackAt: null,
  }),
}));
vi.mock("@/hooks/use-card-pulls", () => ({ useCardPullCounts: () => ({ data: undefined }) }));
const trophies = vi.hoisted(() => ({ current: [] as CollectionTrophy[] }));
vi.mock("@/hooks/use-collection-trophies", () => ({
  useCollectionTrophies: () => ({ data: { trophies: trophies.current } }),
}));
vi.mock("@/hooks/use-event-social", () => ({
  useEventSocial: () => ({ data: undefined, reactions: [], comments: [], degraded: false }),
  useEventAwards: () => ({ data: undefined, byParticipant: new Map() }),
}));
vi.mock("@/hooks/use-recent-acquisitions", () => ({
  useRecentAcquisitions: () => ({ data: undefined }),
}));
vi.mock("@/hooks/use-reveal-cue", () => ({ useRevealCue: () => ({ cue: null, seen: vi.fn() }) }));
vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useQueryClient: () => ({ invalidateQueries: vi.fn() }) };
});

const session = vi.hoisted(() => ({ current: null as { participantId: string } | null }));
vi.mock("@/lib/member-token", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useMemberSession: () => session.current };
});

vi.mock("@/lib/share-card", () => ({
  renderCardPng: vi.fn(() => Promise.resolve(new File([], "card.png"))),
  shareFile: vi.fn(() => Promise.resolve("shared")),
  saveFile: vi.fn(),
  waitForPaint: vi.fn(() => Promise.resolve()),
}));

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

/** Two players on the roster, so there is somebody to compare against. */
function setupRoster() {
  const alice = makeParticipant({
    running_order: 1,
    participant: { id: uuid(), name: "Alice", nickname: null },
  });
  const bob = makeParticipant({
    running_order: 2,
    participant: { id: uuid(), name: "Bob", nickname: null },
  });
  bundleRef.current = makeBundle({ participants: [alice, bob] });
  return { alice, bob };
}

/** The collection as it reads before and after the local store settles. */
function collectionOnce(ids: string[]) {
  const collection = Object.fromEntries(
    ids.map((cardId) => [cardId, { eventParticipantId: cardId, pulledAt: 1, count: 1 }]),
  );
  return {
    settling: {
      collection: {},
      collectedCount: 0,
      ready: false,
      countKnown: false,
      markCollected: vi.fn(),
    },
    settled: {
      collection,
      collectedCount: ids.length,
      ready: true,
      countKnown: true,
      markCollected: vi.fn(),
    },
  };
}

describe("a card opened from a ?vs= link", () => {
  beforeEach(() => {
    resetFixtureIds();
    compareProps.current = null;
    search.mockReturnValue({});
    // The filmstrip scrolls the current card into view; jsdom has no scrollTo.
    Element.prototype.scrollTo = vi.fn();
  });

  afterEach(() => {
    delete (Element.prototype as Partial<Element>).scrollTo;
  });

  it("has the head-to-head up once the collection has settled", () => {
    // The card is locked on every load's first frame; the lock fallback threw the seed away for
    // good.
    const { alice, bob } = setupRoster();
    params.mockReturnValue({ id: alice.id });
    search.mockReturnValue({ vs: bob.id });
    const states = collectionOnce([alice.id, bob.id]);

    useMyCollection.mockReturnValue(states.settling);
    const { rerender } = render(<PlayerCardPage />);
    expect(screen.getByTestId("card-compare")).toHaveAttribute("data-open", "false");

    useMyCollection.mockReturnValue(states.settled);
    rerender(<PlayerCardPage />);

    expect(screen.getByTestId("card-compare")).toHaveAttribute("data-open", "true");
    // And with the opponent already picked, so it is the head-to-head rather
    // than the roster picker.
    expect(compareProps.current?.right).toMatchObject({ id: bob.id });
  });

  it("stays shut on a card this device does not hold", () => {
    // The rule the lock fallback exists for, unchanged: the sheet and the
    // greyed-out chip underneath it have to agree.
    const { alice, bob } = setupRoster();
    params.mockReturnValue({ id: alice.id });
    search.mockReturnValue({ vs: bob.id });
    const states = collectionOnce([bob.id]);

    useMyCollection.mockReturnValue(states.settling);
    const { rerender } = render(<PlayerCardPage />);
    useMyCollection.mockReturnValue(states.settled);
    rerender(<PlayerCardPage />);

    expect(screen.getByTestId("card-compare")).toHaveAttribute("data-open", "false");
  });

  it("stays shut with no ?vs= on the URL", () => {
    const { alice, bob } = setupRoster();
    params.mockReturnValue({ id: alice.id });
    const states = collectionOnce([alice.id, bob.id]);

    useMyCollection.mockReturnValue(states.settling);
    const { rerender } = render(<PlayerCardPage />);
    useMyCollection.mockReturnValue(states.settled);
    rerender(<PlayerCardPage />);

    expect(screen.getByTestId("card-compare")).toHaveAttribute("data-open", "false");
  });
});

describe("the page card while the viewer is over it", () => {
  beforeEach(() => {
    resetFixtureIds();
    pageCard.current = null;
    Element.prototype.scrollTo = vi.fn();
  });
  afterEach(() => {
    act(() => setTiltWanted(false));
    delete (Element.prototype as Partial<Element>).scrollTo;
  });

  it("stops leaning and puts its light out, and takes both back after", async () => {
    const { alice } = setupRoster();
    params.mockReturnValue({ id: alice.id });
    search.mockReturnValue({});
    useMyCollection.mockReturnValue(collectionOnce([alice.id]).settled);
    setTiltWanted(true);

    const on = { interactive: true, gestures: { gyro: true } };
    const { rerender } = render(<PlayerCardPage />, { wrapper: createQueryWrapper().wrapper });
    await waitFor(() => expect(pageCard.current).toMatchObject(on));

    search.mockReturnValue({ view: 1 });
    rerender(<PlayerCardPage />);
    expect(screen.getByTestId("card-viewer")).toBeInTheDocument();
    expect(pageCard.current).toMatchObject({ interactive: false });
    expect(pageCard.current?.gestures).not.toHaveProperty("gyro");

    search.mockReturnValue({});
    rerender(<PlayerCardPage />);
    await waitFor(() => expect(pageCard.current).toMatchObject(on));
  });
});

describe("what a player has finished", () => {
  beforeEach(() => {
    resetFixtureIds();
    Element.prototype.scrollTo = vi.fn();
  });
  afterEach(() => {
    trophies.current = [];
    delete (Element.prototype as Partial<Element>).scrollTo;
  });
  const show = () => {
    const { alice, bob } = setupRoster();
    params.mockReturnValue({ id: alice.id });
    const set = { completedOn: "2026-09-04", via: "packs" as const };
    trophies.current = [
      { ...set, participantId: alice.participant_id, collection: "pets", label: "Pets", size: 9 },
      { ...set, participantId: bob.participant_id, collection: "wags", label: "Partners", size: 5 },
    ];
    useMyCollection.mockReturnValue(collectionOnce([alice.id]).settled);
    render(<PlayerCardPage />);
  };

  it("is under a word for what it is, with what the number counts", () => {
    show();
    const sets = screen.getByRole("region", { name: "Sets finished" });
    expect(within(sets).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Pets · 9 cards"]); // prettier-ignore
    expect(screen.queryByRole("region", { name: "Awards" })).not.toBeInTheDocument();
  });
});

describe("AC 14: the introduction on a player's page", () => {
  beforeEach(() => {
    resetFixtureIds();
    resetIntroductions();
    Element.prototype.scrollTo = vi.fn();
    search.mockReturnValue({});
  });
  afterEach(() => {
    cardUrls.data = undefined;
    vi.unstubAllGlobals();
    delete (Element.prototype as Partial<Element>).scrollTo;
  });

  /** Alice has a film. This device holds the cards named. */
  function openAlice(holds: "alice" | "bob") {
    const { alice, bob } = setupRoster();
    params.mockReturnValue({ id: alice.id });
    const front = { thumb: null, medium: null, large: "/a.webp", intro: "/a.webp.intro.webp" };
    cardUrls.data = { [alice.id]: { front, back: null } };
    useMyCollection.mockReturnValue(
      collectionOnce([holds === "alice" ? alice.id : bob.id]).settled,
    );
    render(<PlayerCardPage />, { wrapper: createQueryWrapper().wrapper });
  }
  const chip = () => screen.queryByRole("button", { name: "Introduction" });

  it("is offered on a card this device holds, plays over the page and comes back to the chip", async () => {
    openAlice("alice");
    fireEvent.click(chip() as HTMLElement);
    expect(screen.getByRole("dialog", { name: "Introducing Alice" })).toBeInTheDocument();
    // Out of reach behind it, and out of the light.
    expect(chip()?.closest("[inert]")).not.toBeNull();
    expect(pageCard.current).toMatchObject({ interactive: false });

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Introducing Alice" })).toBeNull();
    expect(chip()).toHaveFocus();
    expect(pageCard.current).toMatchObject({ interactive: true });
    // Let the engine's promises land on a page that has moved on.
    await act(async () => undefined);
  });

  it("is not offered on one it has not packed, film or no film", () => {
    openAlice("bob");
    expect(chip()).toBeNull();
    expect(screen.getByRole("button", { name: "View full screen" })).toBeInTheDocument();
  });
});

describe("putting this card in the Showcase", () => {
  const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEYS.showcase) ?? "null");
  /** Four cards held, Alice's open. Whatever was chosen before is under this event's key. */
  function openAlice(chosen: string[] | null) {
    const people = ["Alice", "Bob", "Carol", "Dave"].map((name, i) =>
      makeParticipant({ running_order: i + 1, participant: { id: uuid(), name, nickname: null } }),
    );
    const id = (name: string) => `p:${people.find((p) => p.participant?.name === name)?.id}`;
    bundleRef.current = makeBundle({ participants: people });
    params.mockReturnValue({ id: people[0]?.id });
    // Dave's came last, then Carol's, then Bob's, then Alice's.
    const settled = collectionOnce(people.map((p) => p.id)).settled;
    people.forEach((p, i) => (settled.collection[p.id].pulledAt = i));
    useMyCollection.mockReturnValue(settled);
    const pins = chosen && { [`m:me|${EVENT_ID}`]: chosen };
    localStorage.setItem(STORAGE_KEYS.showcase, JSON.stringify({ v: 1, pins: pins ?? {} }));
    window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEYS.showcase }));
    render(<PlayerCardPage />, { wrapper: createQueryWrapper().wrapper });
    return id;
  }
  const put = () => fireEvent.click(screen.getByRole("button", { name: "Add to Showcase" }));
  const up = () => stored().pins[`m:me|${EVENT_ID}`];

  beforeEach(() => {
    resetFixtureIds();
    Element.prototype.scrollTo = vi.fn();
    search.mockReturnValue({});
    secrets.current = { data: { cards: [] }, isLoading: false };
  });
  afterEach(() => {
    localStorage.clear();
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    delete (Element.prototype as Partial<Element>).scrollTo;
  });

  it("asks which of the three the vault was suggesting it stands in for", async () => {
    const id = openAlice(null);
    put();
    expect(up()).toBeUndefined();
    fireEvent.click(await screen.findByRole("button", { name: "Take Carol off" }));
    expect(up()).toEqual([id("Dave"), id("Alice"), id("Bob")]);
    fireEvent.click(screen.getByRole("button", { name: "Undo", hidden: true }));
    expect(up()).toEqual([id("Dave"), id("Carol"), id("Bob")]);
  });

  it("does not turn to the next player under that question", async () => {
    openAlice(null);
    put();
    await screen.findByRole("dialog", { name: "Which card comes off?" });
    navigate.mockClear();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(navigate).not.toHaveBeenCalled();
  });

  it("takes the place of a card since traded away, not of one that is still here", () => {
    const id = openAlice(["p:gone", "p:gone-too"]);
    put();
    expect(up()).toEqual([id("Alice")]);
  });

  it("leaves a secret on display where it is when the secrets could not be read", () => {
    secrets.current = { data: undefined, isLoading: false };
    const id = openAlice(["s:dog", "p:gone"]);
    put();
    expect(up()).toEqual(["s:dog", id("Alice")]);
  });

  it("waits for the secrets before it changes anything", () => {
    secrets.current = { data: undefined, isLoading: true };
    openAlice(null);
    expect(screen.getByRole("button", { name: "Add to Showcase" })).toBeDisabled();
  });
});

describe("which card is next to this one", () => {
  /** Printed one to four in running order. */
  function openCarol(shelf?: (id: (name: string) => string) => string[]) {
    const people = ["Alice", "Bob", "Carol", "Dave"].map((name, i) =>
      makeParticipant({ running_order: i + 1, participant: { id: uuid(), name, nickname: null } }),
    );
    const id = (name: string) => people.find((p) => p.participant?.name === name)?.id ?? "";
    bundleRef.current = makeBundle({ participants: people });
    params.mockReturnValue({ id: id("Carol") });
    useMyCollection.mockReturnValue(collectionOnce(people.map((p) => p.id)).settled);
    binder.current = shelf?.(id);
    render(<PlayerCardPage />, { wrapper: createQueryWrapper().wrapper });
    return id;
  }
  const beside = (word: string) => screen.getByRole("button", { name: new RegExp(`^${word}: `) });

  beforeEach(() => {
    resetFixtureIds();
    navigate.mockReset();
    search.mockReturnValue({});
    Element.prototype.scrollTo = vi.fn();
  });
  afterEach(() => {
    binder.current = undefined;
    binder.amongSets = false;
    delete (Element.prototype as Partial<Element>).scrollTo;
  });

  it("is the next one on the shelf it was tapped on, and is counted there", () => {
    // Sorted by name backwards and filtered down to three.
    const id = openCarol((of) => [of("Dave"), of("Carol"), of("Alice")]);
    expect(beside("Next")).toHaveAccessibleName("Next: Alice");
    expect(beside("Previous")).toHaveAccessibleName("Previous: Dave");
    expect(screen.getByText("2 / 3")).toBeInTheDocument();
    // The number on the card is its own, and is said to be.
    expect(screen.getByText("Roster No. 3")).toBeInTheDocument();

    fireEvent.click(beside("Next"));
    expect(navigate).toHaveBeenCalledWith(
      // `state: true` is what keeps the shelf for the card after this one.
      expect.objectContaining({ params: { id: id("Alice") }, state: true }),
    );
  });

  it.each<[string, ((of: (name: string) => string) => string[]) | undefined]>([
    ["a link in the chat, with no shelf behind it", undefined],
    ["a shelf that does not have this card", (of) => [of("Dave"), of("Alice")]],
  ])("is the roster's own order for %s", (_, shelf) => {
    openCarol(shelf);
    expect(beside("Next")).toHaveAccessibleName("Next: Dave");
    expect(beside("Previous")).toHaveAccessibleName("Previous: Bob");
    expect(screen.getByText("3 / 4")).toBeInTheDocument();
  });

  it("says that it counts the roster where a search had found cards of the sets too", () => {
    search.mockReturnValue({ view: 1 });
    binder.amongSets = true;
    openCarol((of) => [of("Dave"), of("Carol"), of("Alice")]);
    expect(screen.getByTestId("card-viewer")).toHaveTextContent("Roster 2 / 3");
  });

  it("steps over a player who has left the roster since", () => {
    openCarol((of) => [of("Carol"), "gone", of("Bob")]);
    expect(beside("Next")).toHaveAccessibleName("Next: Bob");
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
  });
});

describe("a card in two finishes", () => {
  afterEach(() => (spares.data = undefined));

  it("shows both from its own page, which is out of reach behind them", async () => {
    resetFixtureIds();
    search.mockReturnValue({});
    const alice = makeParticipant({
      participant: { id: uuid(), name: "Alice", nickname: null },
    });
    bundleRef.current = makeBundle({ participants: [alice] });
    params.mockReturnValue({ id: alice.id });
    useMyCollection.mockReturnValue({
      ...collectionOnce([alice.id]).settled,
      collection: { [alice.id]: { count: 2, edition: "gold" } },
    });
    session.current = { participantId: "me" };
    const copy = (edition: string) => ({ eventParticipantId: alice.id, edition });
    spares.data = { ownedRoster: [copy("gold"), copy("standard")] };
    render(<PlayerCardPage />, { wrapper: createQueryWrapper().wrapper });

    const line = screen.getByRole("button", { name: /^View both · Standard and Gold/ });
    fireEvent.click(line);
    expect(line.closest("[inert]")).not.toBeNull();
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Alice, Gold");
    fireEvent.click(screen.getByRole("button", { name: "Next: Alice, Standard" }));
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Alice, Standard");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(line.closest("[inert]")).toBeNull();
    expect(line).toHaveFocus();
    session.current = null;
  });
});
