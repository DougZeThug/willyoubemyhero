// The introduction over /tv and /live. What it must never do is stand in front of a running clock,
// or stay up. Criteria are numbered as in the plan ("AC 5" and so on).
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntroductionScreen } from "./introduction-screen";
import type { useEventBundle } from "@/hooks/use-event-bundle";
import { sendFromHere } from "@/lib/intro-press";
import { EVENT_ID, makeBundle, makeParticipant, resetFixtureIds } from "@/test/fixtures";
import {
  engine,
  hearIntroduction,
  loadIntroAhead,
  loadIntroEngine,
  loadIntroFilm,
  openIntroduction,
  resetIntroductions,
} from "@/test/introductions";
import { setMatchMedia } from "@/test/setup";

vi.mock("@/lib/intro-channel", () => import("@/test/introductions"));
vi.mock("@/lib/intro.functions", () => import("@/test/introductions"));
vi.mock("@/lib/intro-films", () => import("@/test/introductions"));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: (fn: unknown) => fn,
}));

type Feed = ReturnType<typeof useEventBundle>;
type Props = Parameters<typeof IntroductionScreen>[0];

const ALICE = "ep-alice";
const BOB = "ep-bob";
const FILM = "https://bucket/alice.webp.intro.webp?token=one";
const refetch = vi.fn<() => Promise<void>>();

function feedOf(over: { alice?: string; bob?: string; failed?: string[] } & Partial<Feed> = {}) {
  const { alice = "queued", bob = "queued", failed = [], ...rest } = over;
  const person = (id: string, name: string, participation_status: string, order: number) => ({
    ...makeParticipant({ id, participation_status, running_order: order }),
    participant: { id: `p-${id}`, name, nickname: null, fantasy_team_name: "Byte Club" },
  });
  // A roster that could not be read comes back empty, as getEventBundle sends it.
  const participants = failed.includes("event_participants")
    ? []
    : [person(ALICE, "Alice Ace", alice, 1), person(BOB, "Bob Bison", bob, 2)];
  return {
    bundle: makeBundle({ participants: participants as never, failed }),
    failedTables: failed,
    error: null,
    retrying: false,
    refetch,
    ...rest,
  } as unknown as Feed;
}

const front = (intro?: string) => ({
  thumb: "/alice-thumb.webp",
  medium: "/alice-medium.webp",
  large: "/alice.webp",
  ...(intro ? { intro } : {}),
});
const cards = { [ALICE]: { front: front(FILM), back: null } };

