// The big screen in front of the party, which is the worst place to be wrong.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import TvPage from "./tv";
import { EVENT_ID, makeBundle, makeParticipant, makeRun, resetFixtureIds } from "@/test/fixtures";
import { engine, hearIntroduction, resetIntroductions } from "@/test/introductions";

const useEventBundle = vi.fn();

vi.mock("@/hooks/use-event-bundle", () => ({
  useEventBundle: (...args: unknown[]) => useEventBundle(...args),
}));

const cardUrls = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
vi.mock("@/hooks/use-photo-urls", () => ({
  useEventPhotoUrls: () => ({ data: {} }),
  useEventCardUrls: () => cardUrls,
}));

vi.mock("@/lib/intro-channel", () => import("@/test/introductions"));
vi.mock("@/lib/intro.functions", () => import("@/test/introductions"));
vi.mock("@/lib/intro-films", () => import("@/test/introductions"));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: (fn: unknown) => fn,
}));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    Link: (props: { to: string; children: ReactNode }) => <a href={props.to}>{props.children}</a>,
  };
});

// Precompiled dists create elements through React.createElement, and a stubbed
// module cannot hand React an undefined element type.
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

function showBundle(
  over: Parameters<typeof makeBundle>[0],
  failedTables: string[] = [],
  error: Error | null = null,
) {
  useEventBundle.mockReturnValue({
    event: { id: EVENT_ID, name: "Draft Combine", year: 2026, active: true },
    bundle: makeBundle({ ...over, failed: failedTables }),
    loading: false,
    error,
    failedTables,
    realtimeDegraded: false,
    refetch: vi.fn(async () => {}),
  });
}

