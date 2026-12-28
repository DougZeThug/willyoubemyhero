// The wrapper is off and there is nothing in it to show yet: what the slot says, and why.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { PackDealingSlot } from "./pack-dealing-slot";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Link: (props: { to: string; children: ReactNode }) => <a href={props.to}>{props.children}</a>,
}));

const show = (over: Partial<Parameters<typeof PackDealingSlot>[0]>) =>
  render(<PackDealingSlot state="unavailable" art={null} onRetry={vi.fn()} {...over} />);

describe("a pack with nothing to deal", () => {
  it("says so", () => {
    show({});
    expect(screen.getByText("Nothing to deal today")).toBeInTheDocument();
  });

  // Torn at 12:00:30 on a phone that had not heard the pack opens at 12:01.
  it("says the pack is still sealed when it was only a minute early", () => {
    show({ early: true, opensAt: "2027-01-01T05:01:00Z" });
    expect(screen.getByText("Opens at 12:01 AM")).toBeInTheDocument();
    expect(screen.getByText(/still sealed/)).toBeInTheDocument();
    expect(screen.queryByText("Nothing to deal today")).toBeNull();
  });

  it("calls it delayed when nobody can say until when, and nobody early", () => {
    show({ early: true });
    expect(screen.getByText("Today's pack is delayed")).toBeInTheDocument();
    expect(screen.getByText("Your draw is safe. We'll keep checking here.")).toBeInTheDocument();
    expect(screen.queryByText(/early/i)).toBeNull();
  });
});
