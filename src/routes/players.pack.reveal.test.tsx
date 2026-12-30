// How long a card holds before it turns, what is written down when it does, and what "Reveal all"
// waits for. The clock is the test here, so it is a fake one and its own file: the others are on
// real timers.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import PackPage from "./players.pack";
import { editionStyle } from "@/lib/card-edition";
import { setMatchMedia } from "@/test/setup";
import { leagueDay } from "@/lib/league-day";
import { AUTO_ARRIVE_MS, AUTO_STEP_MS } from "@/lib/pack-ceremony";
import type { PackRosterSlot, PackSecretSlot, PackSlot, PackStatus } from "@/lib/pack";
import { FIRST_STEP_MS, stepAt } from "@/lib/reveal-ladder";
import { BEAT_MS, FACE_LANDS_AT, FLIP_MS, SECRET_FLIP_MS } from "@/lib/stand-view";

const owned = vi.hoisted(() => ({
  secrets: 0,
  /** What getMySecrets says of the introductions, by card id. */
  films: {} as Record<string, string | undefined>,
  /** And what is beside the athletes' art, by roster id. */
  athletes: {} as Record<string, string>,
  filmsOn: true,
}));
const phone = vi.hoisted(() => ({ holder: "m:me" }));
/** The rung just claimed, which is what puts the streak reward over the pack. */
const claimed = vi.hoisted(() => ({ reveal: null as object | null }));
const openPack = vi.hoisted(() => vi.fn());
const loadPackState = vi.hoisted(() => vi.fn());
const collectCard = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const markCollected = vi.hoisted(() => vi.fn());

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useNavigate: () => vi.fn(),
    Link: (props: { to: string; children: ReactNode }) => <a href={props.to}>{props.children}</a>,
  };
});
vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useServerFn: (fn: unknown) => fn };
});
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: undefined }),
  useQueryClient: () => ({
    setQueryData: vi.fn(),
    cancelQueries: () => Promise.resolve(),
    invalidateQueries: () => Promise.resolve(),
    getQueryData: vi.fn(),
  }),
}));
vi.mock("@/lib/pack.functions", () => ({ openPack }));
const enter = vi.hoisted(() => vi.fn((..._: unknown[]) => ({ play: vi.fn(), leave: vi.fn() })));
vi.mock("@/lib/mascot/actor", () => ({ canDraw: () => true, atHand: () => false, enter }));
vi.mock("@/lib/card-confetti", () => ({
  burst: vi.fn(async () => {}),
  celebrate: vi.fn(async () => {}),
  celebrateCollection: vi.fn(async () => {}),
  celebrateSecret: vi.fn(async () => {}),
  celebrateUpgrade: vi.fn(async () => {}),
}));
vi.mock("@/lib/card-sfx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/card-sfx")>();
  return { ...actual, cardAudio: vi.fn(() => null), cue: vi.fn(), playEditionShine: vi.fn(), playReveal: vi.fn() }; // prettier-ignore
});
vi.mock("@/lib/intro-films", () => import("@/test/introductions"));
vi.mock("@/lib/introductions", () => ({
  get FILMS_AT_FIRST_PULL() {
    return owned.filmsOn;
  },
}));
vi.mock("@/lib/member-token", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const session = { participantId: "me", expiresAt: Number.MAX_SAFE_INTEGER, token: "m.me.x.y", name: null }; // prettier-ignore
  return { ...actual, clearMemberToken: vi.fn(), useMemberSession: () => session };
});
vi.mock("@/hooks/use-daily-secret", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useSecretActor: () => phone.holder,
    useMySecrets: () => ({
      data: { cards: Object.entries(owned.films).map(([id, intro]) => ({ id, intro })) },
    }),
  };
});
vi.mock("@/lib/device-id", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, deviceId: () => "device", usePackIdentity: () => phone.holder };
});
vi.mock("@/lib/card-collection", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, collectCard, loadPackState, savePackState: vi.fn(() => Promise.resolve()) };
});
vi.mock("@/hooks/use-event-bundle", async () => {
  const { EVENT_ID, makeBundle, makeParticipant } = await import("@/test/fixtures");
  const view = {
    event: { id: EVENT_ID, name: "Draft Combine", year: 2026, active: true },
    bundle: makeBundle({ participants: ["ep-1", "ep-2", "ep-3"].map((id) => makeParticipant({ id })) }), // prettier-ignore
    loading: false,
    error: null,
    failedTables: [] as string[],
    realtimeDegraded: false,
    refetch: vi.fn(() => Promise.resolve()),
  };
  return { useEventBundle: () => view };
});
vi.mock("@/hooks/use-my-collection", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const mine = { collection: {}, collectedCount: 0, packsOpened: 0, dupes: 0, firstPackOn: null, ready: true, isMember: true, markCollected }; // prettier-ignore
  return { ...actual, useMyCollection: () => mine };
});
vi.mock("@/hooks/use-photo-urls", () => ({
  useEventCardUrls: () => ({
    data: Object.fromEntries(
      Object.entries(owned.athletes).map(([id, intro]) => [id, { front: { original: `/${id}.webp`, intro }, back: null }]), // prettier-ignore
    ),
  }),
  useEventCardBack: () => ({ data: undefined }),
}));
vi.mock("@/hooks/use-guest-session", () => ({
  useEnsureGuestSession: () => ({ failed: false, retry: vi.fn() }),
}));
vi.mock("@/hooks/use-print-settled", () => ({ usePrintSettled: () => true }));
vi.mock("@/hooks/use-quiet-stage", () => import("@/test/quiet-stage"));
vi.mock("@/hooks/use-back-step", () => import("@/test/back-step"));
/** What the server says about today, on top of the collection. */
let said: Partial<PackStatus> = {};
vi.mock("@/hooks/use-pack-status", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, usePackStatus: () => ({ data: { secretsOwned: owned.secrets, ...said } }) };
});
vi.mock("@/hooks/use-streak", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useStreakStatus: () => ({ data: null }) };
});
vi.mock("@/hooks/use-milestone-claim", () => ({
  useMilestoneClaim: () => ({ milestoneReveal: claimed.reveal, claim: vi.fn(), claiming: false, dismiss: vi.fn() }), // prettier-ignore
}));
vi.mock("@/hooks/use-card-pulls", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useCardPullCounts: () => ({ data: undefined }) };
});

import { savePackState, type PackState } from "@/lib/card-collection";
import { burst, celebrate, celebrateSecret, celebrateUpgrade } from "@/lib/card-confetti";
import { cardAudio, cue, playEditionShine, playReveal } from "@/lib/card-sfx";
import { FILM_LANDS_MS, FILM_LIGHTS_MS, FILM_SITS_MS } from "@/lib/film-landing";
import { FILM_GRACE_MS } from "@/hooks/use-reveal-film";
import { cannotDecode, engine, loadIntroAhead, loadIntroFilm, resetIntroductions, savesData, UNDECODABLE } from "@/test/introductions"; // prettier-ignore

const roster = (id: string, over: Partial<PackRosterSlot> = {}): PackRosterSlot => ({
  kind: "roster",
  id,
  edition: "standard",
  heldBefore: 0,
  editionBefore: null,
  ...over,
});
const secret = (tier: string, over: Partial<PackSecretSlot> = {}): PackSecretSlot => ({
  kind: "secret",
  id: "sec-1",
  card: { id: "sec-1", name: "Pickles", flavour: null, foil: "rosette", borderFx: "spin", collection: null, artUrl: null, backUrl: null, tier }, // prettier-ignore
  duplicate: false,
  tierBefore: null,
  completedCollection: null,
  ...over,
});

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** Today's pack, torn earlier and none of it turned, back on the stand. */
async function onTheStand(
  cards: PackSlot[],
  row: Partial<PackState> = {},
  at: string | null = `${(row.cursor ?? 0) + 1} / ${cards.length}`,
) {
  const ids = cards.map((c) => c.id);
  loadPackState.mockResolvedValue({
    dayKey: leagueDay(),
    identity: "m:me",
    ids,
    cards: cards.map((c) => ({ kind: c.kind, id: c.id })),
    revealed: [],
    cursor: 0,
    ...row,
  });
  openPack.mockResolvedValue({ ok: true, day: leagueDay(), fresh: false, packsOpened: 1, cards });
  const view = render(<PackPage />);
  await pass(50);
  expect(step()).toBe(at);
  return view;
}

const step = () => screen.queryByTestId("stand-step")?.textContent ?? null;
const faceDown = () => document.querySelector('[data-face-down="true"]') !== null;
const holding = () => document.querySelector("[data-holding]") !== null;
const tap = () => fireEvent.click(screen.getByRole("button", { name: /your next card/i }));

