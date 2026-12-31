// The finished sets behind one line: what is known about each, and the way to its shelf.
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SetIndex } from "./set-index";
import type { CollectionTrophy } from "@/lib/collection-trophies";

const set = (label: string, over: Partial<CollectionTrophy> = {}): CollectionTrophy => ({
  participantId: "p-dana",
  collection: label.toLowerCase().replace(/ /g, "-"),
  label,
  size: 9,
  completedOn: "2026-12-04",
  via: "pull",
  ...over,
});

function index(sets: CollectionTrophy[], shelves: string[] = sets.map((s) => s.collection)) {
  const onOpen = vi.fn();
  render(
    <SetIndex
      sets={sets}
      emblem={() => null}
      shelfOf={(id) => (shelves.includes(id) ? `shelf:${id}` : null)}
      onOpen={onOpen}
    />,
  );
  return onOpen;
}

const SIX = ["Porch Lights", "Sunday Club", "Lost Property", "Loose Change", "Pets", "Cornhole"];

describe("SetIndex", () => {
  it("is one shut line for six sets", () => {
    index(SIX.map((label) => set(label)));
    const line = screen.getByRole("button", { name: "6 complete sets" });
    expect(line).toHaveAttribute("aria-expanded", "false");
    expect(screen.getAllByRole("button")).toEqual([line]);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("opens to a line for each, with its size, its day and the way to its cards", async () => {
    const onOpen = index([
      set("Porch Lights", { size: 18, completedOn: "2026-12-13" }),
      set("Pets"),
    ]);
    await userEvent.click(screen.getByRole("button", { name: /^2 complete sets/ }));
    const lines = within(screen.getByRole("list")).getAllByRole("button");
    expect(lines.map((line) => line.textContent!.replaceAll("\u00a0", " "))).toEqual([
      "Porch Lights Completed with 18 · 13 Dec View set",
      "Pets Completed with 9 · 4 Dec View set",
    ]);
    await userEvent.click(lines[1]!);
    expect(onOpen).toHaveBeenCalledWith("shelf:pets");
  });

  it("gives no day where nobody wrote it down", async () => {
    index([set("Porch Lights", { via: "backfill" }), set("Pets", { via: "backfill" })]);
    await userEvent.click(screen.getByRole("button", { name: "2 complete sets" }));
    expect(screen.getByRole("list")).not.toHaveTextContent("Dec");
  });

  it("counts one as one, and does not offer cards that are not on a shelf", async () => {
    index([set("Pets")], []);
    await userEvent.click(screen.getByRole("button", { name: "1 complete set" }));
    expect(within(screen.getByRole("list")).queryByRole("button")).toBeNull();
    expect(screen.queryByText("View set")).toBeNull();
  });
});
