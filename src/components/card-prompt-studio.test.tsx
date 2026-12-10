import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { CardPromptStudio } from "./card-prompt-studio";
import type { PromptStudioBundle } from "./card-prompt-tools";
import { formatKnownPerformanceData } from "@/lib/card-prompt-data";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
const serverFnMock = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: () => serverFnMock,
}));

const bundle: PromptStudioBundle = {
  participants: [
    {
      id: "event-participant",
      participant_id: "person",
      participant: { name: "Alex", nickname: "Ace" },
    },
  ],
  stations: [{ id: "station", name: "Sprint", short_name: null, station_order: 1 }],
  runs: [{ id: "run", participant_id: "person", official_time_ms: 12500, is_official: true }],
  splits: [{ run_id: "run", station_id: "station", segment_time_ms: 5000 }],
};

/** Two players, so a switch is a real change of subject. */
const twoPlayers: PromptStudioBundle = {
  ...bundle,
  participants: [
    ...bundle.participants,
    {
      id: "event-participant-2",
      participant_id: "person-2",
      participant: { name: "Blake", nickname: null },
    },
  ],
};

/** The studio on a fresh query client, with the user who drives it. */
function studio(
  over: Partial<Pick<Parameters<typeof CardPromptStudio>[0], "bundle" | "photoUrls">> = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CardPromptStudio
        eventId="event"
        eventName="Combine"
        bundle={bundle}
        photoUrls={undefined}
        {...over}
      />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const clipboard = () =>
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(() => Promise.resolve());

type Save = {
  data?: {
    kind?: string;
    subjectName?: string;
    eventParticipantId?: string | null;
    parentPromptId?: string;
  };
};
/** History writes of one kind, optionally for one subject. */
const saves = (kind: string, subjectName?: string) =>
  serverFnMock.mock.calls
    .map(([value]) => value as Save | undefined)
    .filter(
      (value) =>
        value?.data?.kind === kind && (!subjectName || value.data.subjectName === subjectName),
    );
const button = (name: string) => screen.getByRole("button", { name });

describe("formatKnownPerformanceData", () => {
  it("uses the underlying participant id and formats player data", () => {
    expect(formatKnownPerformanceData(bundle, "person")).toContain("Best official time: 12.50");
    expect(formatKnownPerformanceData(bundle, "event-participant")).toContain(
      "Official run: unavailable",
    );
  });

  it("does not turn missing performance data into zeroes", () => {
    const empty = { ...bundle, runs: [], splits: [] };
    const output = formatKnownPerformanceData(empty, "person");
    expect(output).toContain("unavailable");
    expect(output).not.toContain("00.00");
  });
});

/**
 * Open a Radix Select and choose an option.
 *
 * Retried rather than a single click: the studio's history query settles while
 * the dropdown is opening, and under full-suite load that re-render can land
 * between pointerdown and the content mounting, leaving the select closed. A
 * person just taps again; so does this.
 */
async function pick(
  user: ReturnType<typeof userEvent.setup>,
  combobox: string,
  option: string | RegExp,
) {
  const target = await waitFor(
    async () => {
      const trigger = screen.getByRole("combobox", { name: combobox });
      if (trigger.getAttribute("data-state") !== "open") await user.click(trigger);
      return screen.getByRole("option", { name: option });
      // The default second is shorter than one retry takes under full-suite load.
    },
    { timeout: 5000 },
  );
  await user.click(target);
}

describe("CardPromptStudio", () => {
  beforeEach(() => {
    serverFnMock.mockResolvedValue({ templates: [], runs: [], id: "history-id" });
    HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
    HTMLElement.prototype.setPointerCapture = vi.fn();
    HTMLElement.prototype.releasePointerCapture = vi.fn();
    HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    delete (HTMLElement.prototype as Partial<HTMLElement>).hasPointerCapture;
    delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
    delete (HTMLElement.prototype as Partial<HTMLElement>).releasePointerCapture;
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    vi.restoreAllMocks();
  });

  it("does not generate against built-in text while persisted templates are loading", async () => {
    serverFnMock.mockImplementation(() => new Promise(() => undefined));
    const user = studio();
    await pick(user, "Participant", /Alex/);
    expect(button("Generate prompt")).toBeDisabled();
  });

  it("keeps clipboard success and warns when initial history persistence fails", async () => {
    serverFnMock.mockRejectedValue(new Error("history unavailable"));
    const user = studio();

    const writeText = clipboard();
    await pick(user, "Participant", /Alex/);
    const generate = button("Generate prompt");
    await waitFor(() => expect(generate).toBeEnabled());
    await user.click(generate);
    await user.click(button("Copy prompt"));
    expect(writeText).toHaveBeenCalled();
    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith("Prompt copied, but history could not be saved"),
    );
  });

  it("generates and copies a player prompt and revision", async () => {
    const user = studio({ photoUrls: { "event-participant": "https://example.test/alex.jpg" } });

    const writeText = clipboard();

    await pick(user, "Participant", /Alex/);
    await user.click(button("Generate prompt"));
    const preview = screen.getByLabelText("Generated prompt preview") as HTMLTextAreaElement;
    expect(preview.value).toContain("Rank: 1 of 1");
    expect(preview.value).toContain("Nickname: Ace");
    await user.click(button("Copy prompt"));
    expect(writeText).toHaveBeenCalledWith(preview.value);
    expect(toast.success).toHaveBeenCalledWith("Prompt copied");

    await user.type(screen.getByLabelText("Revision instructions"), "Change the headline.");
    await user.click(button("Copy revision prompt"));
    expect(writeText).toHaveBeenLastCalledWith(
      expect.stringContaining("CHANGE ONLY THE FOLLOWING"),
    );
  });

  it("switches to a secret series and requires subject plus association", async () => {
    const user = studio();
    await pick(user, "Series", "Secret Pet");
    expect(screen.queryByRole("combobox", { name: "Participant" })).not.toBeInTheDocument();
    const generate = button("Generate prompt");
    expect(generate).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Pickles" } });
    fireEvent.change(screen.getByLabelText("Owner / association"), { target: { value: "Maya" } });
    await waitFor(() => expect(generate).toBeEnabled());
    await user.click(generate);
    expect(
      (screen.getByLabelText("Generated prompt preview") as HTMLTextAreaElement).value,
    ).toContain("Subject name: Pickles");
  });

  it("does not associate standalone history with the previously selected player", async () => {
    const user = studio();
    clipboard();
    await pick(user, "Participant", /Alex/);
    await pick(user, "Series", "Secret Pet");
    await user.type(screen.getByLabelText("Name"), "Pickles");
    await user.type(screen.getByLabelText("Owner / association"), "Maya");
    await user.click(button("Generate prompt"));
    await user.click(button("Copy prompt"));
    await waitFor(() => {
      expect(saves("initial")[0]?.data?.eventParticipantId).toBeNull();
    });
  });

  it("falls back to a participant profile image", async () => {
    const profileBundle: PromptStudioBundle = {
      ...bundle,
      participants: [
        {
          ...bundle.participants[0],
          participant: {
            name: "Alex",
            nickname: "Ace",
            profile_image_url: "https://example.test/profile.jpg",
          },
        },
      ],
    };
    const user = studio({ bundle: profileBundle });
    await pick(user, "Participant", /Alex/);
    expect(screen.getByRole("img", { name: "Alex reference" })).toHaveAttribute(
      "src",
      "https://example.test/profile.jpg",
    );
  });

  it("binds revision instructions to the generated subject snapshot", async () => {
    const user = studio({ bundle: twoPlayers });
    const writeText = clipboard();
    await pick(user, "Participant", /Alex/);
    await user.click(button("Generate prompt"));
    await pick(user, "Participant", "Blake");
    await user.type(screen.getByLabelText("Revision instructions"), "Change one detail.");
    await user.click(button("Copy revision prompt"));
    expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining("card for Alex"));
    expect(writeText).not.toHaveBeenLastCalledWith(expect.stringContaining("card for Blake"));
  });

  it("claims a batch item before awaiting history persistence", async () => {
    let resolveSave!: (value: { id: string }) => void;
    const pendingSave = new Promise<{ id: string }>((resolve) => {
      resolveSave = resolve;
    });
    serverFnMock.mockImplementation((value?: { data?: { kind?: string } }) =>
      value?.data?.kind === "initial"
        ? pendingSave
        : Promise.resolve({ templates: [], runs: [], id: "history-id" }),
    );
    const user = studio();
    clipboard();
    await user.click(screen.getByText("Batch Production"));
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Build Batch" }));
    const copy = screen.getByRole("button", { name: "Copy Prompt" });
    fireEvent.click(copy);
    fireEvent.click(copy);
    await waitFor(() => expect(saves("initial")).toHaveLength(1));
    resolveSave({ id: "batch-history" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Copy Prompt" })).toBeEnabled());
  });

  // Saving the original behind a revision is a round trip, and nothing disables
  // Generate while it runs. The admin who moves on to the next player during it
  // used to have that player's prompt stamped with the LAST one's history id.
  describe("generating for the next player while a revision is still saving", () => {
    /**
     * Hold Alex's initial save open, start a revision behind it, then generate
     * for Blake. Resolves the save and hands back the settled screen.
     */
    async function clobber() {
      let resolveInitial!: (value: { id: string }) => void;
      const pendingInitial = new Promise<{ id: string }>((resolve) => {
        resolveInitial = resolve;
      });
      let initials = 0;
      let revisions = 0;
      serverFnMock.mockImplementation((value?: { data?: { kind?: string } }) => {
        if (value?.data?.kind === "initial") {
          initials += 1;
          return initials === 1 ? pendingInitial : Promise.resolve({ id: "blake-initial" });
        }
        if (value?.data?.kind === "revision") {
          revisions += 1;
          return Promise.resolve({ id: `revision-${revisions}` });
        }
        return Promise.resolve({ templates: [], runs: [] });
      });
      const user = studio({ bundle: twoPlayers });

      clipboard();

      await pick(user, "Participant", /Alex/);
      await user.click(button("Generate prompt"));
      fireEvent.click(button("Copy prompt"));

      await user.type(screen.getByLabelText("Revision instructions"), "Change one detail.");
      fireEvent.click(button("Copy revision prompt"));

      // Alex's initial is still in the air. Move on to Blake.
      await pick(user, "Participant", "Blake");
      await user.click(button("Generate prompt"));

      resolveInitial({ id: "alex-initial" });
      await waitFor(() => expect(saves("revision")).toHaveLength(1));
      await waitFor(() => expect(button("Copy revision prompt")).toBeEnabled());
      return user;
    }

    it("still saves the new player's own initial when it is copied", async () => {
      await clobber();

      fireEvent.click(button("Copy prompt"));

      await waitFor(() => expect(saves("initial", "Blake")).toHaveLength(1));
    });

    it("parents the new player's revision to their own original", async () => {
      const user = await clobber();

      await user.clear(screen.getByLabelText("Revision instructions"));
      await user.type(screen.getByLabelText("Revision instructions"), "Tweak for Blake.");
      fireEvent.click(button("Copy revision prompt"));

      await waitFor(() => {
        const blake = saves("revision", "Blake");
        expect(blake).toHaveLength(1);
        // Alex's id here is what the server refuses, behind a warning that says
        // nothing about which player went wrong.
        expect(blake[0]?.data?.parentPromptId).toBe("blake-initial");
        expect(blake[0]?.data?.eventParticipantId).toBe("event-participant-2");
      });
    });
  });
});
