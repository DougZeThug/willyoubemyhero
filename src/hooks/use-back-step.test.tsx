// What opens over a page has to go with the phone's own Back, and nothing else with it. That lives
// between this hook and the router, so the router here is the real one.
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
import { useBackStep } from "./use-back-step";

let step: ReturnType<typeof useBackStep>;
let open: () => void;

function Vault() {
  const [card, setCard] = useState<string | null>(null);
  const mine = useBackStep("vaultCard", () => setCard(null));
  useLayoutEffect(() => {
    step = mine;
    open = () => {
      setCard("a-card-with-no-address");
      mine.take();
    };
  });
  return <p>{card ? "card" : "vault"}</p>;
}

async function openVault(state?: object, reactStrictMode = false) {
  const root = createRootRoute({ component: Outlet });
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: "/", component: () => <p>home</p> }),
    createRoute({ getParentRoute: () => root, path: "/players", component: Vault }),
    createRoute({ getParentRoute: () => root, path: "/trade", component: () => <p>trade</p> }),
  ]);
  const history = createMemoryHistory({ initialEntries: ["/", "/players?sort=name"] });
  if (state) history.push("/players?sort=name", state);
  render(<RouterProvider router={createRouter({ routeTree, history }) as never} />, {
    reactStrictMode,
  });
  await screen.findByText("vault");
  return history;
}

describe("a card's own step in the history", () => {
  it("goes with the phone's Back and leaves the page, whose address never said which card", async () => {
    const history = await openVault();
    act(() => open());
    await waitFor(() => expect(history.location.state.vaultCard).toBe(true));
    expect(history.location.href).toBe("/players?sort=name");
    expect(JSON.stringify(history.location)).not.toContain("a-card-with-no-address");
    act(() => history.back());
    await screen.findByText("vault");
    act(() => history.back());
    await screen.findByText("home");
  });

  it("takes its entry with it on the button, however often that is pressed", async () => {
    const history = await openVault();
    act(() => open());
    await waitFor(() => expect(history.location.state.vaultCard).toBe(true));
    act(() => {
      step.back();
      step.back();
    });
    await screen.findByText("vault");
    expect(history.location.href).toBe("/players?sort=name");
    // And it opens again.
    act(() => open());
    await screen.findByText("card");
    await waitFor(() => expect(history.location.state.vaultCard).toBe(true));
    act(() => step.back());
    await screen.findByText("vault");
  });

  // In strict mode every effect runs twice, and two steps back is out of the page.
  it.each([false, true])("clears what a reload left of it (strict: %s)", async (strict) => {
    const history = await openVault({ vaultCard: true }, strict);
    await waitFor(() => expect(history.location.state.vaultCard).toBeUndefined());
    expect(screen.getByText("vault")).toBeInTheDocument();
    act(() => history.back());
    await screen.findByText("home");
  });

  it("takes a card's looks along when the card under them goes", async () => {
    const history = await openVault();
    act(() => open());
    await waitFor(() => expect(history.location.state.vaultCard).toBe(true));
    act(() => history.push("/players?sort=name", { vaultCard: true, cardLooks: true }));
    await waitFor(() => expect(history.location.state.cardLooks).toBe(true));
    act(() => step.back());
    await screen.findByText("vault");
    await waitFor(() => expect(history.location.state).not.toMatchObject({ vaultCard: true }));
    act(() => history.back());
    await screen.findByText("home");
  });

  it("clears both of them after a reload", async () => {
    const history = await openVault({ vaultCard: true });
    await waitFor(() => expect(history.location.state.vaultCard).toBeUndefined());
    act(() => history.push("/players?sort=name", { vaultCard: true }));
    act(() => history.push("/players?sort=name", { vaultCard: true, cardLooks: true }));
    await waitFor(() => expect(history.location.state.vaultCard).toBeUndefined());
    act(() => history.back());
    await screen.findByText("home");
  });

  it("is not up any more on the way back from another page", async () => {
    const history = await openVault();
    act(() => open());
    await waitFor(() => expect(history.location.state.vaultCard).toBe(true));
    act(() => history.push("/trade"));
    await screen.findByText("trade");
    act(() => history.back());
    await screen.findByText("vault");
    await waitFor(() => expect(history.location.state.vaultCard).toBeUndefined());
  });
});
