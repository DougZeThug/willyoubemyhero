import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { setMatchMedia } from "@/test/setup";
import { CollectionComplete } from "./collection-complete";

// jsdom has no canvas, and canvas-confetti throws on a null 2d context.
vi.mock("@/lib/card-confetti", () => ({
  celebrateCollection: vi.fn(async () => {}),
}));
vi.mock("@/lib/card-sfx", () => ({
  cue: vi.fn(),
  playReveal: vi.fn(),
}));

import { celebrateCollection } from "@/lib/card-confetti";
import { cue, playReveal } from "@/lib/card-sfx";

/** Real timers: cycling fake ones leaves motion's rAF on a dead clock and hangs later tests. */
const tick = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

function renderCeremony(over: Partial<React.ComponentProps<typeof CollectionComplete>> = {}) {
  const onDone = vi.fn();
  const view = render(<CollectionComplete label="Pets" size={9} onDone={onDone} {...over} />);
  return { onDone, ...view };
}

describe("CollectionComplete", () => {
  it("names the set that just closed", () => {
    renderCeremony();
    expect(screen.getByRole("dialog", { name: "Pets complete" })).toBeInTheDocument();
    expect(screen.getByText("Set complete")).toBeInTheDocument();
  });

  it("holds the number back until the seal has landed", async () => {
    // The size is withheld everywhere else, so it arrives after the label, and climbs.
    renderCeremony();
    expect(screen.queryByText("9 cards, all of them")).not.toBeInTheDocument();

    await tick(1000);
    expect(screen.getByText("9 cards, all of them")).toBeInTheDocument();
  });

  it("says it in the singular for a one-card set", async () => {
    renderCeremony({ size: 1 });
    await tick(1000);
    expect(screen.getByText("1 card, all of them")).toBeInTheDocument();
  });

  it("fires the confetti and the chime exactly once", async () => {
    // The latch: the route re-renders every realtime tick, and a cannon must not re-fire.
    const { rerender } = renderCeremony();
    rerender(<CollectionComplete label="Pets" size={9} onDone={vi.fn()} />);
    await tick(1000);

    expect(celebrateCollection).toHaveBeenCalledTimes(1);
    expect(cue).toHaveBeenCalledTimes(1);
    expect(cue).toHaveBeenCalledWith("collectionComplete");
    // The resolving chime, not the open secret bell.
    expect(playReveal).toHaveBeenCalledWith("collectionComplete");
  });

  it("goes straight to the number under reduced motion", async () => {
    // No seal beat and no count-up: a number nobody asked to watch climb is the
    // exact thing that setting turns off. The fact still lands.
    setMatchMedia((q) => q.includes("prefers-reduced-motion"));
    renderCeremony();
    expect(screen.getByText("9 cards, all of them")).toBeInTheDocument();
    expect(screen.getByText("9")).toBeInTheDocument();
  });

  it("dismisses on the button rather than on a timer", async () => {
    // Unlike FinishCelebration's auto-dismiss on a shared screen, this payoff waits to be closed.
    const { onDone } = renderCeremony();
    await tick(1000);
    expect(onDone).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Every one" }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