beforeEach(() => {
  resetFixtureIds();
  useEventBundle.mockReset();
  resetIntroductions();
  cardUrls.data = {};
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("TvPage standings", () => {
  it("takes a scratched athlete off the board even when they hold the fastest time", () => {
    // Ranking official runs kept them at slot 1 with the whole party watching,
    // while their own card already read dnf.
    const clean = makeParticipant({
      participation_status: "finished",
      participant: { id: "p-clean", name: "Alice Ace", nickname: null },
    });
    const gone = makeParticipant({
      participation_status: "scratched",
      participant: { id: "p-gone", name: "Dave Dropout", nickname: null },
    });
    showBundle({
      participants: [clean, gone],
      runs: [
        makeRun({ participant_id: clean.participant_id, official_time_ms: 90_000 }),
        makeRun({ participant_id: gone.participant_id, official_time_ms: 40_000 }),
      ],
    });

    render(<TvPage />);
    expect(screen.queryByText("Dave Dropout")).toBeNull();
    expect(screen.getByText("Alice Ace")).toBeInTheDocument();
  });

  it("lists somebody re-timed once, at their best run", () => {
    const ep = makeParticipant({
      participation_status: "finished",
      participant: { id: "p-1", name: "Alice Ace", nickname: null },
    });
    showBundle({
      participants: [ep],
      runs: [
        makeRun({ participant_id: ep.participant_id, official_time_ms: 70_000 }),
        makeRun({ participant_id: ep.participant_id, official_time_ms: 55_000 }),
      ],
    });

    render(<TvPage />);
    expect(screen.getAllByText("Alice Ace")).toHaveLength(1);
    expect(screen.getByText("55.00")).toBeInTheDocument();
  });

  it("shares the number on a dead heat rather than numbering it 1 and 2", () => {
    const alice = makeParticipant({
      participation_status: "finished",
      participant: { id: "p-a", name: "Alice Ace", nickname: null },
    });
    const bob = makeParticipant({
      participation_status: "finished",
      participant: { id: "p-b", name: "Bob Bison", nickname: null },
    });
    showBundle({
      participants: [alice, bob],
      runs: [
        makeRun({ participant_id: alice.participant_id, official_time_ms: 60_000 }),
        makeRun({ participant_id: bob.participant_id, official_time_ms: 60_000 }),
      ],
    });

    render(<TvPage />);
    expect(screen.getAllByText("1")).toHaveLength(2);
    expect(screen.queryByText("2")).toBeNull();
  });
});

describe("TvPage when a read has failed", () => {
  it("says the roster read failed rather than showing a wall of em dashes", () => {
    // The board's blind spot: a failed roster read fills sixteen slots with places, times and no
    // names.
    showBundle(
      { participants: [], runs: [makeRun({ participant_id: "p-a", official_time_ms: 50_000 })] },
      ["event_participants"],
    );
    render(<TvPage />);

    expect(screen.getByText("Couldn't read the roster just now — retrying")).toBeInTheDocument();
  });

  it("does not claim the results were unreadable when only the splits failed", () => {
    showBundle({ participants: [], runs: [] }, ["splits"]);
    render(<TvPage />);

    expect(screen.getByText("No official times yet.")).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't read the results/)).toBeNull();
  });

  it("does not blame the results when only the roster failed before anyone finished", () => {
    // The roster banner is the true sentence here; the empty board is a combine
    // with no official times, which a failed roster read cannot cause.
    showBundle({ participants: [], runs: [] }, ["event_participants"]);
    render(<TvPage />);

    expect(screen.getByText("No official times yet.")).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't read the results/)).toBeNull();
    expect(screen.getByText("Couldn't read the roster just now — retrying")).toBeInTheDocument();
  });
});

describe("TvPage introductions", () => {
  const next = makeParticipant({
    id: "ep-next",
    participant: { id: "p-next", name: "Cara Carter", nickname: null },
  });
  const other = (participation_status: string) =>
    makeParticipant({
      id: "ep-other",
      participation_status,
      participant: { id: "p-other", name: "Bob Bison", nickname: null },
    });
  const film = () => screen.queryByRole("dialog", { name: "Introducing Cara Carter" });

  beforeEach(() => {
    vi.useFakeTimers();
    cardUrls.data = { "ep-next": { front: { large: "/c.webp", intro: "/c.intro.webp" } } };
    showBundle({ participants: [next, other("queued")] });
  });

  it.each<[string, () => void]>([
    ["somebody goes on the clock", () => showBundle({ participants: [next, other("running")] })],
    ["the roster cannot be read", () => showBundle({ participants: [] }, ["event_participants"])],
    ["the read fails", () => showBundle({ participants: [next] }, [], new Error("offline"))],
  ])("AC 5: plays one over the board, and is gone when %s", async (_label, badNews) => {
    const { rerender } = render(<TvPage />);
    await hearIntroduction("ep-next");
    expect(film()).toBeInTheDocument();
    expect(engine.film.play).toHaveBeenCalled();

    badNews();
    rerender(<TvPage />);
    expect(film()).toBeNull();
    expect(engine.film.dispose).toHaveBeenCalled();
  });

  describe("sound", () => {
    /** Web Audio as a browser has it: the state is the browser's, and it says when it changes. */
    class FakeAudio extends EventTarget {
      static made: FakeAudio[] = [];
      state = "suspended";
      constructor() {
        super();
        FakeAudio.made.push(this);
      }
      become(state: string) {
        this.state = state;
        this.dispatchEvent(new Event("statechange"));
      }
      resume = vi.fn(async () => this.become("running"));
      suspend = vi.fn(async () => this.become("suspended"));
      close = vi.fn(async () => this.become("closed"));
    }
    const press = async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Sound/ }));
      await act(() => vi.advanceTimersByTimeAsync(0));
    };

    beforeEach(() => {
      FakeAudio.made = [];
      vi.stubGlobal("AudioContext", FakeAudio);
    });

    it("starts off, makes nothing until it is pressed, and then goes with the film", async () => {
      const { unmount } = render(<TvPage />);
      expect(screen.getByRole("button", { name: "Sound off" })).toBeInTheDocument();
      expect(FakeAudio.made).toHaveLength(0);

      await press();
      expect(screen.getByRole("button", { name: "Sound on" })).toBeInTheDocument();
      await hearIntroduction("ep-next");
      expect(engine.last().audio).toBe(FakeAudio.made[0]);

      unmount();
      expect(FakeAudio.made[0]?.close).toHaveBeenCalled();
    });

    it("says off when the browser stops it, and a press brings the same one back", async () => {
      render(<TvPage />);
      await press();
      act(() => FakeAudio.made[0]?.become("suspended"));
      expect(screen.getByRole("button", { name: "Sound off" })).toBeInTheDocument();
      await hearIntroduction("ep-next");
      expect(engine.last().audio).toBeNull();

      await press();
      expect(screen.getByRole("button", { name: "Sound on" })).toBeInTheDocument();
      expect(FakeAudio.made).toHaveLength(1);
      await press();
      expect(FakeAudio.made[0]?.suspend).toHaveBeenCalled();
    });

    it("is not offered on a television without Web Audio", () => {
      vi.stubGlobal("AudioContext", undefined);
      render(<TvPage />);
      expect(screen.queryByRole("button", { name: /^Sound/ })).toBeNull();
    });
  });
});