/** Taps the card and says how long it stayed face down, to the nearest `every`. */
async function holdOf(every = 20) {
  tap();
  let held = 0;
  await pass(0);
  while (faceDown() && held < 5000) {
    expect(holding()).toBe(true);
    await pass(every);
    held += every;
  }
  return held;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  owned.secrets = 0;
  owned.films = {};
  owned.athletes = {};
  phone.holder = "m:me";
  claimed.reveal = null;
});
afterEach(async () => {
  // Motion keeps one frame loop for the whole file. A frame it has asked for and
  // never gets, because the fake clock went away first, stops it for good, and
  // the next test's cards never leave the stand.
  cleanup();
  await vi.advanceTimersByTimeAsync(100);
  vi.useRealTimers();
  setMatchMedia(() => false);
});

describe("the hold before a card turns", () => {
  it.each<[string, PackSlot, number]>([
    ["a common secret", secret("common"), 1],
    ["a mythic secret", secret("mythic"), 5],
    ["a secret you have", secret("rare", { duplicate: true, tierBefore: "rare" }), 2],
    ["a new roster card", roster("ep-1"), 1],
    ["a new platinum", roster("ep-1", { edition: "platinum" }), 5],
    ["a better finish", roster("ep-1", { edition: "gold", heldBefore: 1, editionBefore: "standard" }), 4], // prettier-ignore
  ])("is as long as the card's climb: %s", async (_, card, steps) => {
    await onTheStand([card]);
    const held = await holdOf();
    expect(held).toBe(stepAt(steps));
  });

  it("is none for a roster card no better than yours", async () => {
    await onTheStand([roster("ep-1", { edition: "gold", heldBefore: 2, editionBefore: "gold" })]);
    expect(await holdOf()).toBe(0);
  });

  it("is none for a duplicate secret once you have had three", async () => {
    const again = secret("mythic", { duplicate: true, tierBefore: "mythic" });
    owned.secrets = 3;
    const { unmount } = await onTheStand([again]);
    expect(await holdOf()).toBe(stepAt(5));
    unmount();
    owned.secrets = 4;
    await onTheStand([again]);
    expect(await holdOf()).toBe(0);
  });

  it("is none with reduced motion, whatever the card", async () => {
    setMatchMedia((q) => q.includes("reduce"));
    const { unmount } = await onTheStand([secret("mythic")]);
    expect(await holdOf()).toBe(0);
    // And nothing is waited for after it either: there is no turn to watch.
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
    unmount();
    await onTheStand([roster("ep-1", { edition: "platinum" })]);
    expect(await holdOf()).toBe(0);
    expect(celebrate).toHaveBeenCalledTimes(1);
  });
});

describe("what a turn does, and when", () => {
  it("writes the card down as it turns, and celebrates once its face is there", async () => {
    await onTheStand([roster("ep-1", { edition: "platinum", heldBefore: 1, editionBefore: "gold" })]); // prettier-ignore
    tap();
    await pass(stepAt(5) - 1);
    expect(collectCard).not.toHaveBeenCalled();
    expect(markCollected).not.toHaveBeenCalled();

    await pass(1);
    expect(collectCard).toHaveBeenCalledExactlyOnceWith("ep-1", "base", "platinum");
    expect(markCollected).toHaveBeenCalledExactlyOnceWith("ep-1", "base", "platinum", 2);
    expect(playReveal).toHaveBeenCalledTimes(1);
    expect(celebrate).not.toHaveBeenCalled();

    await pass(FLIP_MS * FACE_LANDS_AT + BEAT_MS);
    expect(celebrate).toHaveBeenCalledTimes(1);
    expect(collectCard).toHaveBeenCalledTimes(1);
  });

  it("takes a second tap during the climb as nothing at all", async () => {
    await onTheStand([roster("ep-1", { edition: "platinum" })]);
    tap();
    await pass(FIRST_STEP_MS);
    tap();
    await pass(10_000);
    expect(collectCard).toHaveBeenCalledTimes(1);
    expect(playReveal).toHaveBeenCalledTimes(1);
  });
});

describe("Reveal all", () => {
  it("shows every face, landed and named, before the next card", async () => {
    await onTheStand([roster("ep-1"), roster("ep-2", { heldBefore: 2, editionBefore: "gold" }), secret("rare")]); // prettier-ignore
    fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));

    // The line under the card is printed when its face has landed, and not before. How long each
    // card had it, by the step it was on.
    const EVERY = 20;
    const read: Record<string, number> = {};
    const turned: Record<string, number> = {};
    for (let at = 0; at < 20_000 && step() !== null; at += EVERY) {
      const on = step()!;
      if (!faceDown()) turned[on] = (turned[on] ?? 0) + EVERY;
      if (screen.queryByTestId("stand-news")?.textContent) read[on] = (read[on] ?? 0) + EVERY;
      await pass(EVERY);
    }
    expect(step()).toBeNull();
    expect(Object.keys(read)).toEqual(["1 / 3", "2 / 3", "3 / 3"]);
    for (const ms of Object.values(read)) expect(ms).toBeGreaterThan(350);
    // The secret takes its whole turn, which is longer than the wait between two cards.
    expect(turned["3 / 3"]).toBeGreaterThan(SECRET_FLIP_MS);
    expect(collectCard.mock.calls.map(([id]: unknown[]) => id)).toEqual(["ep-1", "ep-2"]);
  });

  it("lets the next card arrive before anything happens to it", async () => {
    // Cards that turn straight over, so the turn is the first thing that happens.
    const plain = (id: string) => roster(id, { heldBefore: 2, editionBefore: "gold" });
    await onTheStand([plain("ep-1"), plain("ep-2"), plain("ep-3")]);
    fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));

    const came: Record<string, number> = {};
    const waited: number[] = [];
    for (let at = 0; at < 20_000 && step() !== null; at += 20) {
      came[step()!] ??= at;
      if (vi.mocked(playReveal).mock.calls.length > waited.length) waited.push(at - came[step()!]!);
      await pass(20);
    }
    // The first is on the stand already. The others straighten up while the last one leaves.
    expect(waited).toHaveLength(3);
    expect(waited[0]).toBeLessThan(400);
    for (const ms of waited.slice(1)) expect(ms).toBeGreaterThan(600);
  });

  it("gives a card you have only just stepped on to the same time", async () => {
    const plain = (id: string) => roster(id, { heldBefore: 2, editionBefore: "gold" });
    await onTheStand([plain("ep-1"), plain("ep-2")]);
    tap();
    // In small steps: the button waits for the face, which waits for the turn to be drawn.
    for (let ms = 0; ms < 2000; ms += 50) await pass(50);
    fireEvent.click(screen.getByRole("button", { name: /^next card$/i }));
    await pass(100);
    fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));
    await pass(450);
    expect(playReveal).toHaveBeenCalledTimes(1);
    await pass(150);
    expect(playReveal).toHaveBeenCalledTimes(2);
  });

  describe("pressed on a card that was turned by hand", () => {
    const plain = (id: string) => roster(id, { heldBefore: 2, editionBefore: "gold" });
    const pack = () => [plain("ep-1"), plain("ep-2"), secret("rare")];
    const press = () => fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));
    /** How long until the stand is at that step. */
    const until = async (at: string | null) => {
      let ms = 0;
      for (; ms < 20_000 && step() !== at; ms += 10) await pass(10);
      return ms;
    };
    const filed = () => collectCard.mock.calls.map(([id]: unknown[]) => id);
    /** From the turn to when that card is done with. */
    const done = FLIP_MS * FACE_LANDS_AT + BEAT_MS;

    it("sends the next one at once when it has been read", async () => {
      await onTheStand(pack());
      tap();
      await pass(done + AUTO_STEP_MS + 50);
      press();
      expect(await until("2 / 3")).toBeLessThanOrEqual(20);
      // From there it is the run it always is: the card arrives, and only then turns.
      expect(faceDown()).toBe(true);
      await pass(AUTO_ARRIVE_MS - 60);
      expect(playReveal).toHaveBeenCalledTimes(1);
      await pass(100);
      expect(playReveal).toHaveBeenCalledTimes(2);
      await until(null);
      expect(step()).toBeNull();
      expect(playReveal).toHaveBeenCalledTimes(3);
      expect(filed()).toEqual(["ep-1", "ep-2"]);
    });

    it.each([
      ["while it turns", 100, done - 100 + AUTO_STEP_MS],
      ["as it lies there", done + 120, AUTO_STEP_MS - 120],
    ])("lets it be read for as long as any other, pressed %s", async (_, at, left) => {
      await onTheStand(pack());
      tap();
      await pass(at);
      press();
      const took = await until("2 / 3");
      expect(took).toBeGreaterThanOrEqual(left - 20);
      expect(took).toBeLessThan(left + 80);
      await until(null);
      expect(playReveal).toHaveBeenCalledTimes(3);
      expect(filed()).toEqual(["ep-1", "ep-2"]);
    });

    it("goes to the recap with nothing filed again when that was the last one", async () => {
      await onTheStand([plain("ep-1"), roster("ep-2")], { revealed: [0], cursor: 1 });
      tap();
      const all = screen.getByRole("button", { name: "Reveal all" });
      fireEvent.click(all);
      fireEvent.click(all);
      await until(null);
      expect(step()).toBeNull();
      await pass(2_000);
      expect(playReveal).toHaveBeenCalledTimes(1);
      expect(filed()).toEqual(["ep-2"]);
    });

    it("moves nothing on another person's pack that came while it was being read", async () => {
      const { rerender } = await onTheStand(pack());
      tap();
      await pass(done + 50);
      press();
      const theirs = { ...((await loadPackState()) as PackState), identity: "m:them", revealed: [], cursor: 0 }; // prettier-ignore
      loadPackState.mockResolvedValue(theirs);
      openPack.mockResolvedValue({ ok: true, day: leagueDay(), fresh: false, packsOpened: 1, cards: pack() }); // prettier-ignore
      phone.holder = "m:them";
      rerender(<PackPage />);
      for (let ms = 0; ms < 5_000; ms += 50) await pass(50);
      expect(step()).toBe("1 / 3");
      expect(faceDown()).toBe(true);
      expect(filed()).toEqual(["ep-1"]);
    });

    it("is as quick with less motion", async () => {
      setMatchMedia((q) => q.includes("reduce"));
      await onTheStand(pack());
      tap();
      await pass(AUTO_STEP_MS + 50);
      press();
      expect(await until("2 / 3")).toBeLessThanOrEqual(20);
      await until(null);
      expect(playReveal).toHaveBeenCalledTimes(3);
    });
  });

  it("stops when the phone changes hands, and files nothing twice", async () => {
    const { rerender } = await onTheStand([roster("ep-1", { edition: "platinum" }), roster("ep-2"), roster("ep-3")]); // prettier-ignore
    tap();
    await pass(1000);
    fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));
    // Nothing torn today by the person holding it now.
    loadPackState.mockResolvedValue(null);
    phone.holder = "m:them";
    rerender(<PackPage />);
    // In small steps: nothing is drawn, and no effect runs, until one is over.
    for (let ms = 0; ms < 12_000; ms += 50) await pass(50);
    expect(step()).toBeNull();
    expect(screen.getByRole("button", { name: /tear the pack open/i })).toBeInTheDocument();
    expect(collectCard.mock.calls.map(([id]: unknown[]) => id)).toEqual(["ep-1"]);
  });

  const platinum = roster("ep-1", { edition: "platinum" });
  it.each<[string, PackSlot, number]>([
    ["while the light is climbing", platinum, 1000],
    ["as the card turns", platinum, stepAt(5) + 100],
    ["once its face is there", platinum, stepAt(5) + FLIP_MS],
    ["while a mythic secret climbs", secret("mythic"), 1000],
    ["as that secret turns", secret("mythic"), stepAt(5) + 100],
  ])("waits for the card already on its way, pressed %s", async (_, first, at) => {
    const rest = [roster("ep-2"), roster("ep-3")];
    await onTheStand([first, ...rest]);
    tap();
    await pass(at);
    const all = screen.getByRole("button", { name: "Reveal all" });
    expect(all).toBeEnabled();
    fireEvent.click(all);
    expect(all).toBeDisabled();

    const turned = new Set<string>();
    for (let ms = 0; ms < 20_000 && step() !== null; ms += 20) {
      if (!faceDown()) turned.add(step()!);
      await pass(20);
    }
    expect(step()).toBeNull();
    expect([...turned]).toEqual(["1 / 3", "2 / 3", "3 / 3"]);
    expect(playReveal).toHaveBeenCalledTimes(3);
    const recorded = [first, ...rest].filter((c) => c.kind === "roster").map((c) => c.id);
    expect(collectCard.mock.calls.map(([id]: unknown[]) => id)).toEqual(recorded);
  });
});

