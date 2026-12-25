// The commissioner's side of an introduction, in the two places it can be pressed from.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { StartCard } from "./admin/start-card";
import { LiveTimingBar } from "./live-timing-bar";
import type { RunConsole } from "@/hooks/use-run-console";
import { sentFromHere } from "@/lib/intro-press";
import type { IntroRefusal } from "@/lib/intro.functions";
import { EVENT_ID, uuid } from "@/test/fixtures";
import { introduceAthlete, resetIntroductions } from "@/test/introductions";

vi.mock("@/lib/intro.functions", () => import("@/test/introductions"));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const ALICE = uuid(1);
const BOB = uuid(2);
const person = (id: string, name: string, order: number, participation_status: string) => ({
  id,
  participant_id: `p-${id}`,
  running_order: order,
  participation_status,
  participant: { name, profile_image_url: null, fantasy_team_name: null },
});
const field = (alice = "queued", bob = "queued") => [
  person(ALICE, "Alice Ace", 1, alice),
  person(BOB, "Bartholomew Featherstonehaugh-Cholmondeley", 2, bob),
];

const startRun = vi.fn();
function bar(participants = field(), selectedParticipantId = "") {
  const rc = {
    event: { id: EVENT_ID },
    run: null,
    participants,
    selectedParticipantId,
    setSelected: vi.fn(),
    setOnClock: vi.fn(),
    startRun,
  } as unknown as RunConsole;
  return <LiveTimingBar console={rc} />;
}
function card(participants = field(), selectedParticipantId = `p-${ALICE}`) {
  return (
    <StartCard
      event={{ id: EVENT_ID } as never}
      participants={participants as never}
      selectedParticipantId={selectedParticipantId}
      onSelect={vi.fn()}
      onStart={startRun}
      onSetOnClock={vi.fn()}
    />
  );
}

const button = () => screen.getByRole("button", { name: /^(Introduce|Sending|Playing)/ });
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const press = async () => {
  fireEvent.click(button());
  await pass(0);
};

beforeEach(() => {
  vi.useFakeTimers();
  resetIntroductions();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe.each([
  ["LiveTimingBar", bar],
  ["StartCard", card],
])("Introduce in %s", (_where, screenFor) => {
  it("sends the athlete picked, and says where it plays", async () => {
    render(screenFor(field(), `p-${BOB}`));
    expect(screen.getByText("Plays on the TV page and on phones watching Live.")).toBeVisible();
    await press();
    expect(introduceAthlete.mock.calls).toEqual([
      [{ data: { eventId: EVENT_ID, eventParticipantId: BOB } }],
    ]);
  });

  it("goes from Sending to a countdown of twelve seconds and back", async () => {
    let answer: (value: { ok: true }) => void = () => undefined;
    introduceAthlete.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    render(screenFor());
    fireEvent.click(button());
    expect(button()).toHaveTextContent("Sending…");
    expect(button()).toBeDisabled();

    await act(async () => answer({ ok: true }));
    expect(screen.getByText("Playing · 12")).toBeInTheDocument();
    expect(button()).toBeDisabled();
    await pass(3_100);
    expect(screen.getByText("Playing · 9")).toBeInTheDocument();
    await pass(9_000);
    expect(button()).toHaveAccessibleName(/^Introduce/);
    expect(button()).toBeEnabled();
  });

  it("does not read the countdown out second by second", async () => {
    render(screenFor());
    await press();
    expect(button()).toHaveAccessibleName("Playing");
    expect(screen.getByText("Playing · 12")).toHaveAttribute("aria-hidden");
    const status = screen.getByRole("status");
    const said = status.textContent;
    await pass(5_000);
    expect(status).toHaveTextContent(said);
  });

  it("is off while somebody is on the clock, and says who", () => {
    render(screenFor(field("queued", "running")));
    expect(button()).toBeDisabled();
    expect(button()).toHaveAccessibleDescription(
      "Not while Bartholomew Featherstonehaugh-Cholmondeley is on the clock.",
    );
  });

  it("never holds up Start Timer: not while sending, not while it plays", async () => {
    let answer: (value: { ok: true }) => void = () => undefined;
    introduceAthlete.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    render(screenFor());
    const start = screen.getByRole("button", { name: "Start Timer" });
    fireEvent.click(button());
    fireEvent.click(start);
    await act(async () => answer({ ok: true }));
    expect(button()).toHaveAccessibleName("Playing");
    fireEvent.click(start);
    expect(startRun).toHaveBeenCalledTimes(2);
  });

  it.each<[IntroRefusal, RegExp]>([
    ["on_clock", /on the clock/],
    ["out_of_field", /out of the field/],
    ["not_in_event", /no longer on the roster/],
    ["unread", /roster couldn't be read/],
    ["not_sent", /screens couldn't be reached/],
  ])("says so when the server answers %s, and can be pressed again", async (reason, says) => {
    introduceAthlete.mockResolvedValueOnce({ ok: false, reason });
    render(screenFor());
    await press();
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(says));
    expect(button()).toBeEnabled();
  });

  it("says so when there is no signal", async () => {
    introduceAthlete.mockRejectedValueOnce(new Error("Admin PIN required"));
    render(screenFor());
    await press();
    expect(toast.error).toHaveBeenCalledWith("Admin PIN required");
    expect(button()).toBeEnabled();
  });

  it("AC 9: marks this device as the one that pressed", async () => {
    render(screenFor());
    expect(sentFromHere()).toBe(false);
    await press();
    expect(sentFromHere()).toBe(true);
  });
});

it("names the athlete on the button where nothing beside it does, and cuts a long name short", () => {
  render(card(field(), `p-${BOB}`));
  const label = screen.getByText("Introduce Bartholomew Featherstonehaugh-Cholmondeley");
  expect(label).toHaveClass("truncate");
});

it("has nobody to introduce once the queue is empty", () => {
  render(bar(field("finished", "finished")));
  expect(button()).toBeDisabled();
});
