// The name box for a signed-in non-roster player, which e2e cannot reach. Pinned by class;
// card-social's identical box proves the 44px and 16px in a browser (§23 F1, F2).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { createQueryWrapper } from "@/test/query";
import { getMemberToken, setMemberToken } from "@/lib/member-token";
import { snapshotLocalCollection } from "@/lib/adopt-collection";
import { STORAGE_KEYS } from "@/lib/storage-keys";

const createCollectorIdentity = vi.fn();
const toastError = vi.fn();
const toastSuccess = vi.fn();
const authUser = vi.fn();

vi.mock("@tanstack/react-router", () => ({
  Link: (props: { to: string; children: ReactNode }) => <a href={props.to}>{props.children}</a>,
}));

vi.mock("@/lib/collector.functions", () => ({
  createCollectorIdentity: (...a: unknown[]) => createCollectorIdentity(...a),
}));

vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useServerFn: (fn: unknown) => fn };
});

vi.mock("@/hooks/use-account", () => ({ useAuthUser: () => authUser() }));

const adoptLocalCollection = vi.fn();
const holdForAdoption = vi.fn();
const releaseAdoptionHold = vi.fn();

vi.mock("@/lib/adopt-collection", () => ({
  snapshotLocalCollection: vi.fn().mockResolvedValue({ "ep-1": { eventParticipantId: "ep-1" } }),
  adoptLocalCollection: (...a: unknown[]) => adoptLocalCollection(...a),
  holdForAdoption: (...a: unknown[]) => holdForAdoption(...a),
  releaseAdoptionHold: (...a: unknown[]) => releaseAdoptionHold(...a),
}));

vi.mock("sonner", () => ({
  toast: {
    error: (...a: unknown[]) => toastError(...a),
    success: (...a: unknown[]) => toastSuccess(...a),
  },
}));

const PID = "00000000-0000-4000-8000-0000000000aa";

/** Only the two fields the component reads; the rest of `User` is not its business. */
function user(email: string | null = "jane.doe@example.com"): User {
  return { id: "auth-1", email } as User;
}

async function renderSignup(props: { compact?: boolean } = {}) {
  const { CollectorSignup } = await import("./collector-signup");
  const { wrapper } = createQueryWrapper();
  return render(<CollectorSignup {...props} />, { wrapper });
}

async function renderGate(props: { compact?: boolean } = {}) {
  const { CollectorSignupGate } = await import("./collector-signup");
  const { wrapper } = createQueryWrapper();
  return render(<CollectorSignupGate {...props} />, { wrapper });
}

/** A signed token this device would actually keep — `getMemberToken` parses it. */
const TOKEN = `m.${PID}.${Date.now() + 90 * 86_400_000}.signature`;

const nameBox = () => screen.getByPlaceholderText("Your name");
const startTrading = () => userEvent.click(screen.getByRole("button", { name: "Save my name" }));
const addName = () => userEvent.click(screen.getByRole("button", { name: "Add name" }));
const signedOut = () => authUser.mockReturnValue({ user: null, loading: false });
const member = () => setMemberToken(`m.${PID}.${Date.now() + 60_000}.signature`, "Doug");

beforeEach(() => {
  window.localStorage.clear();
  createCollectorIdentity
    .mockReset()
    .mockResolvedValue({ token: TOKEN, name: "Jane Doe", participantId: PID, guestIds: [] });
  adoptLocalCollection.mockReset().mockResolvedValue(undefined);
  holdForAdoption.mockReset().mockImplementation(() => Promise.resolve());
  releaseAdoptionHold.mockReset().mockImplementation(() => Promise.resolve());
  toastError.mockReset();
  toastSuccess.mockReset();
  authUser.mockReset().mockReturnValue({ user: user(), loading: false });
});

describe("the touch floor", () => {
  // 16px until the pointer is a mouse, via `pointer-fine:`, since a landscape phone passes `md:`.
  it("keeps the name box at 16px until the pointer is a mouse", async () => {
    await renderSignup();
    expect(nameBox()).toHaveClass(
      "min-h-11",
      "text-base",
      "pointer-fine:min-h-0",
      "pointer-fine:text-sm",
    );
  });
});

