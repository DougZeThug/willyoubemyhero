// When a finished set may take the screen. The watcher that finds one has its own tests; what is
// pinned here is that it never plays over a card somebody is about to turn.
import { act, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { PresentationMode, PresentationProvider } from "./presentation-mode";
import { TrophyCeremonyHost } from "./trophy-ceremony-host";

const watcher = vi.hoisted(() => ({ queue: [] as { collection: string; label: string }[] }));
vi.mock("@/hooks/use-collection-trophies", () => ({
  useCollectionTrophyWatcher: () => ({ queue: watcher.queue, shift: vi.fn() }),
}));
vi.mock("./collection-complete", () => ({
  CollectionComplete: ({ label }: { label: string }) => <p>{label} complete</p>,
}));

const app = (revealing: boolean) => (
  <PresentationProvider>
    <PresentationMode active={revealing} />
    <TrophyCeremonyHost />
  </PresentationProvider>
);

beforeEach(() => (watcher.queue = [{ collection: "pets", label: "Pets" }]));

it("plays at once on a screen nobody has taken", () => {
  render(app(false));
  expect(screen.getByText("Pets complete")).toBeInTheDocument();
});

it("waits for a reveal to end, and is not stopped by a later one", () => {
  watcher.queue = [];
  const { rerender } = render(app(true));
  watcher.queue = [{ collection: "pets", label: "Pets" }];
  rerender(app(true));
  expect(screen.queryByText("Pets complete")).toBeNull();
  act(() => rerender(app(false)));
  expect(screen.getByText("Pets complete")).toBeInTheDocument();
  act(() => rerender(app(true)));
  expect(screen.getByText("Pets complete")).toBeInTheDocument();
});
