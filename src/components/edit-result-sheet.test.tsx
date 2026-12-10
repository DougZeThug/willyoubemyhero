/**
 * The sheet's arithmetic is the part admins trust while standing in a garden:
 * each box is that station's own time, the running clock beside it and the
 * official total have to follow every keystroke, and a typed course time has to
 * stop them following.
 */
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EditResultSheet } from "./edit-result-sheet";

const serverFnMock = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: () => serverFnMock,
}));

const bundle = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/hooks/use-event-bundle", () => ({
  useEventBundle: () => ({ bundle: bundle.current }),
}));

const EVENT = "00000000-0000-4000-8000-0000000000ff";
const PLAYER = "00000000-0000-4000-8000-0000000000aa";

function station(id: string, short: string, order: number) {
  return {
    id,
    name: short,
    short_name: short,
    description: null,
    station_order: order,
    icon: null,
    split_enabled: true,
    penalty_amount_ms: 0,
    active: true,
  };
}

function renderSheet() {
  const user = userEvent.setup();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <EditResultSheet
        eventId={EVENT}
        participantId={PLAYER}
        participantName="Isaiah Ament"
        open
        onOpenChange={() => {}}
      />
    </QueryClientProvider>,
  );
  return user;
}

const course = () => screen.getByLabelText<HTMLInputElement>(/course time/i);

// Types each box in order: `{ FLIP: "15.00" }` fills the FLIP station's own time.
async function fill(user: ReturnType<typeof userEvent.setup>, legs: Record<string, string>) {
  for (const [short, value] of Object.entries(legs)) {
    await user.type(screen.getByLabelText(`${short} time`), value);
  }
}

// Presses the save button and hands back what went to the server.
async function save(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
  await user.click(screen.getByRole("button", { name }));
  await waitFor(() => expect(serverFnMock).toHaveBeenCalled());
  return serverFnMock.mock.calls[0][0].data;
}

function saved(splits: [station: string, cumulative: number][]) {
  bundle.current = {
    ...bundle.current,
    runs: [{ id: "run-1", participant_id: PLAYER, is_official: true, raw_time_ms: 101_320 }],
    splits: splits.map(([station_id, cumulative_time_ms]) => ({
      run_id: "run-1",
      station_id,
      cumulative_time_ms,
    })),
  };
}

beforeEach(() => {
  serverFnMock.mockReset().mockResolvedValue({ ok: true });
  bundle.current = {
    stations: [station("a", "FLIP", 1), station("b", "CORN", 2), station("c", "PONG", 3)],
    runs: [],
    splits: [],
    penalties: [],
  };
});

