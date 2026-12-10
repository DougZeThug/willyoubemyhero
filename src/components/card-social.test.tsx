// Reactions and trash talk. A claimed member acts as themselves and a guest acts
// under a name they give this device, so every action has two identity paths —
// and the reaction count is optimistic on top of that. Both are easy to get
// subtly wrong.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createQueryWrapper } from "@/test/query";
import { setMemberToken } from "@/lib/member-token";
import type { CommentRow, ReactionRow } from "@/hooks/use-event-social";

const toggleReaction = vi.fn();
const postComment = vi.fn();
const deleteComment = vi.fn();
const toastError = vi.fn();

vi.mock("@/lib/social.functions", () => ({
  toggleReaction: (...a: unknown[]) => toggleReaction(...a),
  postComment: (...a: unknown[]) => postComment(...a),
  deleteComment: (...a: unknown[]) => deleteComment(...a),
}));

vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useServerFn: (fn: unknown) => fn };
});

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

vi.mock("sonner", () => ({ toast: { error: (...a: unknown[]) => toastError(...a) } }));

const EVENT_ID = "event-1";
const CARD_ID = "ep-1";
const ME = "00000000-0000-4000-8000-0000000000aa";
const THEM = "00000000-0000-4000-8000-0000000000bb";

const NAMES: Record<string, string> = { [ME]: "Doug", [THEM]: "Alice" };
const nameOf = (id: string) => NAMES[id] ?? "Someone";

function reaction(over: Partial<ReactionRow> = {}): ReactionRow {
  return {
    id: "r1",
    event_participant_id: CARD_ID,
    participant_id: THEM,
    emoji: "🔥",
    created_at: "2026-07-28T12:00:00Z",
    ...over,
  };
}

function comment(over: Partial<CommentRow> = {}): CommentRow {
  return {
    id: "c1",
    event_participant_id: CARD_ID,
    participant_id: THEM,
    body: "All mouth, results pending.",
    created_at: "2026-07-28T12:00:00Z",
    ...over,
  };
}

function signIn() {
  setMemberToken(`m.${ME}.${Date.now() + 60_000}.signature`, "Doug");
}

/**
 * Let the oldest request still in flight answer, and let the state it settles
 * land. Throws rather than quietly doing nothing, so a test that has miscounted
 * its own requests fails where the mistake is instead of two assertions later.
 */
async function releaseOldest(queue: (() => void)[]) {
  const next = queue.shift();
  if (!next) throw new Error("nothing in flight to release");
  await act(async () => {
    next();
    await Promise.resolve();
  });
}

/** Hold every request `fn` makes in the air until the test lets it answer. */
function hold(fn: typeof toggleReaction, answer: unknown = { ok: true }) {
  const releases: (() => void)[] = [];
  fn.mockImplementation(() => new Promise((resolve) => releases.push(() => resolve(answer))));
  return releases;
}

type Rows = Partial<{ reactions: ReactionRow[]; comments: CommentRow[] }>;

/**
 * Render on CARD_ID. `go` hands the same instance another card, or the same
 * card with new rows, exactly as the parent passes them down.
 */
async function renderSocial(rows: Rows = {}) {
  const { CardSocial } = await import("./card-social");
  const { wrapper } = createQueryWrapper();
  const at = (card: string, { reactions = [], comments = [] }: Rows) => (
    <CardSocial
      eventId={EVENT_ID}
      eventParticipantId={card}
      reactions={reactions}
      comments={comments}
      nameOf={nameOf}
    />
  );
  const view = render(at(CARD_ID, rows), { wrapper });
  return { ...view, go: (card: string, next: Rows = {}) => view.rerender(at(card, next)) };
}

const react = (emoji = "🔥") => screen.getByRole("button", { name: `React with ${emoji}` });
const post = () => screen.getByRole("button", { name: "Post" });
const NAME_PROMPT = /What should we call you/i;

async function typeAndPost(body: string) {
  await userEvent.type(screen.getByRole("textbox"), body);
  await userEvent.click(post());
}

async function nameMyself(name: string) {
  await userEvent.type(screen.getByPlaceholderText("Your name"), name);
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
}