describe("somebody on the roster who is about to name a second collection", () => {
  it("is told about their code before they type", async () => {
    await renderSignup();
    expect(screen.getByRole("link", { name: "Use your player code instead" })).toHaveAttribute(
      "href",
      "/claim",
    );
  });
});

describe("the gate", () => {
  // prettier-ignore
  it.each([
    ["while the session is still loading", () => authUser.mockReturnValue({ user: null, loading: true })],
    ["for a signed-out guest, who gets the claim flow instead", signedOut],
    ["once they have a player, who is already reachable", member],
  ])("stays shut, compact or not, %s", async (_, arrange) => {
    arrange();
    for (const compact of [false, true]) {
      const { unmount } = await renderGate({ compact });
      expect(screen.queryByPlaceholderText("Your name")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Add name" })).not.toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "What should friends call you?" })).not.toBeInTheDocument();
      unmount();
    }
  });

  it("opens for the case it exists for: signed in, no player, passing compact through", async () => {
    const { unmount } = await renderGate();
    expect(await screen.findByPlaceholderText("Your name")).toBeInTheDocument();
    unmount();
    await renderGate({ compact: true });
    expect(await screen.findByRole("button", { name: "Add name" })).toBeInTheDocument();
  });
});

// The pack screen's short viewport: opt-in, one row until tapped.
describe("compact", () => {
  it("collapses to the heading and an Add name button, with no input", async () => {
    await renderSignup({ compact: true });
    expect(screen.getAllByRole("heading", { name: "What should friends call you?" })).toHaveLength(
      1,
    );
    expect(screen.getByRole("button", { name: "Add name" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByPlaceholderText("Your name")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save my name" })).not.toBeInTheDocument();
  });

  it("expands in place to the named form, focuses the box, and submits as the open one does", async () => {
    await renderSignup({ compact: true });
    const controls = screen.getByRole("button", { name: "Add name" }).getAttribute("aria-controls");
    await addName();

    // Named for assistive tech, not just by its placeholder.
    const box = screen.getByLabelText("Your name");
    expect(box).toHaveFocus();
    expect(box.closest("form")).toHaveAttribute("id", controls);
    expect(screen.queryByRole("button", { name: "Add name" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: "What should friends call you?" })).toHaveLength(
      1,
    );

    await startTrading();
    await waitFor(() =>
      expect(createCollectorIdentity).toHaveBeenCalledWith({ data: { displayName: "Jane Doe" } }),
    );
  });

  it("is off by default: the vault and trade page get the named form directly, unfocused", async () => {
    await renderSignup();
    expect(screen.getByLabelText("Your name")).toBeInstanceOf(HTMLInputElement);
    expect(nameBox()).not.toHaveFocus();
    expect(screen.queryByRole("button", { name: "Add name" })).not.toBeInTheDocument();
  });
});

describe("naming yourself", () => {
  it("suggests a name from the email local part", async () => {
    await renderSignup();
    expect(nameBox()).toHaveValue("Jane Doe");
  });

  it("refuses a name too short to identify anyone", async () => {
    authUser.mockReturnValue({ user: user("a@example.com"), loading: false });
    await renderSignup();
    expect(screen.getByRole("button", { name: "Save my name" })).toBeDisabled();
  });

  it("sends the trimmed name and says who you are now", async () => {
    await renderSignup();
    await userEvent.clear(nameBox());
    await userEvent.type(nameBox(), "  Bob Blitz  ");
    await startTrading();

    await waitFor(() =>
      expect(createCollectorIdentity).toHaveBeenCalledWith({ data: { displayName: "Bob Blitz" } }),
    );
    expect(toastSuccess).toHaveBeenCalledWith("You're in, Jane Doe");
  });

  it("reports a failed set-up rather than clearing the box", async () => {
    createCollectorIdentity.mockRejectedValue(new Error("Name already taken"));
    await renderSignup();
    await startTrading();

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Name already taken"));
    expect(nameBox()).toHaveValue("Jane Doe");
  });
});

// createCollector files no card copies, so a token over a failed upload reads as owning nothing, a
// delete. /claim and the account sync take the token back; this did not.
describe("when the cards can't be uploaded", () => {
  /** Renders the form, presses Start trading and waits for the toast it ends on. */
  async function submitUntil(toast: typeof toastError, message: unknown) {
    await renderSignup();
    await startTrading();
    await waitFor(() => expect(toast).toHaveBeenCalledWith(message));
  }

  it("retries once, because the first request off a woken phone is the flaky one", async () => {
    adoptLocalCollection
      .mockRejectedValueOnce(new Error("network"))
      .mockImplementation(() => Promise.resolve());
    await submitUntil(toastSuccess, "You're in, Jane Doe");
    expect(adoptLocalCollection).toHaveBeenCalledTimes(2);
    expect(getMemberToken()).toBe(TOKEN);
  });

  it("takes the token back off when the retry fails too, so nothing is pruned", async () => {
    adoptLocalCollection.mockRejectedValue(new Error("network"));
    await submitUntil(toastError, expect.stringMatching(/couldn't be transferred/i));
    expect(getMemberToken()).toBeNull();
    // Not "You're in" over a handoff that did not happen.
    expect(toastSuccess).not.toHaveBeenCalled();
    // Nobody is reconciling any more, so nothing is owed a hold: released with no
    // query client, because there is no refetch to wait for.
    expect(releaseAdoptionHold).toHaveBeenCalledTimes(1);
    expect(releaseAdoptionHold.mock.calls[0]).toHaveLength(2);
  });

  // The guest pass is gone by then, so nothing could say it any more once they sign in again.
  it("has written down by then which guest they were", async () => {
    window.localStorage.setItem(
      STORAGE_KEYS.editionNotes,
      JSON.stringify({ v: 1, notes: { "g:1": { "p:a": { text: "Snores" } } } }),
    );
    createCollectorIdentity.mockResolvedValue({ token: TOKEN, name: "Jane Doe", participantId: PID, guestIds: ["1"] }); // prettier-ignore
    adoptLocalCollection.mockRejectedValue(new Error("network"));
    await submitUntil(toastError, expect.stringMatching(/couldn't be transferred/i));
    expect(window.localStorage.getItem(STORAGE_KEYS.guestClaims)).toContain(`"to":"m:${PID}"`);
  });

  it("sets nothing up when this handset's cards could not be read", async () => {
    // The guest token is cleared only after the snapshot, so a failed read must
    // stop before the identity is created and leave the device as it was.
    vi.mocked(snapshotLocalCollection).mockRejectedValueOnce(new Error("Could not read cards"));
    window.localStorage.setItem("wwbh:guest-token", "g.tok");
    await submitUntil(toastError, "Could not read cards");
    expect(createCollectorIdentity).not.toHaveBeenCalled();
    expect(getMemberToken()).toBeNull();
    expect(window.localStorage.getItem("wwbh:guest-token")).toBe("g.tok");
    expect(adoptLocalCollection).not.toHaveBeenCalled();
  });

  it("never publishes the token when the hold could not be written", async () => {
    holdForAdoption.mockRejectedValue(new Error("Could not protect your cards on this device"));
    await submitUntil(toastError, expect.stringMatching(/protect your cards/i));
    expect(getMemberToken()).toBeNull();
    expect(adoptLocalCollection).not.toHaveBeenCalled();
  });

  it("holds the cards before the token lands and lets go once they are filed", async () => {
    // The hold stops another tab misreading an in-flight adoption; asserted as device state, not
    // call order.
    const tokenWhenHeld: (string | null)[] = [];
    holdForAdoption.mockImplementation(() => {
      tokenWhenHeld.push(getMemberToken());
      return Promise.resolve();
    });
    await submitUntil(toastSuccess, "You're in, Jane Doe");
    const snapshot = { "ep-1": { eventParticipantId: "ep-1" } };
    expect(holdForAdoption).toHaveBeenCalledWith(PID, snapshot);
    expect(tokenWhenHeld).toEqual([null]);
    expect(releaseAdoptionHold).toHaveBeenCalledWith(PID, snapshot, expect.anything());
  });
});
