import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const enter = vi.hoisted(() => vi.fn(() => ({ play: vi.fn(), leave: vi.fn() })));
vi.mock("@/lib/mascot/actor", () => ({ canDraw: () => true, enter }));

import { StandHeader } from "./stand-header";

const header = (over: Partial<React.ComponentProps<typeof StandHeader>> = {}) => (
  <StandHeader heading="1 / 3" name={null} quiet={false} {...over} />
);
beforeEach(() => enter.mockClear());

it("gives nothing away before the card has turned, a spare least of all", () => {
  const { container, rerender } = render(header({ spare: true }));
  expect(screen.getByRole("heading")).toHaveTextContent("Who's inside?");
  rerender(header({ spare: true, quiet: true }));
  expect(container.querySelector("img, canvas, .nf-live")).toBeNull();
  expect(enter).not.toHaveBeenCalled();
});

it("shrugs over a spare once it has a name, and over nothing else", () => {
  const { container, rerender } = render(header({ name: "Hank Hustle", quiet: true }));
  expect(container.querySelector("img")).toBeNull();
  rerender(header({ name: "Hank Hustle", quiet: true, spare: true }));
  expect(enter).toHaveBeenCalledOnce();
});

it("shows only his picture while Reveal all hurries through", () => {
  const { container } = render(header({ name: "Hank Hustle", quiet: true, spare: true, hurried: true })); // prettier-ignore
  expect(container.querySelector("img")).toBeInTheDocument();
  expect(enter).not.toHaveBeenCalled();
});