beforeEach(() => {
  window.localStorage.clear();
  toggleReaction.mockReset().mockResolvedValue({ ok: true, reacted: true });
  postComment.mockReset().mockResolvedValue({ ok: true });
  deleteComment.mockReset().mockResolvedValue({ ok: true });
  toastError.mockReset();
});

it.each([
  ["signed out", () => undefined],
  ["signed in", signIn],
])("shows everyone else's reactions and trash talk with their author when %s", async (_, as) => {
  as();
  await renderSocial({ reactions: [reaction()], comments: [comment()] });
  expect(screen.getByText("All mouth, results pending.")).toBeInTheDocument();
  expect(screen.getByText("Alice")).toBeInTheDocument();
});

describe("when signed out", () => {
  // The stashed tap is the whole point of the prompt: a guest who reacts, gets
  // asked who they are and answers should not have to react a second time.
  // Replaying it used to re-enter ensureIdentity through a closure that had not
  // seen the new name yet, which put the prompt straight back up and dropped
  // the reaction on the floor.
  it("offers reactions, asks for a guest name on tap, and sends the reaction once named", async () => {
    await renderSocial();
    expect(react()).toBeEnabled();
    await userEvent.click(react());
    await screen.findByText(NAME_PROMPT);

    await nameMyself("Garden Guest");

    await waitFor(() => expect(toggleReaction).toHaveBeenCalledTimes(1));
    expect(toggleReaction).toHaveBeenCalledWith({
      data: {
        eventParticipantId: CARD_ID,
        emoji: "🔥",
        guest: { name: "Garden Guest" },
      },
    });
    expect(screen.queryByText(NAME_PROMPT)).not.toBeInTheDocument();
  });

  it("shows the comment box, asks for a guest name on submit, and posts the draft once named", async () => {
    await renderSocial();
    await typeAndPost("hello");
    await screen.findByText(NAME_PROMPT);

    await nameMyself("Garden Guest");

    await waitFor(() => expect(postComment).toHaveBeenCalledTimes(1));
    expect(postComment).toHaveBeenCalledWith({
      data: {
        eventParticipantId: CARD_ID,
        body: "hello",
        guest: { name: "Garden Guest" },
      },
    });
  });
});

describe("the touch floor", () => {
  // jsdom has no layout, so the height itself is measured in e2e. What is worth
  // pinning here is the pair of classes: the 16px is what stops iOS zooming and
  // the release has to be `pointer-fine:`, because a width breakpoint hands the
  // 14px back on a landscape phone (§23 F2).
  it.each([
    ["the comment box", () => Promise.resolve(screen.getByRole("textbox"))],
    [
      "the prompt that focuses itself",
      async () => {
        await typeAndPost("hello");
        return screen.findByPlaceholderText("Your name");
      },
    ],
  ])("keeps %s at 16px until the pointer is a mouse", async (_, find) => {
    await renderSocial();
    expect(await find()).toHaveClass(
      "min-h-11",
      "text-base",
      "pointer-fine:min-h-0",
      "pointer-fine:text-sm",
    );
  });
});

