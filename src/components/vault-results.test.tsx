import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { VaultResults, type FromSet } from "./vault-results";

describe("where the prints are from", () => {
  const pets: FromSet = { id: "pets", name: "Pets" };
  it.each<[string, (FromSet | null)[], string]>([
    ["one set by its name", [pets, pets], "2 yours in Pets"],
    ["two of one name as two", [pets, { id: "more-pets", name: "Pets" }], "2 yours in 2 sets"],
    ["nothing where one is on the roster", [pets, null], "2 yours"],
  ])("says %s", (_, sets, said) => {
    render(<VaultResults mine={2} copies={2} sets={sets} missing={0} onShow={vi.fn()} />);
    expect(screen.getByRole("status").textContent).toBe(said);
  });
});
