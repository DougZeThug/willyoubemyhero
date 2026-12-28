import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { bigCollection } from "@/test/big-collection";
import { FRESH_LOOK, SpareList } from "./spare-list";

vi.mock("@/hooks/use-secret-collections", () => ({ useSetName: () => () => "Sunday Club" }));

const copies = bigCollection()
  .spares.secrets.slice(0, 7)
  .map((spare) => ({ key: spare.pullId, item: { kind: "secret" as const, ...spare } }));

function List({ held }: { held: typeof copies }) {
  const [look, setLook] = useState(FRESH_LOOK);
  return (
    <SpareList
      copies={held}
      faceOf={(item) => ({ name: item.kind === "secret" ? item.name : "", url: null })}
      knownAs={() => []}
      look={look}
      onLook={setLook}
      onPick={vi.fn()}
    />
  );
}

describe("the search over a list of copies", () => {
  it("stays while there is a word in it, however short the list gets", async () => {
    const { rerender } = render(<List held={copies} />);
    await userEvent.type(screen.getByRole("searchbox"), copies[0]!.item.name);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    // The one that was found is sold, which leaves six: too few for a field of their own.
    rerender(<List held={copies.slice(1)} />);
    expect(screen.getByRole("status")).toHaveTextContent("None of these cards goes by that.");
    await userEvent.clear(screen.getByRole("searchbox"));
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    expect(screen.queryByRole("searchbox")).toBeNull();
  });
});