describe("reactions", () => {
  beforeEach(signIn);

  it("offers the six league reactions, and counts existing ones per emoji", async () => {
    await renderSocial({
      reactions: [
        reaction({ id: "r1", emoji: "🔥" }),
        reaction({ id: "r2", emoji: "🔥", participant_id: ME }),
        reaction({ id: "r3", emoji: "💀" }),
      ],
    });
    for (const emoji of ["🔥", "💀", "😂", "🐐", "🤡", "🍺"]) {
      expect(react(emoji)).toBeInTheDocument();
    }
    expect(react()).toHaveTextContent("2");
  });

  it("sends the emoji and card to the server on tap", async () => {
    await renderSocial();
    await userEvent.click(react());
    await waitFor(() =>
      expect(toggleReaction).toHaveBeenCalledWith({
        data: { eventParticipantId: CARD_ID, emoji: "🔥" },
      }),
    );
  });

  it.each([
    // Without the optimistic delta the count sat still for a beat after every
    // tap and the button read as broken.
    ["bumps the count immediately, before the refetch lands", "🔥", [], "0", "1"],
    [
      "counts down when removing a reaction it already owns",
      "🔥",
      [reaction({ participant_id: ME, mine: true })],
      "1",
      "0",
    ],
    // Marked as mine but absent from the list — a stale render mid-refetch.
    [
      "never shows a negative count",
      "💀",
      [reaction({ participant_id: ME, emoji: "💀", mine: true })],
      "1",
      "0",
    ],
  ] satisfies [string, string, ReactionRow[], string, string][])(
    "%s",
    async (_, emoji, reactions, before, after) => {
      const releases = hold(toggleReaction);
      await renderSocial({ reactions });
      expect(react(emoji)).toHaveTextContent(before);

      await userEvent.click(react(emoji));
      expect(react(emoji)).toHaveTextContent(after);
      expect(react(emoji)).not.toHaveTextContent("-1");
      await releaseOldest(releases);
    },
  );

  it("reports a failed toggle and rolls the count back", async () => {
    toggleReaction.mockRejectedValue(new Error("Claim your player first"));
    await renderSocial();
    await userEvent.click(react());
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Claim your player first"));
    expect(react()).toHaveTextContent("0");
  });

  it("names who reacted on the chip itself, rather than behind a 20px ⓘ", async () => {
    await renderSocial({ reactions: [reaction()] });
    const chip = await screen.findByRole("button", { name: "React with 🔥" });
    expect(chip).toHaveAttribute("title", "Alice");
    expect(chip).toHaveAttribute("aria-description", "Reacted by Alice");
    expect(screen.queryByRole("button", { name: "Who reacted with 🔥" })).toBeNull();
  });

  it("holds the count between the save landing and the rows arriving", async () => {
    // The gap every other optimistic test here stops short of. `refresh()`
    // resolves on the cache write and these rows arrive a notify tick later, so
    // letting the delta go in the `finally` painted one commit of
    // new-list-minus-delta: the chip dropping back to the count it had BEFORE a
    // tap that worked, then jumping to the one it earned. Driven by hand rather
    // than by racing the scheduler — release the toggle, let the `finally` run,
    // and only then deliver the rows.
    const releases = hold(toggleReaction, { ok: true, reacted: true });
    const { go } = await renderSocial();

    await userEvent.click(react());
    expect(react()).toHaveTextContent("1");

    await releaseOldest(releases);
    expect(react()).toHaveTextContent("1");

    // The refetch delivers, exactly as the parent hands it down.
    go(CARD_ID, { reactions: [reaction({ id: "r-mine", participant_id: ME, mine: true })] });
    // Settled against the server rather than overshooting to 2: the delta and
    // the row it stood in for swap in one commit.
    expect(react()).toHaveTextContent("1");
  });
});

describe("trash talk", () => {
  beforeEach(signIn);

  it("invites the first comment when there are none", async () => {
    await renderSocial();
    expect(screen.getByText(/Nothing yet/)).toBeInTheDocument();
  });

  it("keeps the submit button disabled until there is something to say, whitespace included", async () => {
    await renderSocial();
    expect(post()).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox"), "   ");
    expect(post()).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox"), "get wrecked");
    expect(post()).toBeEnabled();
  });

  it("posts a trimmed body and clears the box", async () => {
    await renderSocial();
    await typeAndPost("  get wrecked  ");
    await waitFor(() =>
      expect(postComment).toHaveBeenCalledWith({
        data: { eventParticipantId: CARD_ID, body: "get wrecked" },
      }),
    );
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue(""));
  });

  it("caps input at the 280 characters the server accepts", async () => {
    await renderSocial();
    await userEvent.type(screen.getByRole("textbox"), "x".repeat(300));
    expect(screen.getByRole("textbox")).toHaveValue("x".repeat(280));
  });

  it("reports a failed post and keeps the draft", async () => {
    postComment.mockRejectedValue(new Error("Could not post"));
    await renderSocial();
    await typeAndPost("get wrecked");
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(screen.getByRole("textbox")).toHaveValue("get wrecked");
  });

  it("offers a delete button on your own comment only, and deletes by comment id", async () => {
    await renderSocial({
      comments: [
        comment({ id: "mine", participant_id: ME, mine: true }),
        comment({ id: "theirs" }),
      ],
    });
    const [remove, ...others] = screen.getAllByRole("button", { name: "Delete your comment" });
    expect(others).toEqual([]);
    await userEvent.click(remove);
    await waitFor(() =>
      expect(deleteComment).toHaveBeenCalledWith({ data: { commentId: "mine" } }),
    );
  });
});

