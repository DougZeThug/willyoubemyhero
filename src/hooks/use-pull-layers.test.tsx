import { act, render, screen, waitFor } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { useLayoutEffect, useState } from "react";
import { describe, expect, it } from "vitest";
import { usePullLayers } from "./use-pull-layers";

let layers: ReturnType<typeof usePullLayers>;
let switchMember: (member: string | null) => void;
function You() {
  const [member, setMember] = useState<string | null>("holder");
  const state = usePullLayers(member);
  useLayoutEffect(() => {
    layers = state;
    switchMember = setMember;
  }, [state]);
  return (
    <p>
      {state.selected ? "viewer" : state.settings ? "settings" : state.sheet ? "history" : "pass"}
    </p>
  );
}
async function page(entry: string) {
  const root = createRootRoute({ component: Outlet });
  const routeTree = root.addChildren([
    createRoute({
      getParentRoute: () => root,
      path: "/you",
      component: You,
      validateSearch: (search: Record<string, unknown>) =>
        search.view === "pulls" ? { view: "pulls" } : {},
    }),
  ]);
  const history = createMemoryHistory({ initialEntries: [entry] });
  const router = createRouter({ routeTree, history });
  render(<RouterProvider router={router as never} />, { reactStrictMode: true });
  await screen.findByText(entry.endsWith("=pulls") ? "history" : "pass");
  return history;
}

describe("private pull history navigation", () => {
  it("gives a direct tap a You page underneath and steps back from privacy and card without putting IDs in history", async () => {
    const history = await page("/you?view=pulls");
    act(() => layers.settingsFromHere());
    await screen.findByText("settings");
    act(() => history.back());
    await screen.findByText("history");
    act(() =>
      layers.see("private-key", { kind: "secret", id: "private-card", name: "private-title" }),
    );
    await screen.findByText("viewer");
    expect(JSON.stringify(history.location)).not.toContain("private");
    expect(history.location.href).toBe("/you?view=pulls");
    act(() => layers.close());
    await screen.findByText("history");
    act(() => history.back());
    await screen.findByText("pass");
    expect(history.location.href).toBe("/you");
  });
  it("closes a stale layer on a shared phone and ignores invalid views", async () => {
    const history = await page("/you?view=elsewhere");
    await act(async () => {
      await layers.show();
    });
    await screen.findByText("history");
    act(() => switchMember("different"));
    await waitFor(() => expect(history.location.href).toBe("/you"));
    await screen.findByText("pass");
  });
});
