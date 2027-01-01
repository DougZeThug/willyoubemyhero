import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createQueryWrapper } from "@/test/query";
import { FeaturedPeople } from "./pull-subjects";

const save = vi.fn();
vi.mock("@/lib/pull-activity.functions", () => ({
  getPullSubjects: vi.fn().mockResolvedValue({
    people: [
      { id: "first", name: "Dan", collector: false },
      { id: "second", name: "Dan", collector: true },
    ],
    links: [{ cardId: "example", subjectId: "first", generation: "approved-before" }],
  }),
  savePullSubjects: (args: unknown) => save(args),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));

describe("People featured", () => {
  it("distinguishes two Dans, filters the picker and requires approval after every correction", async () => {
    const { wrapper } = createQueryWrapper();
    const user = userEvent.setup();
    render(
      <FeaturedPeople
        cardId="example"
        roster={[
          { id: "first", name: "Dan (Ace)" },
          { id: "unverified", name: "Test Guest" },
        ]}
      />,
      { wrapper },
    );
    const first = await screen.findByRole("checkbox", { name: /Dan \(Ace\) · Player/ });
    expect(first).toBeChecked();
    expect(screen.queryByText(/Test Guest/)).toBeNull();
    await user.click(first);
    await user.type(screen.getByRole("searchbox"), "collector");
    expect(screen.queryByRole("checkbox", { name: /Dan \(Ace\) · Player/ })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: /Dan · Collector/ }));
    const submit = screen.getByRole("button", { name: "Save featured people" });
    expect(submit).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /I verified/ }));
    await user.click(submit);
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        data: { cardId: "example", ids: ["second"], expected: ["approved-before"], approved: true },
      }),
    );
  });
});