// The chevrons, the arrow keys and the filmstrip all move between cards without
// unmounting /players/$id — which is why `go` resets `flipped` by hand over
// there. Everything this component holds is about the one card it is showing, so
// it has to let go of all of it when the card underneath changes.
describe("when the card changes underneath it", () => {
  const OTHER_CARD = "ep-2";

  it("does not carry trash talk typed about one player onto the next", async () => {
    // The sharp one: `submitPost` reads the CURRENT prop, so a draft that
    // survived the move was posted against whoever you happened to be looking
    // at — permanently, under your name.
    signIn();
    const { go } = await renderSocial();
    await userEvent.type(screen.getByRole("textbox"), "all mouth");

    go(OTHER_CARD);

    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(post()).toBeDisabled();
  });

  it("does not spend a guest's stashed tap on the card they have left", async () => {
    // A guest taps 🔥, the name prompt opens, they move to the next card and
    // then type their name. The stashed closure carries the OLD card's id.
    const { go } = await renderSocial();
    await userEvent.click(react());
    expect(screen.getByPlaceholderText("Your name")).toBeInTheDocument();

    go(OTHER_CARD);

    expect(screen.queryByPlaceholderText("Your name")).toBeNull();
    expect(toggleReaction).not.toHaveBeenCalled();
  });

  it("does not lend the next card an optimistic count it did not earn", async () => {
    signIn();
    const releases = hold(toggleReaction);
    const { go } = await renderSocial();
    await userEvent.click(react());
    expect(react()).toHaveTextContent("1");

    go(OTHER_CARD, { reactions: [reaction({ id: "r2", event_participant_id: OTHER_CARD })] });

    // One real reaction on the new card, and none of the old card's +1.
    expect(react()).toHaveTextContent("1");
    expect(react()).toBeEnabled();
    await releaseOldest(releases);
  });

  it("does not let a reaction finishing on the last card unlatch this one", async () => {
    // Moving on does not cancel the request that was already in the air, and its
    // `finally` used to clear whatever was in state by then. With a reaction of
    // its own still running, the new card lost its optimistic count and got its
    // button back mid-flight — and a second tap there sends a toggle that undoes
    // the first.
    signIn();
    const releases = hold(toggleReaction);
    const { go } = await renderSocial();

    await userEvent.click(react());
    go(OTHER_CARD);
    await userEvent.click(react());
    expect(react()).toHaveTextContent("1");
    expect(react()).toBeDisabled();

    // The card they LEFT answers first.
    await releaseOldest(releases);

    expect(react()).toHaveTextContent("1");
    expect(react()).toBeDisabled();
    await releaseOldest(releases);
  });

  it("does not let a post finishing on the last card re-arm this one", async () => {
    signIn();
    const releases = hold(postComment);
    const { go } = await renderSocial();

    await typeAndPost("first card");
    go(OTHER_CARD);
    await typeAndPost("second card");
    expect(post()).toBeDisabled();

    await releaseOldest(releases);

    // Still sending this card's comment, so the button stays down. Re-armed, it
    // takes a second Post and the comment goes up twice.
    expect(post()).toBeDisabled();
    await releaseOldest(releases);
  });

  it("leaves the name this device already gave alone", async () => {
    // Card state, not identity: a guest who has named themselves must not be
    // asked again just because they looked at somebody else's card.
    const { go } = await renderSocial();
    await userEvent.click(react());
    await nameMyself("Gary");
    await waitFor(() => expect(toggleReaction).toHaveBeenCalledTimes(1));
    toggleReaction.mockClear();

    go(OTHER_CARD);
    await userEvent.click(react());

    expect(screen.queryByPlaceholderText("Your name")).toBeNull();
    await waitFor(() =>
      expect(toggleReaction).toHaveBeenCalledWith({
        data: { eventParticipantId: OTHER_CARD, emoji: "🔥", guest: { name: "Gary" } },
      }),
    );
  });
});
