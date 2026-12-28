// The quiet stage's promise is that the phone's own Back puts the card away and nothing else.
// That lives between this hook and the router, so the router here is the real one.
import { act, render, screen, waitFor } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { useLayoutEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQuietStage } from "./use-quiet-stage";

const flown = vi.hoisted(() => vi.fn());
vi.mock("@/lib/card-flight", () => ({
  flyCard: (id: string, way: string, change: () => void) => {
    flown(id, way);
    change();
  },
}));

const SECRET = "s:a-card-with-no-address";
let quiet: ReturnType<typeof useQuietStage>;

function Vault() {
  const stage = useQuietStage();
  useLayoutEffect(() => {
    quiet = stage;
  });
  if (stage.open?.showcase) return <p>showcase {stage.open.id || "featured"}</p>;
  return <p>{stage.open ? `up ${stage.open.id}` : "vault"}</p>;
}

async function openVault(
  initialEntries = ["/", "/players?sort=name"],
  state?: object,
  reactStrictMode = false,
) {
  const root = createRootRoute({ component: Outlet });
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: "/", component: () => <p>home</p> }),
    createRoute({ getParentRoute: () => root, path: "/players", component: Vault }),
  ]);
  const history = createMemoryHistory({ initialEntries });
  if (state) history.replace("/players?sort=name", state);
  const router = createRouter({ routeTree, history });
  render(<RouterProvider router={router as never} />, { reactStrictMode });
  await screen.findByText("vault");
  return history;
}

/** An address or a history entry is a place a secret could be read from. */
const written = (history: ReturnType<typeof createMemoryHistory>) =>
  JSON.stringify(history.location);

describe("the quiet stage's place in the history", () => {
  beforeEach(() => flown.mockClear());

  it("goes up on an entry of its own, at the same address, that does not say which card", async () => {
    const history = await openVault();
    act(() => quiet.show([SECRET, "p:one"], SECRET));
    await screen.findByText(`up ${SECRET}`);
    await waitFor(() => expect(history.length).toBe(3));
    expect(history.location.href).toBe("/players?sort=name");
    expect(written(history)).not.toContain("a-card-with-no-address");
  });

  it("comes down on the phone's Back, and leaves the page where it was", async () => {
    const history = await openVault();
    act(() => quiet.show(["p:one"], "p:one"));
    await waitFor(() => expect(history.location.state.quietStage).toBe(true));
    act(() => history.back());
    await screen.findByText("vault");
    expect(history.location.href).toBe("/players?sort=name");
    expect(flown.mock.calls).toEqual([
      ["p:one", "open"],
      ["p:one", "close"],
    ]);
  });

  it("takes its entry with it on the button, so the next Back is a real one", async () => {
    const history = await openVault();
    act(() => quiet.show(["p:one", "p:two"], "p:one"));
    await waitFor(() => expect(history.location.state.quietStage).toBe(true));
    act(() => quiet.step("p:two"));
    await screen.findByText("up p:two");
    act(() => quiet.close());
    await screen.findByText("vault");
    // Home to the sleeve of the card that was up last, not the one that was tapped.
    expect(flown).toHaveBeenLastCalledWith("p:two", "close");
    act(() => history.back());
    await screen.findByText("home");
  });

  // In strict mode every effect runs twice, and two steps back is out of the app.
  it.each([false, true])(
    "clears an entry left over from a reload instead of standing up nothing (strict: %s)",
    async (strict) => {
      const entries = ["/", "/players?sort=name", "/players?sort=name"];
      const history = await openVault(entries, { quietStage: true }, strict);
      await waitFor(() => expect(history.location.state.quietStage).toBeUndefined());
      expect(screen.getByText("vault")).toBeInTheDocument();
      // Over it and not on top of it: the next Back is home, not the same vault again.
      act(() => history.back());
      await screen.findByText("home");
    },
  );

  it("does the same for Forward", async () => {
    const history = await openVault();
    act(() => quiet.show(["p:one"], "p:one"));
    await waitFor(() => expect(history.location.state.quietStage).toBe(true));
    act(() => history.back());
    await screen.findByText("vault");
    act(() => history.forward());
    await waitFor(() => expect(history.location.state.quietStage).toBeUndefined());
    expect(screen.getByText("vault")).toBeInTheDocument();
  });

  it("stands the whole Showcase up without a flight, and Back puts it away", async () => {
    const history = await openVault();
    act(() => quiet.present());
    await screen.findByText("showcase featured");
    await waitFor(() => expect(history.length).toBe(3));
    expect(history.location.href).toBe("/players?sort=name");
    act(() => quiet.step(SECRET));
    await screen.findByText(`showcase ${SECRET}`);
    // Turned to a card or not, the entry does not say which one.
    expect(written(history)).not.toContain("a-card-with-no-address");
    act(() => history.back());
    await screen.findByText("vault");
    expect(history.location.href).toBe("/players?sort=name");
    // It came from a button, so there is no sleeve for a card to leave or go back to.
    expect(flown).not.toHaveBeenCalled();
  });

  it("stands a line of cards up without a flight, and without a word about which", async () => {
    const history = await openVault();
    act(() => quiet.lineUp([SECRET, "p:one"]));
    await screen.findByText(`up ${SECRET}`);
    await waitFor(() => expect(history.length).toBe(3));
    expect(written(history)).not.toContain("a-card-with-no-address");
    act(() => quiet.step("p:one"));
    act(() => history.back());
    await screen.findByText("vault");
    // A flight home ends with the page scrolled to that sleeve, and this began at a button.
    expect(flown).not.toHaveBeenCalled();
  });

  it("has nothing to stand up in an empty line", async () => {
    const history = await openVault();
    act(() => quiet.lineUp([]));
    expect(screen.getByText("vault")).toBeInTheDocument();
    expect(history.length).toBe(2);
  });

  it("flies the next single card again after a Showcase", async () => {
    await openVault();
    act(() => quiet.present());
    await screen.findByText("showcase featured");
    act(() => quiet.close());
    await screen.findByText("vault");
    act(() => quiet.show(["p:one"], "p:one"));
    await screen.findByText("up p:one");
    act(() => quiet.close());
    await screen.findByText("vault");
    expect(flown.mock.calls).toEqual([
      ["p:one", "open"],
      ["p:one", "close"],
    ]);
  });
});