function show(over: Partial<Props> = {}) {
  const props: Props = { eventId: EVENT_ID, feed: feedOf(), cards, audio: null, ...over };
  const view = render(<IntroductionScreen {...props} />);
  return {
    ...view,
    now: (next: Partial<Props>) => view.rerender(<IntroductionScreen {...props} {...next} />),
  };
}
const dialog = () => screen.queryByRole("dialog");
const canvas = () => document.querySelector("canvas");
/** In slices: the timer one stage sets only exists once React has drawn that stage. */
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 50) {
    await act(() => vi.advanceTimersByTimeAsync(Math.min(50, left)));
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  resetFixtureIds();
  resetIntroductions();
  refetch.mockReset().mockResolvedValue();
  loadIntroAhead.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("playing an introduction", () => {
  it("says who it is at once, plays the film, holds its last frame three seconds and leaves", async () => {
    let arrives: (film: unknown) => void = () => undefined;
    loadIntroFilm.mockReturnValueOnce(
      new Promise((resolve) => {
        arrives = resolve;
      }),
    );
    show();
    await hearIntroduction(ALICE);
    expect(dialog()).toHaveAccessibleName("Introducing Alice Ace");
    expect(dialog()).toHaveAttribute("aria-modal", "true");
    expect(dialog()).toHaveTextContent("IntroducingAlice Ace");
    expect(dialog()).toHaveFocus();
    expect(engine.film.play).not.toHaveBeenCalled();

    await act(async () => arrives({ meta: { W: 560, H: 784 } }));
    expect(engine.film.play).toHaveBeenCalledTimes(1);

    await pass(9_300);
    act(() => engine.last().onEnd());
    await pass(2_900);
    expect(canvas()).toBeInTheDocument();
    await pass(400);
    expect(dialog()).toBeNull();
    expect(engine.film.dispose).toHaveBeenCalledTimes(1);
  });

  it("gives the film the page's sound, and none on a page without", async () => {
    const audio = { state: "running" } as AudioContext;
    show({ audio });
    await hearIntroduction(ALICE);
    expect(engine.last().audio).toBe(audio);
  });

  it.each([
    ["a tap", () => fireEvent.click(screen.getByRole("dialog"))],
    ["Escape", () => fireEvent.keyDown(document.body, { key: "Escape" })],
  ])("%s ends it, but not one meant for the page before it", async (_label, dismiss) => {
    show();
    await hearIntroduction(ALICE);
    await pass(300);
    dismiss();
    await pass(500);
    expect(dialog()).toBeInTheDocument();
    dismiss();
    await pass(250);
    expect(dialog()).toBeNull();
  });

  it("starts over for a newer introduction", async () => {
    show();
    await hearIntroduction(ALICE);
    await hearIntroduction(BOB);
    expect(dialog()).toHaveAccessibleName("Introducing Bob Bison");
    expect(engine.film.dispose).toHaveBeenCalledTimes(1);
  });

  it("waits for a finish still being celebrated, and gives way to one that comes in behind it", async () => {
    const { now } = show({ hold: true });
    await hearIntroduction(ALICE);
    expect(dialog()).toBeNull();
    now({ hold: false });
    expect(dialog()).toBeInTheDocument();
    now({ hold: true });
    expect(dialog()).toBeNull();
    await pass(4_200);
    now({ hold: false });
    expect(dialog()).toBeInTheDocument();
  });

  it("goes when the tab does, and is not still at it when somebody comes back", async () => {
    show();
    await hearIntroduction(ALICE);
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(dialog()).toBeNull();
    hidden.mockRestore();
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(dialog()).toBeNull();
  });
});

describe("AC 5: never over a running clock", () => {
  const badNews: [string, () => Feed][] = [
    ["somebody is on the clock", () => feedOf({ bob: "running" })],
    ["the athlete themselves is on the clock", () => feedOf({ alice: "running" })],
    ["the roster could not be read", () => feedOf({ failed: ["event_participants"] })],
    ["the read failed", () => feedOf({ error: new Error("offline") })],
    ["the read failed and is being tried again", () => feedOf({ retrying: true })],
  ];

  it.each(badNews)("does not start while %s", async (_label, feed) => {
    show({ feed: feed() });
    await hearIntroduction(ALICE);
    expect(dialog()).toBeNull();
    expect(loadIntroEngine).not.toHaveBeenCalled();
    // And does not come up ten minutes later, over somebody else's run-up.
    await pass(11_000);
    expect(dialog()).toBeNull();
  });

  it.each(badNews)(
    "is gone in the same render that says %s, and does not come back",
    async (_label, feed) => {
      const { now } = show();
      await hearIntroduction(ALICE);
      expect(dialog()).toBeInTheDocument();
      now({ feed: feed() });
      expect(dialog()).toBeNull();
      expect(canvas()).toBeNull();
      expect(engine.film.dispose).toHaveBeenCalledTimes(1);
      now({ feed: feedOf() });
      expect(dialog()).toBeNull();
    },
  );

  it("asks again when its own roster is behind the server's, and opens on the answer", async () => {
    const { now } = show({ feed: feedOf({ bob: "running" }) });
    await hearIntroduction(ALICE);
    expect(refetch).toHaveBeenCalledTimes(1);
    now({ feed: feedOf({ bob: "finished" }) });
    expect(dialog()).toHaveAccessibleName("Introducing Alice Ace");
  });

  it("does not introduce somebody it has never heard of", async () => {
    show();
    await hearIntroduction("ep-nobody");
    expect(dialog()).toBeNull();
  });
});

describe("AC 6: reading the roster while it is up", () => {
  it("reads it every two seconds, and no more once it has closed", async () => {
    show();
    await pass(10_000);
    expect(refetch).not.toHaveBeenCalled();
    await hearIntroduction(ALICE);
    await pass(6_100);
    expect(refetch).toHaveBeenCalledTimes(3);

    fireEvent.keyDown(document.body, { key: "Escape" });
    await pass(300);
    expect(dialog()).toBeNull();
    refetch.mockClear();
    await pass(20_000);
    expect(refetch).not.toHaveBeenCalled();
  });

  it("does not ask again over a read that is still out", async () => {
    refetch.mockReturnValue(new Promise(() => undefined));
    show();
    await hearIntroduction(ALICE);
    await pass(8_000);
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});

describe("AC 7: gone by a deadline whatever the engine does", () => {
  const never = () => new Promise<never>(() => undefined);
  // Four seconds of waiting, five of the still card and the way out; or a film that does not end.
  it.each<[string, () => unknown, number]>([
    ["never loads", () => loadIntroEngine.mockImplementation(never), 9_300],
    [
      "cannot be loaded",
      () => loadIntroEngine.mockRejectedValue(new Error("chunk is gone")),
      5_300,
    ],
    ["is never ready", () => engine.createIntroFilm.mockImplementation(never), 9_300],
    ["throws", () => engine.createIntroFilm.mockRejectedValue(new Error("shader")), 5_300],
    ["has no film", () => engine.createIntroFilm.mockResolvedValue(null), 5_300],
    ["stops drawing and never says it ended", () => undefined, 11_300],
  ])("when it %s", async (_label, breakIt, goneBy) => {
    breakIt();
    show();
    await hearIntroduction(ALICE);
    await pass(goneBy - 500);
    expect(dialog()).toBeInTheDocument();
    await pass(500);
    expect(dialog()).toBeNull();
    expect(canvas()).toBeNull();
  });

  it("when it loses its context half way: the card stands in for the rest", async () => {
    show();
    await hearIntroduction(ALICE);
    await pass(3_000);
    act(() => engine.last().onLost());
    expect(canvas()).toBeNull();
    expect(dialog()?.querySelector("img")).toHaveAttribute("src", "/alice.webp");
    await pass(5_300);
    expect(dialog()).toBeNull();
  });

  it("disposes of a film that turned up after it had closed", async () => {
    let arrives: (made: typeof engine.film) => void = () => undefined;
    engine.createIntroFilm.mockReturnValueOnce(
      new Promise((resolve) => {
        arrives = resolve;
      }),
    );
    show();
    await hearIntroduction(ALICE);
    await pass(9_300);
    expect(dialog()).toBeNull();
    await act(async () => arrives(engine.film));
    expect(engine.film.play).not.toHaveBeenCalled();
    expect(engine.film.dispose).toHaveBeenCalledTimes(1);
  });
});

describe("AC 8: the card standing still", () => {
  it.each<[string, () => Partial<Props>]>([
    ["there is no film", () => ({ cards: { [ALICE]: { front: front(), back: null } } })],
    [
      "the device asks for less motion",
      () => {
        setMatchMedia((query) => query.includes("prefers-reduced-motion"));
        return {};
      },
    ],
    [
      "there is no WebGL2",
      () => {
        vi.unstubAllGlobals();
        return {};
      },
    ],
  ])("when %s: five seconds, and the engine is never asked for", async (_label, setUp) => {
    show(setUp());
    await hearIntroduction(ALICE);
    expect(dialog()).toHaveTextContent("IntroducingAlice AceByte Club");
    expect(dialog()?.querySelector("img")).toHaveAttribute("src", "/alice.webp");
    await pass(4_900);
    expect(dialog()).toBeInTheDocument();
    await pass(400);
    expect(dialog()).toBeNull();
    expect(loadIntroEngine).not.toHaveBeenCalled();
    expect(loadIntroFilm).not.toHaveBeenCalled();
    expect(loadIntroAhead).not.toHaveBeenCalled();
  });

  it("does without a picture for an athlete whose card is not up yet", async () => {
    show({ cards: {} });
    await hearIntroduction(BOB);
    expect(dialog()).toHaveTextContent("IntroducingBob BisonByte Club");
    expect(dialog()?.querySelector("img")).toBeNull();
  });
});

describe("AC 9: the device that pressed Introduce", () => {
  it("does not open it, whether the broadcast comes before the answer or after", async () => {
    show();
    let answer: (value: unknown) => void = () => undefined;
    const sending = sendFromHere(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await hearIntroduction(ALICE);
    answer({ ok: true });
    await sending;
    await pass(14_000);
    await hearIntroduction(ALICE);
    expect(openIntroduction).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it("plays the next one somebody else sends", async () => {
    show();
    await sendFromHere(async () => ({ ok: true }));
    await pass(15_100);
    await hearIntroduction(ALICE);
    expect(dialog()).toBeInTheDocument();
  });
});

describe("fetching the next athlete's film ahead of time", () => {
  it("fetches the one shown as up next", () => {
    show();
    expect(loadIntroAhead.mock.calls).toEqual([[FILM]]);
  });

  it.each<[string, () => Partial<Props>]>([
    ["somebody is on the clock", () => ({ feed: feedOf({ alice: "running" }) })],
    ["next up has no film", () => ({ feed: feedOf({ alice: "finished" }) })],
  ])("fetches nothing while %s", (_label, setUp) => {
    show(setUp());
    expect(loadIntroAhead).not.toHaveBeenCalled();
  });

  it("waits until somebody looks at the screen", () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    show();
    expect(loadIntroAhead).not.toHaveBeenCalled();
    hidden.mockRestore();
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(loadIntroAhead).toHaveBeenCalledWith(FILM);
  });
});
