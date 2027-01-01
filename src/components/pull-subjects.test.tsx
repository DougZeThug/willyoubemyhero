import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createQueryWrapper } from "@/test/query";
import { getPullSubjects, savePullSubjects } from "@/lib/pull-activity.functions";
import { FeaturedPeople, UnlinkedCards } from "./pull-subjects";

vi.mock("@/lib/pull-activity.functions", () => ({
  getPullSubjects: vi.fn(),
  savePullSubjects: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));

describe("People featured", () => {
  it("distinguishes two Dans, filters the picker and requires approval after every correction", async () => {
    const { wrapper } = createQueryWrapper();
    const user = userEvent.setup();
    const firstId = "player-11111111";
    const secondId = "player-22222222";
    const people = [
      { id: firstId, name: "Dan", collector: false },
      { id: secondId, name: "Dan", collector: false },
      { id: "third", name: "Dan", collector: true },
    ];
    vi.mocked(getPullSubjects)
      .mockResolvedValueOnce({
        people,
        links: [{ cardId: "example", subjectId: firstId, generation: "approved-before" }],
      })
      .mockResolvedValueOnce({
        people,
        links: [secondId, "third"].map((id) => ({
          cardId: "example",
          subjectId: id,
          generation: id,
        })),
      });
    render(
      <FeaturedPeople
        cardId="example"
        roster={[
          { id: firstId, name: "Dan (Ace)" },
          { id: secondId, name: "Dan (Ace)" },
          { id: "unverified", name: "Test Guest" },
        ]}
      />,
      { wrapper },
    );
    const first = await screen.findByRole("checkbox", { name: "Dan (Ace) · Player · 11111111" });
    const second = screen.getByRole("checkbox", { name: "Dan (Ace) · Player · 22222222" });
    expect(first).toBeChecked();
    expect(second).not.toBeChecked();
    expect(screen.queryByText(/Test Guest/)).toBeNull();
    await user.click(first);
    await user.click(second);
    await user.type(screen.getByRole("searchbox"), "collector");
    expect(screen.queryByRole("checkbox", { name: /Dan \(Ace\) · Player/ })).toBeNull();
    const collector = screen.getByRole("checkbox", { name: /Dan · Collector/ });
    const submit = screen.getByRole("button", { name: "Save featured people" });
    const approval = screen.getByRole("checkbox", { name: /I verified/ });
    expect(submit).toBeDisabled();
    await user.click(approval);
    expect(submit).toBeEnabled();
    await user.click(collector);
    expect(approval).not.toBeChecked();
    expect(submit).toBeDisabled();
    await user.click(approval);
    await user.click(submit);
    await screen.findByText("2 links saved");
    expect(savePullSubjects).toHaveBeenCalledExactlyOnceWith({
      data: {
        cardId: "example",
        ids: [secondId, "third"],
        expected: ["approved-before"],
        approved: true,
      },
    });
  });

  it("reloads changed links after a conflict and requires fresh approval", async () => {
    const { wrapper } = createQueryWrapper();
    const user = userEvent.setup();
    const people = [
      { id: "one", name: "Robin", collector: false },
      { id: "two", name: "Terry", collector: false },
    ];
    vi.mocked(getPullSubjects)
      .mockResolvedValueOnce({ people, links: [] })
      .mockResolvedValueOnce({
        people,
        links: [{ cardId: "example", subjectId: "two", generation: "current" }],
      })
      .mockResolvedValueOnce({
        people,
        links: people.map(({ id }) => ({ cardId: "example", subjectId: id, generation: id })),
      });
    vi.mocked(savePullSubjects).mockRejectedValueOnce(new Error("conflict"));
    render(<FeaturedPeople cardId="example" roster={[]} />, { wrapper });
    await user.click(await screen.findByRole("checkbox", { name: /Robin/ }));
    await user.click(screen.getByRole("checkbox", { name: /I verified/ }));
    await user.click(screen.getByRole("button", { name: "Save featured people" }));
    await user.click(await screen.findByRole("button", { name: "Refresh featured people" }));
    await screen.findByRole("checkbox", { name: /Terry/, checked: true });
    expect(screen.getByRole("checkbox", { name: /Robin/ })).not.toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: /Robin/ }));
    expect(screen.getByRole("checkbox", { name: /I verified/ })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Save featured people" })).toBeDisabled();
    expect(savePullSubjects).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("checkbox", { name: /I verified/ }));
    await user.click(screen.getByRole("button", { name: "Save featured people" }));
    await screen.findByText("2 links saved");
    expect(savePullSubjects).toHaveBeenLastCalledWith({
      data: {
        cardId: "example",
        ids: ["two", "one"],
        expected: ["current"],
        approved: true,
      },
    });
  });

  it("allows the 50th person and lets the commissioner replace someone at the limit", async () => {
    const { wrapper } = createQueryWrapper();
    const user = userEvent.setup();
    const people = Array.from({ length: 51 }, (_, i) => ({
      id: String(i + 1),
      name: "Dan",
      collector: false,
    }));
    vi.mocked(getPullSubjects).mockResolvedValueOnce({
      people,
      links: people
        .slice(0, 49)
        .map(({ id }) => ({ cardId: "example", subjectId: id, generation: id })),
    });
    render(<FeaturedPeople cardId="example" roster={[]} />, { wrapper });
    const last = await screen.findByRole("checkbox", { name: "Dan · Player · 50" });
    const extra = screen.getByRole("checkbox", { name: "Dan · Player · 51" });
    await user.click(last);
    expect(last).toBeChecked();
    expect(extra).toBeDisabled();
    expect(screen.getByText(/Limit of 50 people reached/)).toBeInTheDocument();
    await user.click(last);
    expect(extra).toBeEnabled();
    await user.click(extra);
    expect(extra).toBeChecked();
    expect(last).toBeDisabled();
  });

  it("shows a loading status before listing only cards without approved links", async () => {
    const { wrapper } = createQueryWrapper();
    const user = userEvent.setup();
    let finish: (data: Awaited<ReturnType<typeof getPullSubjects>>) => void;
    vi.mocked(getPullSubjects).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const onEdit = vi.fn();
    render(
      <UnlinkedCards
        cards={[
          { id: "one", name: "Linked" },
          { id: "two", name: "Unlinked" },
        ]}
        onEdit={onEdit}
      />,
      { wrapper },
    );
    expect(getPullSubjects).not.toHaveBeenCalled();
    await user.click(screen.getByText("Review cards without featured people"));
    expect(await screen.findByRole("status")).toHaveTextContent("Loading cards");
    expect(screen.queryByRole("button")).toBeNull();
    act(() =>
      finish({
        people: [],
        links: [{ cardId: "one", subjectId: "first", generation: "approved-before" }],
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Unlinked" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("button", { name: "Linked" })).toBeNull();
    expect(onEdit).toHaveBeenCalledExactlyOnceWith("two");
  });
});