describe("the mascot over the recap", () => {
  const cheers = () => enter.mock.calls.filter((call) => call[2] === "celebrate").length;
  beforeEach(() => enter.mockClear());

  it.each([
    [
      "Reveal card and Finish pack",
      async () => {
        tap();
        for (let ms = 0; ms < 3000; ms += 50) await pass(50);
        fireEvent.click(screen.getByRole("button", { name: /^finish pack$/i }));
      },
    ],
    [
      "Reveal all",
      async () => {
        fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));
      },
    ],
  ])("cheers when a pack left on its last card is finished with %s", async (_, finish) => {
    await onTheStand([roster("ep-1"), roster("ep-2")], { revealed: [0], cursor: 1 });
    await finish();
    for (let at = 0; at < 20_000 && step() !== null; at += 50) await pass(50);
    await pass(100);
    expect(screen.getByTestId("pack-tally")).toBeInTheDocument();
    expect(cheers()).toBe(1);
  });

  it("does not cheer again when the finished pack is put back on the screen", async () => {
    const pack = [roster("ep-1"), roster("ep-2")];
    const { rerender } = await onTheStand(pack, { revealed: [0], cursor: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));
    for (let at = 0; at < 20_000 && step() !== null; at += 50) await pass(50);
    await pass(100);
    expect(cheers()).toBe(1);
    // Claiming a name in another tab carries the pack over, which reads it back in here.
    const row = (await loadPackState()) as PackState;
    loadPackState.mockResolvedValue({ ...row, identity: "m:you", revealed: [0, 1], cursor: 2 });
    phone.holder = "m:you";
    openPack.mockClear();
    rerender(<PackPage />);
    await pass(500);
    expect(openPack).toHaveBeenCalled();
    expect(screen.getByTestId("pack-tally")).toBeInTheDocument();
    expect(cheers()).toBe(1);
  });

  it("does not cheer again at somebody who comes back to it", async () => {
    await onTheStand([roster("ep-1"), roster("ep-2")], { revealed: [0, 1], cursor: 2 }, null);
    expect(screen.getByTestId("pack-tally")).toBeInTheDocument();
    expect(cheers()).toBe(0);
  });
});

describe("the name of a day's pack", () => {
  const PACK = [roster("ep-1"), roster("ep-2")];
  const turned = { revealed: [0, 1], cursor: 2 };
  const kept = () => vi.mocked(savePackState).mock.lastCall?.[0].title;
  const heading = () => screen.getByRole("heading", { level: 1 }).textContent;
  afterEach(() => {
    said = {};
  });

  it("stands over the cards, the recap and its tally, and is kept with the pack", async () => {
    said = { day: leagueDay(), title: "Happy New Year" };
    await onTheStand(PACK, { revealed: [0], cursor: 1 });
    expect(document.querySelector(".nf-pack-top")).toHaveTextContent("Happy New Year");
    fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));
    for (let at = 0; at < 20_000 && step() !== null; at += 50) await pass(50);
    await pass(100);
    expect(heading()).toBe("Happy New Year");
    expect(screen.getByTestId("pack-tally")).toHaveTextContent("2 new prints in your Vault");
    expect(kept()).toBe("Happy New Year");
  });

  it("is still there when the recap is opened again and nobody says it any more", async () => {
    await onTheStand(PACK, { ...turned, title: "Happy New Year" }, null);
    expect(heading()).toBe("Happy New Year");
    expect(kept()).toBe("Happy New Year");
  });

  // The opening is on the screen, and nothing is sealed again under it.
  it("stays with a pack torn just before midnight", async () => {
    said = { day: leagueDay(), title: "Happy New Year", dealable: true, openedToday: false };
    loadPackState.mockResolvedValue(null);
    openPack.mockResolvedValue({ ok: true, day: leagueDay(), fresh: true, packsOpened: 1, cards: PACK }); // prettier-ignore
    const { rerender } = render(<PackPage />);
    await pass(50);
    fireEvent.click(screen.getByRole("button", { name: "Tear open" }));
    await pass(50);
    expect(kept()).toBe("Happy New Year");
    said = { day: leagueDay(new Date(Date.now() + 864e5)) };
    rerender(<PackPage />);
    await pass(50);
    expect(kept()).toBe("Happy New Year");
  });

  it("is never the next day's, on a card still turning over midnight", async () => {
    said = { day: leagueDay() };
    const { rerender } = await onTheStand([secret("mythic"), roster("ep-1")]);
    tap();
    said = { day: leagueDay(new Date(Date.now() + 864e5)), title: "Happy New Year" };
    rerender(<PackPage />);
    await pass(100);
    expect(holding()).toBe(true);
    expect(document.querySelector(".nf-pack-top")).toHaveTextContent("Daily pack");
    expect(kept()).toBeUndefined();
  });
});