describe("EditResultSheet", () => {
  it("adds the station times up into the course time, with the running clock beside each", async () => {
    const user = renderSheet();
    await fill(user, { FLIP: "15.00", CORN: "25.00" });

    await waitFor(() => expect(course().value).toBe("40.00"));
    expect(screen.getByText("at 15.00")).toBeInTheDocument();
    expect(screen.getByText("at 40.00")).toBeInTheDocument();
  });

  it("moves every later station when a middle one is corrected", async () => {
    const user = renderSheet();
    await fill(user, { FLIP: "15.00", CORN: "25.00", PONG: "10.00" });
    await user.clear(screen.getByLabelText("CORN time"));
    await fill(user, { CORN: "35.00" });

    expect(screen.getByText("at 15.00")).toBeInTheDocument();
    expect(screen.getByText("at 50.00")).toBeInTheDocument();
    expect(screen.getByText("at 1:00.00")).toBeInTheDocument();
    await waitFor(() => expect(course().value).toBe("1:00.00"));
  });

  it("skips blank stations in the running clock", async () => {
    await fill(renderSheet(), { FLIP: "15.00", PONG: "10.00" });
    expect(screen.getByText("at 25.00")).toBeInTheDocument();
  });

  it("lets a typed course time win over the stations", async () => {
    const user = renderSheet();
    await user.type(course(), "1:00.00");
    await fill(user, { FLIP: "15.00" });

    expect(course().value).toBe("1:00.00");
    expect(screen.getByText(/from splits/i)).toBeInTheDocument();
  });

  it("adds penalties on top of the station total", async () => {
    const user = renderSheet();
    await fill(user, { FLIP: "40.00" });
    await user.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(screen.getByText("45.00")).toBeInTheDocument());
  });

  it("saves cumulative splits, not the per-station times", async () => {
    const user = renderSheet();
    await fill(user, { FLIP: "15.00", CORN: "25.00" });

    expect((await save(user, /add result/i)).splits).toEqual([
      { stationId: "a", cumulative_time_ms: 15000 },
      { stationId: "b", cumulative_time_ms: 40000 },
    ]);
  });

  it("puts a leg typed past the hundredths on the same grid as the course time", async () => {
    // parseTime keeps three decimals; the course box keeps two. The leg used to
    // be saved as typed under a rounded course time, and the server's segment
    // times — what stationKing is awarded on — came out 5ms short.
    const user = renderSheet();
    await fill(user, { FLIP: "15.005" });

    await waitFor(() => expect(course().value).toBe("15.01"));
    expect(screen.getByText("at 15.01")).toBeInTheDocument();
    expect(screen.queryByText(/from splits/i)).not.toBeInTheDocument();

    const sent = await save(user, /add result/i);
    expect(sent.raw_time_ms).toBe(15_010);
    expect(sent.splits).toEqual([{ stationId: "a", cumulative_time_ms: 15_010 }]);
  });

  it("re-saves an existing result without shaving time off it", async () => {
    // Opening a result and saving it untouched used to drift down a hundredth
    // per leg, because the boxes were seeded from a truncating formatter.
    saved([
      ["a", 15_350],
      ["b", 53_560],
      ["c", 101_320],
    ]);
    const user = renderSheet();
    await waitFor(() => expect(course().value).toBe("1:41.32"));

    const sent = await save(user, /save result/i);
    expect(sent.raw_time_ms).toBe(101_320);
    expect(sent.splits).toEqual([
      { stationId: "a", cumulative_time_ms: 15_350 },
      { stationId: "b", cumulative_time_ms: 53_560 },
      { stationId: "c", cumulative_time_ms: 101_320 },
    ]);
  });

  it("keeps the saved course time when splits are off the hundredth grid", async () => {
    // Rounding each leg gap independently added a hundredth per open; the legs
    // now come from rounded cumulatives, so re-opening is lossless.
    saved([
      ["a", 15_354],
      ["b", 53_558],
      ["c", 101_317],
    ]);
    const user = renderSheet();
    await waitFor(() => expect(course().value).toBe("1:41.32"));
    expect(screen.getByText("at 1:41.32")).toBeInTheDocument();

    const sent = await save(user, /save result/i);
    expect(sent.raw_time_ms).toBe(101_320);
    expect(sent.splits.at(-1).cumulative_time_ms).toBe(101_320);
  });

  it("snaps a hand-typed course time onto the hundredth grid like the legs", async () => {
    // official_time_ms is the course time plus the penalties and is what the board
    // and the records sort on, so a stray 5ms here outranks a hundredth nobody sees.
    const user = renderSheet();
    await user.type(course(), "15.005");
    expect((await save(user, /add result/i)).raw_time_ms).toBe(15_010);
  });

  it("snaps a hand-typed penalty onto the hundredth grid like the legs", async () => {
    const user = renderSheet();
    await user.type(course(), "15.00");
    await user.click(screen.getByRole("button", { name: "Add" }));
    const penaltyTime = screen.getByLabelText("Penalty time");
    await user.clear(penaltyTime);
    await user.type(penaltyTime, "5.005");
    // The pill and the payload must agree: 15.00 + 5.01, not 15.00 + 5.005.
    await waitFor(() => expect(screen.getByText("20.01")).toBeInTheDocument());

    expect((await save(user, /add result/i)).penalties[0].penalty_ms).toBe(5_010);
  });
});
