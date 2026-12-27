// A sheet takes a third of a second to leave, and what it was showing is already gone from the
// state behind it.
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { SheetBody } from "./sheet-body";

const sheet = (card: string | null) => (
  <SheetBody open={card !== null}>{card && <button>Buy {card}</button>}</SheetBody>
);

it("leaves with the card it was showing, and out of reach", () => {
  const { rerender } = render(sheet("Alice Ace"));
  rerender(sheet(null));
  const button = screen.getByText("Buy Alice Ace");
  expect(button.closest("[inert]")).not.toBeNull();

  rerender(sheet("Bob Blitz"));
  expect(screen.getByRole("button", { name: "Buy Bob Blitz" }).closest("[inert]")).toBeNull();
});