describe("a pack that was dealt before, on a slow connection", () => {
  const PACK = [roster("ep-2"), secret("rare"), roster("ep-1")];
  const answer = { ok: true, day: leagueDay(), fresh: false, packsOpened: 1, cards: PACK };
  /** The row this phone kept, with the prints themselves still to be fetched. */
  async function comeBack(row: Partial<PackState>) {
    loadPackState.mockResolvedValue({
      dayKey: leagueDay(),
      identity: "m:me",
      ids: PACK.map((c) => c.id),
      cards: PACK.map((c) => ({ kind: c.kind, id: c.id })),
      revealed: [0, 1, 2],
      cursor: 3,
      ...row,
    });
    let deal: (cards: typeof answer) => void = () => undefined;
    openPack.mockImplementation(() => new Promise((resolve) => (deal = resolve)));
    render(<PackPage />);
    await pass(50);
    return () => act(async () => deal(answer));
  }
  const cheers = () => enter.mock.calls.filter((call) => call[2] === "celebrate").length;
  const titles = () => screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent);
  /** What stands on the receipt itself. */
  const lines = () => [...document.querySelectorAll(".nf-receipt:not([data-waiting]) li")];

  it("is a recap that is loading, and never a card being dealt", async () => {
    const arrive = await comeBack({});
    expect(titles()).toContain("Loading your recap…");
    expect(document.body).toHaveTextContent("Pack recap");
    expect(document.body).not.toHaveTextContent(/dealing|daily pack/i);
    // Its shape only. Nothing on it says what was in the pack, or can be pressed.
    expect(screen.getByTestId("recap-waiting")).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByTestId("pack-tally")).toBeNull();
    await pass(3500);
    expect(screen.getByText(/your cards are in your vault already/i)).toBeInTheDocument();

    await arrive();
    await pass(100);
    expect(screen.queryByTestId("recap-waiting")).toBeNull();
    expect(lines()).toHaveLength(3);
    // In the order they were dealt in.
    expect(lines()[1]).toHaveTextContent("Pickles");
    // One draw, and nothing to celebrate a second time.
    expect(openPack).toHaveBeenCalledOnce();
    expect(cheers()).toBe(0);
    expect(burst).not.toHaveBeenCalled();
    expect(celebrate).not.toHaveBeenCalled();
    expect(celebrateSecret).not.toHaveBeenCalled();
  });

  it("says only the recap is missing when it can't be fetched, and tries again", async () => {
    await comeBack({});
    cleanup();
    openPack.mockReset().mockRejectedValue(new Error("offline"));
    render(<PackPage />);
    await pass(9000);
    expect(titles()).toContain("No signal");
    expect(screen.getByText(/only the recap is missing/i)).toBeInTheDocument();
    openPack.mockReset().mockResolvedValue(answer);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await pass(200);
    expect(lines()).toHaveLength(3);
    expect(openPack).toHaveBeenCalledOnce();
  });

  it("doesn't call it dealing when somebody comes back halfway through one", async () => {
    await comeBack({ revealed: [0], cursor: 1 });
    expect(document.body).toHaveTextContent("Getting your cards…");
    expect(document.body).not.toHaveTextContent(/dealing|recap/i);
  });
});

describe("Reveal all with less motion", () => {
  const pack = () => [
    roster("ep-1"),
    secret("rare"),
    roster("ep-2", { edition: "gold", heldBefore: 1, editionBefore: "standard" }),
  ];
  /** Runs it to the end, and says how long that took and what was written down, in order. */
  async function run() {
    vi.clearAllMocks();
    const { unmount } = await onTheStand(pack());
    fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));
    let took = 0;
    for (; took < 30_000 && step() !== null; took += 20) await pass(20);
    expect(step()).toBeNull();
    const rows = vi.mocked(savePackState).mock.calls.map(([row]) => (row as PackState).revealed);
    const order = rows.filter((row, i) => row.length !== (rows[i - 1]?.length ?? 0));
    const filed = collectCard.mock.calls.map((call: unknown[]) => call.join(" "));
    unmount();
    return { took, order, filed };
  }

  it("is over sooner, with the same cards written down in the same order", async () => {
    const full = await run();
    setMatchMedia((q) => q.includes("reduce"));
    const less = await run();
    expect(less.took).toBeLessThan(full.took / 2);
    expect(less.order).toEqual([[0], [0, 1], [0, 1, 2]]);
    expect(full.order).toEqual(less.order);
    expect(full.filed).toEqual(less.filed);
    expect(less.filed).toHaveLength(2);
  });
});

describe("the end of a pack", () => {
  it("has no Reveal all once there is nothing left to reveal", async () => {
    await onTheStand([roster("ep-1"), roster("ep-2")], { revealed: [0], cursor: 1 });
    // Its place is kept, so it goes by its class: there is no stylesheet in here.
    const away = () => screen.getByRole("button", { name: "Reveal all" }).closest(".invisible");
    expect(away()).toBeNull();
    tap();
    for (let ms = 0; ms < 3000; ms += 50) await pass(50);
    expect(away()).not.toBeNull();
    expect(screen.getByRole("button", { name: "Finish pack" })).toBeEnabled();
  });

  it("celebrates both sets when two were finished before anybody was looking", async () => {
    const finishes = (id: string, label: string) =>
      secret("rare", { id, card: { ...secret("rare").card, id }, completedCollection: { collection: id, label, size: 4, completedOn: leagueDay() } }); // prettier-ignore
    await onTheStand([finishes("sec-1", "Pets"), finishes("sec-2", "Allies")], {
      revealed: [0, 1],
      cursor: 1,
      pendingCompletions: [0, 1],
    });
    await pass(100);
    const first = screen.getByRole("dialog", { name: /pets/i });
    fireEvent.click(within(first).getAllByRole("button").at(-1) as HTMLElement);
    await pass(1_000);
    expect(screen.getByRole("dialog", { name: /allies/i })).toBeInTheDocument();
  });
});

describe("stepping on before the face has landed", () => {
  it.each<[string, PackSlot]>([
    ["a new secret", secret("mythic")],
    ["a platinum", roster("ep-1", { edition: "platinum" })],
  ])("leaves the burst of %s off the next card", async (_, card) => {
    await onTheStand([card, roster("ep-2")]);
    tap();
    await pass(stepAt(5) + 60);
    // The button has only just changed its word, and does not yet answer to it: a thumb that
    // tapped twice would throw away a card it had not seen. A swipe or the arrow still can.
    expect(screen.getByRole("button", { name: /^next card$/i })).toBeDisabled();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    for (let ms = 0; ms < 3000; ms += 50) await pass(50);
    expect(step()).toBe("2 / 2");
    for (const thrown of [celebrate, celebrateSecret]) expect(thrown).not.toHaveBeenCalled();
    // And the next one is there to be turned.
    tap();
    for (let ms = 0; ms < 2000; ms += 50) await pass(50);
    expect(faceDown()).toBe(false);
  });

  it("keeps it when the card is still there", async () => {
    await onTheStand([secret("mythic"), roster("ep-2")]);
    tap();
    for (let ms = 0; ms < 5000; ms += 50) await pass(50);
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
  });
});

describe("leaving the screen", () => {
  it.each<[string, PackSlot, number]>([
    ["a platinum climbs", roster("ep-1", { edition: "platinum" }), 1000],
    ["a platinum turns", roster("ep-1", { edition: "platinum" }), stepAt(5) + 100],
    ["a mythic secret climbs", secret("mythic"), 1000],
    ["an upgrade turns", roster("ep-1", { edition: "bronze", heldBefore: 1, editionBefore: "standard" }), stepAt(2) + 100], // prettier-ignore
  ])(
    "while %s, throws nothing on the next one, and still finishes the card",
    async (_, card, at) => {
      const { unmount } = await onTheStand([card]);
      tap();
      await pass(at);
      unmount();
      await pass(10_000);
      for (const thrown of [burst, celebrate, celebrateSecret, celebrateUpgrade]) {
        expect(thrown).not.toHaveBeenCalled();
      }
      expect(playReveal).toHaveBeenCalledTimes(1);
      expect(collectCard).toHaveBeenCalledTimes(card.kind === "roster" ? 1 : 0);
    },
  );
});

