// What a locked card promises, in every state the pack and the binder can be in. It used to say
// "Rip a pack to see this card" in all of them.
import type { ComponentProps, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MissingCard } from "./missing-card";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, className }: { to: string; children: ReactNode; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

const NOW = Date.parse("2026-12-27T12:00:00Z");
const go = vi.fn();
const member = { go, canTrade: true };
const guest = { go, canTrade: false };

type Props = ComponentProps<typeof MissingCard>;
function show(over: Partial<Props> = {}) {
  const onRecheck = vi.fn();
  const view = render(
    <MissingCard
      held="missing"
      onRecheck={onRecheck}
      step={{ kind: "open" }}
      nextPackAt="2026-12-28T05:00:00Z"
      now={NOW}
      ask={null}
      {...over}
    />,
  );
  return { onRecheck, ...view };
}
/** Everything there is to press, in the order it is on the screen. */
const actions = () =>
  [...document.querySelectorAll("a, button")].map((el) => el.textContent.trim());
const isLead = (name: string) =>
  !screen.getByText(name).closest("a, button")!.classList.contains("nf-btn-alt");

describe("a card nobody here has packed", () => {
  it.each<[string, Partial<Props>, string[]]>([
    ["today's pack is sealed", { step: { kind: "open" } }, ["Open today's pack"]],
    ["it is half turned", { step: { kind: "finish", left: 2 } }, ["Finish your pack"]],
    ["it is spent", { step: { kind: "spent", elsewhere: false } }, []],
    ["it was opened on another phone", { step: { kind: "spent", elsewhere: true } }, []],
    ["there is nothing to deal", { step: { kind: "none" } }, []],
    ["nobody can say yet", { step: { kind: "checking" }, ask: member }, []],
    ["nobody knows yet whether anyone holds it", { ask: "checking" }, []],
  ])("offers the right thing when %s", (_, over, expected) => {
    show(over);
    expect(actions()).toEqual(expected);
    // The deal is random, so no state of it may promise this card.
    expect(document.body).not.toHaveTextContent(/see this card|get this card|rip a pack/i);
  });

  it("leads with asking for it when somebody has one and this person can trade", () => {
    show({ ask: member });
    expect(actions()).toEqual(["Ask for this card", "Open today's pack"]);
    expect(isLead("Ask for this card")).toBe(true);
    expect(isLead("Open today's pack")).toBe(false);
  });

  it("leads a guest to the pack, who would have to sign up before they could ask", () => {
    show({ ask: guest });
    expect(actions()).toEqual(["Open today's pack", "Ask for this card"]);
    expect(isLead("Open today's pack")).toBe(true);
    expect(isLead("Ask for this card")).toBe(false);
  });

  it("makes asking the one thing to do once the pack is spent, and says when the next one is", async () => {
    show({ step: { kind: "spent", elsewhere: false }, ask: guest });
    expect(actions()).toEqual(["Ask for this card"]);
    expect(isLead("Ask for this card")).toBe(true);
    expect(screen.getByText(/next pack/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ask for this card" }));
    expect(go).toHaveBeenCalledOnce();
  });

  it("keeps room for buttons while they are on their way, and none once there are none", () => {
    const { container, rerender } = show({ step: { kind: "checking" } });
    expect(container.querySelector(".min-h-12")).not.toBeNull();
    rerender(
      <MissingCard
        held="missing"
        onRecheck={vi.fn()}
        step={{ kind: "spent", elsewhere: false }}
        nextPackAt="2026-12-28T05:00:00Z"
        now={NOW}
        ask={null}
      />,
    );
    expect(container.querySelector(".min-h-12")).toBeNull();
  });

  it("says so when the packs are empty", () => {
    show({ step: { kind: "none" } });
    expect(screen.getByText("Nothing is in the packs right now.")).toBeInTheDocument();
  });

  it("says when today's pack opens, in the minute before it can", () => {
    show({ step: { kind: "early", opensAt: "2027-01-01T05:01:00Z" } });
    expect(screen.getByText("Today's pack opens at 12:01 AM.")).toBeInTheDocument();
    expect(actions()).not.toContain("Open today's pack");
  });

  it("calls the pack delayed while nobody can say until when", () => {
    show({ step: { kind: "early", opensAt: null } });
    expect(
      screen.getByText("Today's pack is delayed. Your draw is safe. We'll keep checking here."),
    ).toBeInTheDocument();
    expect(actions()).not.toContain("Open today's pack");
  });
});

describe("before anybody knows whether it is missing", () => {
  it("does not say that it is", () => {
    show({ held: "checking", ask: member });
    expect(screen.getByRole("status")).toHaveTextContent("Checking your binder…");
    expect(actions()).toEqual([]);
    expect(screen.queryByText(/not found/i)).toBeNull();
  });

  it("offers to look again when the look failed", async () => {
    const { onRecheck } = show({ held: "unread", ask: member });
    expect(actions()).toEqual(["Try again"]);
    expect(screen.queryByText(/not found/i)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRecheck).toHaveBeenCalledOnce();
  });
});