describe("a new secret with an introduction", () => {
  const FILM = "/sec-1.webp.intro.webp?token=one";
  const film = () => screen.queryByRole("dialog", { name: "Your new card" });
  const card = () => document.querySelector<HTMLElement>(".holo-scene [aria-pressed]")!;
  const flip = () =>
    document.querySelector<HTMLElement>(".holo-scene")!.style.getPropertyValue("--holo-flip-ms");
  const saved = () => vi.mocked(savePackState).mock.lastCall?.[0];
  const climb = stepAt(5);
  /** Up on the stand long enough to be ready, tapped, and the climb over. */
  async function playing(cards: PackSlot[] = [secret("mythic"), roster("ep-2")]) {
    const view = await onTheStand(cards);
    await pass(500);
    tap();
    await pass(climb);
    await pass(FILM_LIGHTS_MS);
    expect(film()).toBeInTheDocument();
    return view;
  }
  const quiet = () => {
    for (const heard of [playReveal, celebrateSecret, burst]) expect(heard).not.toHaveBeenCalled();
    expect(cue).not.toHaveBeenCalledWith("secretImpact");
  };

  beforeEach(() => {
    resetIntroductions();
    vi.setSystemTime(new Date());
    owned.films = { "sec-1": FILM };
    owned.filmsOn = true;
    engine.film.skip.mockImplementation(() => engine.last().onEnd());
  });
  afterEach(() => {
    engine.film.skip.mockReset();
    vi.unstubAllGlobals();
  });

  it("plays where the turn would have been, and lands on the card without a second impact", async () => {
    await onTheStand([secret("mythic"), roster("ep-2")]);
    await pass(500);
    expect(engine.createIntroFilm).toHaveBeenCalledTimes(1);
    vi.mocked(cardAudio).mockClear();
    tap();
    // In the tap itself: an iPhone lets no later moment start the sound.
    expect(cardAudio).toHaveBeenCalled();
    await pass(climb - 1);
    expect(film()).toBeNull();
    expect(saved()).toMatchObject({ revealed: [] });

    // The light goes up first, and nothing has been shown yet.
    await pass(1);
    expect(film()).toBeInTheDocument();
    await pass(FILM_LIGHTS_MS - 1);
    expect(engine.film.play).not.toHaveBeenCalled();
    expect(saved()).toMatchObject({ revealed: [] });

    await pass(1);
    expect(engine.film.play).toHaveBeenCalledTimes(1);
    // Written down from its first frame. The stand hears of it when the film is over.
    expect(saved()).toMatchObject({ revealed: [0] });
    await pass(9_000);
    expect(faceDown()).toBe(true);
    quiet();

    act(() => engine.last().onEnd());
    expect(faceDown()).toBe(false);
    expect(flip()).toBe("0ms");
    await pass(FILM_SITS_MS - 1);
    quiet();
    await pass(FILM_LANDS_MS - FILM_SITS_MS + 1);
    expect(film()).toBeNull();
    expect(burst).toHaveBeenCalledTimes(1);
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Pickles" })).toBeInTheDocument();
    expect(screen.getByTestId("stand-news")).toHaveTextContent("Mythic");
    await pass(3_000);
    // It has only just finished on music of its own.
    expect(playReveal).not.toHaveBeenCalled();
    expect(cue).not.toHaveBeenCalledWith("secretImpact");
    expect(saved()).toMatchObject({ revealed: [0] });
  });

  it("plays for somebody who had the card before its film came out, as a duplicate", async () => {
    owned.secrets = 20;
    const had = secret("mythic", { duplicate: true, tierBefore: "mythic", filmOwed: true });
    // With the climb it rises out of, which a duplicate no longer gets from somebody with this many.
    await playing([had]);
    act(() => engine.last().onEnd());
    await pass(FILM_LANDS_MS + 3_000);
    expect(film()).toBeNull();
    expect(engine.film.play).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Pickles" })).toBeInTheDocument();
    // Another copy, so none of what a first one gets.
    expect(celebrateSecret).not.toHaveBeenCalled();
    expect(screen.getByTestId("stand-news")).not.toHaveTextContent("First pull");
  });

  it.each<[string, PackSlot, () => void]>([
    ["a secret, for somebody saving data", secret("mythic", { duplicate: true, tierBefore: "mythic", filmOwed: true }), () => savesData.mockReturnValue(true)], // prettier-ignore
    ["a secret without one", secret("mythic", { duplicate: true, tierBefore: "mythic", filmOwed: true }), () => (owned.films = {})], // prettier-ignore
    ["an athlete without one", roster("ep-1", { edition: "platinum", heldBefore: 1, editionBefore: "platinum", filmOwed: true }), () => undefined], // prettier-ignore
  ])(
    "keeps nobody waiting for a film that is owed and not coming: %s",
    async (_, slot, arrange) => {
      owned.secrets = 20;
      arrange();
      await onTheStand([slot]);
      await pass(500);
      expect(await holdOf()).toBe(0);
      expect(engine.createIntroFilm).not.toHaveBeenCalled();
    },
  );

  it("leaves Reveal all as quick as it was over cards that are owed one", async () => {
    owned.secrets = 20;
    const again = secret("mythic", { duplicate: true, tierBefore: "mythic" });
    const lasts = async (slot: PackSlot) => {
      const { unmount } = await onTheStand([slot]);
      await pass(500);
      fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));
      let ms = 0;
      for (; ms < 12_000 && step() !== null; ms += 50) await pass(50);
      unmount();
      return ms;
    };
    expect(await lasts({ ...again, filmOwed: true })).toBe(await lasts(again));
    expect(engine.film.play).not.toHaveBeenCalled();
  });

  it("throws no confetti on a film that ends in a shower of its own", async () => {
    loadIntroFilm.mockResolvedValue({ meta: { W: 560, H: 784, whole: true } });
    await playing();
    act(() => engine.last().onStands?.());
    expect(faceDown()).toBe(false);
    await pass(FILM_LANDS_MS + 3_000);
    expect(film()).toBeNull();
    expect(screen.getByRole("heading", { name: "Pickles" })).toBeInTheDocument();
    quiet();
  });

  it("takes a tap, another one and an arrow as one skip, and leaves the card to be looked at", async () => {
    await playing();
    const held = vi.fn();
    const look = async (ms: number) => {
      for (let at = 0; at < ms; at += 20) {
        if (screen.queryByTestId("reveal-beat")) held();
        await pass(20);
      }
    };
    const skip = screen.getByRole("button", { name: "Skip" });
    fireEvent.click(skip);
    await look(100);
    fireEvent.click(skip);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowRight" });
    await look(FILM_LANDS_MS);
    expect(step()).toBe("1 / 2");
    expect(card()).toHaveAttribute("aria-pressed", "false");
    // Cut off from its own ending, so the card gets its usual chime.
    expect(playReveal).toHaveBeenCalledExactlyOnceWith("secret");
    await look(2_000);
    expect(held).not.toHaveBeenCalled();

    // Its own card from here on, at the usual speed.
    fireEvent.click(card());
    expect(card()).toHaveAttribute("aria-pressed", "true");
    expect(flip()).toBe(`${SECRET_FLIP_MS}ms`);
    fireEvent.click(card());
    expect(flip()).toBe(`${SECRET_FLIP_MS}ms`);
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(step()).toBe("2 / 2");
  });

  it.each<[string, PackSecretSlot, () => void]>([
    ["a duplicate", secret("mythic", { duplicate: true, tierBefore: "mythic" }), () => undefined],
    ["an upgrade", secret("mythic", { duplicate: true, tierBefore: "rare" }), () => undefined],
    ["a card with none", secret("mythic"), () => (owned.films = { "sec-1": undefined })],
    ["a phone without WebGL2", secret("mythic"), () => vi.unstubAllGlobals()],
    ["anybody with the switch off", secret("mythic"), () => (owned.filmsOn = false)],
    ["somebody saving data", secret("mythic"), () => savesData.mockReturnValue(true)],
  ])("has no film for %s, whose turn is what it was", async (_, slot, arrange) => {
    arrange();
    await onTheStand([slot]);
    await pass(500);
    expect(await holdOf()).toBe(climb);
    expect(flip()).toBe(`${SECRET_FLIP_MS}ms`);
    expect(playReveal).toHaveBeenCalledTimes(1);
    await pass(SECRET_FLIP_MS);
    expect(cue).toHaveBeenCalledWith("secretImpact");
    expect(engine.createIntroFilm).not.toHaveBeenCalled();
  });

  it("has none with reduced motion, and turns at once", async () => {
    setMatchMedia((q) => q.includes("reduce"));
    await onTheStand([secret("mythic")]);
    await pass(500);
    expect(await holdOf()).toBe(0);
    expect(engine.createIntroFilm).not.toHaveBeenCalled();
    expect(loadIntroAhead).not.toHaveBeenCalled();
  });

  it("is not for Reveal all, but stays with the card that was already tapped", async () => {
    owned.films = { "sec-1": FILM, "sec-2": "/two.webp" };
    const two = secret("rare", { id: "sec-2", card: { ...secret("rare").card, id: "sec-2" } });
    await onTheStand([secret("mythic"), two]);
    await pass(500);
    tap();
    await pass(1_000);
    fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));
    await pass(climb - 1_000);
    await pass(FILM_LIGHTS_MS);
    expect(film()).toBeInTheDocument();
    act(() => engine.last().onEnd());
    for (let ms = 0; ms < 12_000 && step() !== null; ms += 50) await pass(50);
    expect(step()).toBeNull();
    expect(engine.film.play).toHaveBeenCalledTimes(1);
    expect(saved()).toMatchObject({ revealed: [0, 1] });
  });

  describe("in a pack of five new cards", () => {
    const five = [1, 2, 3, 4, 5].map((n) => secret("rare", { id: `sec-${n}`, card: { ...secret("rare").card, id: `sec-${n}` } })); // prettier-ignore
    const urlOf = (n: number) => `/sec-${n}.webp.intro.webp`;
    /** Every film anybody asked for, by either way there is, in the order they were first wanted. */
    const fetched = () => [
      ...new Set(
        [...loadIntroAhead.mock.calls, ...loadIntroFilm.mock.calls].map(([url]) => String(url)),
      ),
    ];
    /** Up to the moment the light has gone up and the film runs under it. */
    const played = async (times: number) => {
      const running = () => engine.film.play.mock.calls.length;
      for (let ms = 0; ms < 5_000 && running() < times; ms += 50) await pass(50);
      expect(running()).toBe(times);
    };
    const toTheRecap = async () => {
      for (let ms = 0; ms < 40_000 && step() !== null; ms += 50) await pass(50);
      expect(step()).toBeNull();
      // And looking at the recap is no reason to fetch one either.
      await pass(5_000);
    };

    beforeEach(() => {
      owned.films = Object.fromEntries(five.map((s, i) => [s.id, urlOf(i + 1)]));
    });

    it("fetches no more of them once Reveal all is turning the cards", async () => {
      await onTheStand(five);
      await pass(500);
      expect(fetched()).toEqual([urlOf(1), urlOf(2)]);
      fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));
      await toTheRecap();
      expect(fetched()).toEqual([urlOf(1), urlOf(2)]);
      expect(engine.film.play).not.toHaveBeenCalled();
      expect(saved()).toMatchObject({ revealed: [0, 1, 2, 3, 4] });
    });

    it("plays the one that was tapped and fetches no other when Reveal all comes in its climb", async () => {
      await onTheStand(five);
      await pass(500);
      tap();
      await pass(200);
      fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));
      await played(1);
      act(() => engine.last().onEnd());
      await toTheRecap();
      expect(engine.film.play).toHaveBeenCalledTimes(1);
      expect(fetched()).toEqual([urlOf(1), urlOf(2)]);
    });

    it("plays all five in order for somebody who turns each", async () => {
      await onTheStand(five);
      for (const n of [1, 2, 3, 4, 5]) {
        expect(step()).toBe(`${n} / 5`);
        await pass(1_000);
        tap();
        await played(n);
        expect(loadIntroFilm).toHaveBeenLastCalledWith(urlOf(n));
        // How to leave one is said over the first, and the rest are left alone.
        expect(screen.queryAllByText("Tap to skip")).toHaveLength(n === 1 ? 1 : 0);
        act(() => engine.last().onEnd());
        await pass(3_000);
        // It has ended, and the next card waits for its own tap.
        expect(step()).toBe(`${n} / 5`);
        fireEvent.keyDown(document.body, { key: "ArrowRight" });
        await pass(50);
      }
      await pass(1_000);
      expect(step()).toBeNull();
      expect(fetched()).toEqual([1, 2, 3, 4, 5].map(urlOf));
    });

    it("turns the one card a skip was meant for, and leaves the next for its own tap", async () => {
      await onTheStand(five);
      await pass(500);
      tap();
      await played(1);
      expect(screen.getByText("Tap to skip")).toBeInTheDocument();
      const skip = screen.getByRole("button", { name: "Skip" });
      // Somebody impatient. The screen stays covered until the card has landed.
      for (let i = 0; i < 4; i++) fireEvent.click(skip);
      expect(screen.queryByText("Tap to skip")).toBeNull();
      await pass(8_000);
      expect(step()).toBe("1 / 5");
      expect(saved()).toMatchObject({ revealed: [0] });
      expect(engine.film.play).toHaveBeenCalledTimes(1);
    });
  });

  describe("played from the recap", () => {
    const again = () => screen.queryAllByRole("button", { name: /^Play intro/ });
    const names = () => again().map((b) => b.getAttribute("aria-label"));
    const over = () => screen.queryByRole("dialog", { name: /^Introducing/ });
    const recap = () => screen.getByRole("button", { name: /^Look at/, hidden: true }).closest<HTMLElement>(".nf-pack-main")!; // prettier-ignore
    const revealAll = async (cards: PackSlot[]) => {
      const view = await onTheStand(cards);
      fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));
      for (let ms = 0; ms < 40_000 && step() !== null; ms += 50) await pass(50);
      await pass(3_000);
      return view;
    };

    it("plays one that Reveal all skipped, and only shows it", async () => {
      await revealAll([secret("mythic")]);
      expect(names()).toEqual(["Play intro, Pickles"]);
      expect(loadIntroFilm.mock.calls.length + loadIntroAhead.mock.calls.length).toBeLessThan(3);
      loadIntroFilm.mockClear();
      const dealt = openPack.mock.calls.length;
      vi.mocked(savePackState).mockClear();
      collectCard.mockClear();
      vi.mocked(cardAudio).mockClear();

      fireEvent.click(again()[0]!);
      expect(cardAudio).toHaveBeenCalled();
      await pass(100);
      expect(over()).toHaveAccessibleName("Introducing Pickles");
      expect(loadIntroFilm.mock.calls).toEqual([[FILM]]);
      expect(recap()).toHaveAttribute("inert");
      act(() => engine.last().onEnd());
      await pass(1_000);
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      expect(over()).toBeNull();
      expect(recap()).not.toHaveAttribute("inert");
      expect(again()[0]).toHaveFocus();
      // Not a pull, not a reveal, and nothing that was put down anywhere.
      await pass(3_000);
      expect(openPack).toHaveBeenCalledTimes(dealt);
      expect(savePackState).not.toHaveBeenCalled();
      expect(collectCard).not.toHaveBeenCalled();
      expect(burst).toHaveBeenCalledTimes(1);
    });

    describe("how to leave a film", () => {
      const two = ["sec-1", "sec-2"].map((id) => secret("rare", { id, card: { ...secret("rare").card, id, name: id } })); // prettier-ignore
      const said = () => screen.queryByText("Tap to skip") !== null;
      const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
      const playIntro = async (n: number) => {
        fireEvent.click(again()[n]!);
        await pass(100);
      };
      const endIt = async () => {
        act(() => engine.last().onEnd());
        await pass(1_000);
      };
      beforeEach(() => {
        owned.films = Object.fromEntries(two.map(({ id }) => [id, `/${id}.webp.intro.webp`]));
      });

      it("is said over the first one, and not over the others or the same one again", async () => {
        await revealAll(two);
        await playIntro(0);
        expect(said()).toBe(true);
        await endIt();
        expect(said()).toBe(false);
        press("Play again");
        await pass(100);
        expect(engine.film.play).toHaveBeenCalledTimes(2);
        expect(said()).toBe(false);
        await endIt();
        press("Done");
        expect(again()[0]).toHaveFocus();
        await playIntro(1);
        expect(engine.film.play).toHaveBeenCalledTimes(3);
        expect(said()).toBe(false);
      });

      it("is not said there when a film on the stand has said it", async () => {
        await onTheStand(two);
        await pass(500);
        tap();
        for (let ms = 0; ms < 5_000 && !said(); ms += 50) await pass(50);
        expect(said()).toBe(true);
        await endIt();
        await pass(3_000);
        press("Reveal all");
        for (let ms = 0; ms < 40_000 && step() !== null; ms += 50) await pass(50);
        await pass(3_000);
        await playIntro(1);
        expect(over()).toBeInTheDocument();
        expect(said()).toBe(false);
      });

      it.each(["in the recap", "on the stand"])(
        "is still to be said after one behind a locked screen %s",
        async (where) => {
          const hidden = vi.spyOn(document, "hidden", "get");
          onTestFinished(() => hidden.mockRestore());
          if (where === "in the recap") {
            await revealAll(two);
            hidden.mockReturnValue(true);
            await playIntro(0);
          } else {
            await onTheStand(two);
            await pass(500);
            hidden.mockReturnValue(true);
            tap();
            for (let ms = 0; ms < 5_000 && !engine.film.play.mock.calls.length; ms += 50)
              await pass(50);
          }
          await endIt();
          hidden.mockReturnValue(false);
          await pass(3_000);
          if (over()) press("Done");
          if (step() !== null) press("Reveal all");
          for (let ms = 0; ms < 40_000 && step() !== null; ms += 50) await pass(50);
          await pass(3_000);
          await playIntro(1);
          expect(engine.film.play).toHaveBeenCalledTimes(2);
          expect(said()).toBe(true);
        },
      );

      it.each<[string, () => void]>([
        ["did not load", () => loadIntroFilm.mockResolvedValue(null)],
        ["was left while it was loading", () => loadIntroFilm.mockReturnValue(new Promise(() => undefined))], // prettier-ignore
      ])("is still to be said after one that %s", async (_, breakIt) => {
        await revealAll(two);
        breakIt();
        await playIntro(0);
        expect(said()).toBe(false);
        fireEvent.keyDown(document.body, { key: "Escape" });
        await pass(100);
        expect(over()).toBeNull();
        loadIntroFilm.mockResolvedValue({ meta: { W: 560, H: 784 } });
        await playIntro(1);
        expect(said()).toBe(true);
      });

      it("is still to be said after one that this browser can never play, which goes", async () => {
        await revealAll(two);
        cannotDecode("/sec-1.webp.intro.webp");
        await playIntro(0);
        expect(screen.getByText("This browser can’t play it.")).toBeInTheDocument();
        expect(said()).toBe(false);
        press("Done");
        await pass(100);
        expect(over()).toBeNull();
        // The card itself is still there to be looked at, and the other one keeps its film.
        expect(names()).toEqual(["Play intro, sec-2"]);
        expect(screen.getByRole("button", { name: "Look at sec-1" })).toHaveFocus();
        await playIntro(0);
        expect(engine.film.play).toHaveBeenCalledTimes(1);
        expect(said()).toBe(true);
      });

      it("lands on the card with one tap, and stays there", async () => {
        engine.film.skip.mockImplementationOnce(() => engine.last().onEnd());
        await revealAll(two);
        await playIntro(0);
        const skip = screen.getByRole("button", { name: "Skip" });
        fireEvent.click(skip);
        expect(said()).toBe(false);
        await pass(1_000);
        expect(engine.film.skip).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("button", { name: "Play again" })).toBeInTheDocument();
        expect(over()).toHaveAccessibleName("Introducing sec-1");
      });
    });

    it("fetches nothing before it is asked for", async () => {
      const three = ["sec-1", "sec-2", "sec-3"].map((id) => secret("rare", { id, card: { ...secret("rare").card, id, name: id } })); // prettier-ignore
      owned.films = Object.fromEntries(three.map(({ id }) => [id, `/${id}.webp.intro.webp`]));
      await revealAll(three);
      expect(names()).toEqual(three.map(({ id }) => `Play intro, ${id}`));
      const wanted = [...loadIntroFilm.mock.calls, ...loadIntroAhead.mock.calls].flat();
      expect(wanted).not.toContain("/sec-3.webp.intro.webp");
      fireEvent.click(again()[2]!);
      await pass(100);
      expect(loadIntroFilm).toHaveBeenLastCalledWith("/sec-3.webp.intro.webp");
    });

    it("goes by what is theirs at that moment, and by the phone", async () => {
      owned.films = {};
      const { rerender } = await revealAll([secret("mythic")]);
      expect(again()).toEqual([]);
      // The address was late.
      owned.films = { "sec-1": FILM };
      rerender(<PackPage />);
      expect(names()).toEqual(["Play intro, Pickles"]);
      // The last copy of it has gone.
      owned.films = {};
      rerender(<PackPage />);
      expect(again()).toEqual([]);
    });

    it("is not there for somebody who asked for less motion", async () => {
      setMatchMedia((q) => q.includes("reduce"));
      await revealAll([secret("mythic")]);
      expect(again()).toEqual([]);
    });

    it("is there for somebody saving data, who gets none by itself", async () => {
      savesData.mockReturnValue(true);
      await revealAll([secret("mythic")]);
      // Fetching ahead asks the same question for itself (intro-films.test.ts).
      expect(loadIntroFilm).not.toHaveBeenCalled();
      expect(names()).toEqual(["Play intro, Pickles"]);
    });
  });

  describe("what Reveal all says it costs", () => {
    const button = () => screen.getByRole("button", { name: "Reveal all" });

    it.each<[string, PackSecretSlot[]]>([
      [
        "cards that have an introduction coming",
        [secret("mythic"), secret("rare", { id: "sec-2" })],
      ],
      ["spares, or its absence would give them away", [secret("rare", { duplicate: true, tierBefore: "rare" }), secret("rare", { id: "sec-2", duplicate: true, tierBefore: "rare" })]], // prettier-ignore
    ])("is said over %s", async (_, slots) => {
      await onTheStand(slots);
      expect(button()).toHaveAccessibleDescription("Skips intros");
      expect(screen.getByText("Skips intros")).toBeInTheDocument();
    });

    it.each<[string, () => void]>([
      ["the phone asks for less motion", () => setMatchMedia((q) => q.includes("reduce"))],
      ["the phone saves data", () => savesData.mockReturnValue(true)],
    ])("is not said when %s, for none would play", async (_, set) => {
      set();
      await onTheStand([secret("mythic")]);
      expect(button()).not.toHaveAccessibleDescription();
      expect(screen.queryByText("Skips intros")).toBeNull();
    });
  });

  it.each<[string, () => void, number]>([
    ["is not ready in time", () => loadIntroFilm.mockReturnValue(new Promise(() => undefined)), climb + FILM_GRACE_MS], // prettier-ignore
    ["does not load", () => loadIntroFilm.mockResolvedValue(null), climb],
    ["can never play in this browser", () => loadIntroFilm.mockResolvedValue(UNDECODABLE), climb],
  ])("turns the card as ever when it %s", async (_, breakIt, held) => {
    breakIt();
    await onTheStand([secret("mythic")]);
    await pass(500);
    expect(await holdOf()).toBe(held);
    expect(film()).toBeNull();
    await pass(3_000);
    expect(playReveal).toHaveBeenCalledTimes(1);
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
    expect(cue).toHaveBeenCalledWith("secretImpact");
    expect(saved()).toMatchObject({ revealed: [0] });
  });

  it("ends on the card, with its chime, when it breaks halfway", async () => {
    await playing();
    await pass(3_000);
    act(() => engine.last().onLost());
    expect(faceDown()).toBe(false);
    await pass(FILM_LANDS_MS);
    expect(film()).toBeNull();
    expect(playReveal).toHaveBeenCalledExactlyOnceWith("secret");
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
  });

  it("uses an address that comes in during the climb", async () => {
    owned.films = {};
    const { rerender } = await onTheStand([secret("mythic")]);
    tap();
    await pass(1_000);
    owned.films = { "sec-1": FILM };
    rerender(<PackPage />);
    await pass(climb - 1_000);
    expect(film()).toBeInTheDocument();
    expect(loadIntroFilm).toHaveBeenCalledWith(FILM);
  });

  it("fetches the next card's film while this one is on the stand", async () => {
    owned.films = { "sec-1": FILM };
    await onTheStand([roster("ep-1"), secret("mythic")]);
    expect(loadIntroAhead.mock.calls).toEqual([[FILM]]);
    await pass(5_000);
    expect(engine.createIntroFilm).not.toHaveBeenCalled();
  });

  it("has been seen by somebody who leaves in the middle, set and all", async () => {
    const last = secret("mythic", { completedCollection: { collection: "pets", label: "Pets", size: 4, completedOn: leagueDay() } }); // prettier-ignore
    const { unmount } = await playing([last]);
    unmount();
    await pass(5_000);
    quiet();
    const row = saved()!;
    expect(row).toMatchObject({ revealed: [0], pendingCompletions: [0] });

    // And its set is still celebrated when they are back.
    await onTheStand([last], {
      revealed: row.revealed,
      pendingCompletions: row.pendingCompletions,
    });
    await pass(100);
    expect(screen.getByRole("dialog", { name: /pets/i })).toBeInTheDocument();
    expect(film()).toBeNull();
  });

  it.each<[string, PackSecretSlot, number]>([
    ["a second copy turns as any other does", secret("mythic", { duplicate: true, tierBefore: "mythic" }), 1], // prettier-ignore
    ["a first copy for somebody new has its film", secret("mythic"), 2],
  ])("starts afresh with a pack dealt while the page stayed open: %s", async (_, again, films) => {
    // The film's card on the stand at midnight, and the same card in the next pack.
    await playing([secret("mythic")]);
    act(() => engine.last().onEnd());
    await pass(3_000);
    vi.mocked(cue).mockClear();

    vi.setSystemTime(Date.now() + 24 * 60 * 60_000);
    const row = { dayKey: leagueDay(), identity: "m:me", ids: ["sec-1"], cards: [{ kind: "secret", id: "sec-1" }], revealed: [], cursor: 0 }; // prettier-ignore
    loadPackState.mockResolvedValue(row);
    openPack.mockResolvedValue({ ok: true, day: leagueDay(), fresh: false, packsOpened: 2, cards: [again] }); // prettier-ignore
    fireEvent(document, new Event("visibilitychange"));
    await pass(600);
    expect(faceDown()).toBe(true);
    tap();
    await pass(climb);
    await pass(FILM_LIGHTS_MS);
    expect(engine.film.play).toHaveBeenCalledTimes(films);
    if (films === 2) {
      expect(film()).toBeInTheDocument();
      // Said once a pack, and this is another one.
      expect(screen.getByText("Tap to skip")).toBeInTheDocument();
      return;
    }
    expect(flip()).toBe(`${SECRET_FLIP_MS}ms`);
    await pass(SECRET_FLIP_MS);
    expect(cue).toHaveBeenCalledWith("secretImpact");
  });

  it("gives the streak reward the introduction of the card it bought", async () => {
    claimed.reveal = { milestone: 3, streak: 3, card: secret("rare").card, tierFloor: null, duplicate: false }; // prettier-ignore
    await onTheStand([roster("ep-1")]);
    await pass(500);
    expect(loadIntroFilm).toHaveBeenCalledExactlyOnceWith(FILM);
    for (let ms = 0; ms < 8_000 && !film(); ms += 50) await pass(50);
    expect(film()).toBeInTheDocument();
  });
});

describe("a new athlete with an introduction", () => {
  const FILM = "/ep-1.webp.intro.webp?token=one";
  const film = () => screen.queryByRole("dialog", { name: "Your new card" });
  const platinum = roster("ep-1", { edition: "platinum" });
  const climb = stepAt(5);
  const saved = () => vi.mocked(savePackState).mock.lastCall?.[0];
  async function playing(cards: PackSlot[] = [platinum]) {
    const view = await onTheStand(cards);
    await pass(500);
    tap();
    await pass(climb);
    await pass(FILM_LIGHTS_MS);
    expect(film()).toBeInTheDocument();
    return view;
  }

  beforeEach(() => {
    resetIntroductions();
    vi.setSystemTime(new Date());
    owned.athletes = { "ep-1": FILM };
    owned.filmsOn = true;
    engine.film.skip.mockImplementation(() => engine.last().onEnd());
  });
  afterEach(() => {
    engine.film.skip.mockReset();
    vi.unstubAllGlobals();
  });

  it("plays where the turn would have been, and leaves the finish its own moment", async () => {
    await playing();
    expect(loadIntroFilm).toHaveBeenCalledWith(FILM);
    await pass(9_000);
    expect(faceDown()).toBe(true);
    expect(playEditionShine).not.toHaveBeenCalled();

    act(() => engine.last().onEnd());
    expect(faceDown()).toBe(false);
    await pass(FILM_LANDS_MS);
    expect(film()).toBeNull();
    expect(playEditionShine).not.toHaveBeenCalled();
    await pass(BEAT_MS);
    expect(playEditionShine).toHaveBeenCalledExactlyOnceWith("platinum");
    expect(celebrate).toHaveBeenCalledTimes(1);
    await pass(3_000);
    // The film had music of its own, and nothing landed: the card was there all along.
    expect(playReveal).not.toHaveBeenCalled();
    expect(cue).not.toHaveBeenCalledWith("cardFace");
  });

  it("can be played again from the recap, in the finish that came out of the pack", async () => {
    await onTheStand([platinum]);
    fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));
    for (let ms = 0; ms < 20_000 && step() !== null; ms += 50) await pass(50);
    await pass(3_000);
    markCollected.mockClear();
    fireEvent.click(screen.getByRole("button", { name: /^Play intro/ }));
    await pass(100);
    const again = screen.getByRole("dialog", { name: /^Introducing/ });
    expect(loadIntroFilm).toHaveBeenLastCalledWith(FILM);
    expect(again.style.getPropertyValue("--edn")).toBe(editionStyle("platinum").accent);
    expect(markCollected).not.toHaveBeenCalled();
  });

  it("plays for somebody who had them before the film came out", async () => {
    await playing([{ ...platinum, heldBefore: 1, editionBefore: "platinum", filmOwed: true }]);
    act(() => engine.last().onEnd());
    await pass(FILM_LANDS_MS);
    expect(faceDown()).toBe(false);
    expect(collectCard).toHaveBeenCalledTimes(1);
  });

  it("is theirs from the first frame, once, whatever becomes of the phone", async () => {
    const { unmount } = await onTheStand([platinum]);
    await pass(500);
    tap();
    await pass(climb + FILM_LIGHTS_MS - 1);
    expect(collectCard).not.toHaveBeenCalled();
    await pass(1);
    expect(collectCard).toHaveBeenCalledExactlyOnceWith("ep-1", "base", "platinum");
    expect(markCollected).toHaveBeenCalledExactlyOnceWith("ep-1", "base", "platinum", 1);
    expect(saved()).toMatchObject({ revealed: [0] });

    unmount();
    await pass(5_000);
    expect(collectCard).toHaveBeenCalledTimes(1);
    expect(playReveal).not.toHaveBeenCalled();
  });

  it("gets its usual chime when somebody taps the film away, and then its finish", async () => {
    await playing();
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    await pass(FILM_LANDS_MS);
    expect(film()).toBeNull();
    expect(playReveal).toHaveBeenCalledExactlyOnceWith("base");
    expect(playEditionShine).not.toHaveBeenCalled();
    await pass(BEAT_MS);
    expect(playEditionShine).toHaveBeenCalledTimes(1);
    expect(collectCard).toHaveBeenCalledTimes(1);
  });

  it.each<[string, number]>([
    ["during the climb", climb - 500],
    ["while the film is still on its way", climb + 500],
  ])("is filed and noted as turned when somebody leaves %s", async (_, at) => {
    loadIntroFilm.mockReturnValue(new Promise(() => undefined));
    const { unmount } = await onTheStand([platinum]);
    loadPackState.mockResolvedValue(saved());
    await pass(500);
    tap();
    await pass(at);
    expect(faceDown()).toBe(true);
    unmount();
    await pass(5_000);
    expect(collectCard).toHaveBeenCalledTimes(1);
    // Otherwise it would lie there face down again, to be turned and counted twice.
    expect(saved()).toMatchObject({ revealed: [0], identity: "m:me", cards: [{ id: "ep-1" }] });
  });

  it.each([
    ["a first copy has its film", 0, 1],
    ["a second has none", 1, 0],
  ])("goes by the phone's own count for a guest: %s", async (_, heldBefore, films) => {
    const card = { kind: "roster" as const, id: "ep-1", heldBefore };
    await onTheStand([roster("ep-1", { edition: null, heldBefore: null })], { cards: [card] });
    await pass(500);
    tap();
    await pass(stepAt(1));
    await pass(FILM_LIGHTS_MS);
    expect(engine.film.play).toHaveBeenCalledTimes(films);
  });

  it.each<[string, PackRosterSlot, () => void]>([
    ["another copy", { ...platinum, heldBefore: 1, editionBefore: "platinum" }, () => undefined],
    ["a better finish", { ...platinum, heldBefore: 1, editionBefore: "gold" }, () => undefined],
    ["an athlete with none", platinum, () => (owned.athletes = {})],
    ["anybody with the switch off", platinum, () => (owned.filmsOn = false)],
  ])("has no film for %s, whose turn is what it was", async (_, slot, arrange) => {
    arrange();
    await onTheStand([slot]);
    await pass(500);
    await holdOf();
    expect(playReveal).toHaveBeenCalledExactlyOnceWith("base");
    expect(collectCard).toHaveBeenCalledTimes(1);
    await pass(FLIP_MS);
    expect(cue).toHaveBeenCalledWith("cardFace");
    expect(engine.createIntroFilm).not.toHaveBeenCalled();
    expect(loadIntroAhead).not.toHaveBeenCalled();
  });

  it("plays one after another when a whole pack is new, each fetched while the last is up", async () => {
    owned.athletes = { "ep-1": FILM, "ep-2": "/ep-2.webp.intro.webp" };
    await playing([platinum, roster("ep-2")]);
    expect(loadIntroAhead).toHaveBeenCalledWith("/ep-2.webp.intro.webp");
    act(() => engine.last().onEnd());
    await pass(2_000);
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await pass(1_000);
    expect(step()).toBe("2 / 2");
    tap();
    await pass(stepAt(1));
    await pass(FILM_LIGHTS_MS);
    expect(film()).toBeInTheDocument();
    expect(loadIntroFilm).toHaveBeenLastCalledWith("/ep-2.webp.intro.webp");
    expect(engine.film.play).toHaveBeenCalledTimes(2);
  });
});
