import { useState } from "react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  type RouteComponent,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import CommunityPage from "@/routes/community";
import type { CommunityInput, Page, Story } from "@/lib/community";
import { createQueryWrapper } from "@/test/query";
import { CommunityPreview, CommunityPrivacy } from "./community";

const session = vi.hoisted(() => ({
  request: vi.fn(),
  scope: "visit",
  offline: false,
  pending: false,
  failed: false,
  retry: vi.fn(),
  summary: { enabled: true, trades: true, privacy: false, reactions: true },
}));
vi.mock("@/hooks/use-community", () => ({
  useCommunity: () => session,
  takeCommunityTarget: () => null,
}));
vi.mock("@/hooks/use-active-event", () => ({ useActiveEvent: () => ({ data: null }) }));
vi.mock("@/hooks/use-pack-status", () => ({ usePackStatus: () => ({}) }));
vi.mock("@/hooks/use-pack-progress", () => ({ usePackProgress: () => ({ state: "loading" }) }));
vi.mock("@/hooks/use-daily-secret", () => ({ useSecretActor: () => null }));

const first: Story = {
  key: "opaque",
  kind: "mythic",
  day: "2027-03-10",
  headline: "Robin & Alex pulled a Mythic.",
  mine: false,
  reaction: { cheer: 0, frame: 0, sign: 0, choice: null, version: 0 },
};
const page: Page = {
  today: "2027-03-14",
  stories: [first],
  next: null,
  newer: false,
  head: "anchor",
};

function mount(component: RouteComponent = CommunityPage) {
  const root = createRootRoute({ component: Outlet });
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: "/community", component }),
  ]);
  const history = createMemoryHistory({ initialEntries: ["/community"] });
  const view = render(<RouterProvider router={createRouter({ routeTree, history }) as never} />, {
    wrapper: createQueryWrapper().wrapper,
  });
  return { ...view, history };
}
const dialog = () => screen.findByRole("dialog");

beforeEach(() => {
  session.request.mockReset().mockResolvedValue(page);
  session.offline = false;
  session.summary.enabled = true;
  session.summary.privacy = false;
});

describe("the weekly feed", () => {
  it.each([true, false])(
    "keeps the gate free of private activity (offline: %s)",
    async (offline) => {
      session.offline = offline;
      session.summary.enabled = false;
      mount();
      await screen.findByText(offline ? /Connect to see/ : /verified members/);
      expect(session.request).not.toHaveBeenCalled();
      expect(screen.queryByText(first.headline)).toBeNull();
    },
  );

  it("loads no card art, leaves an older lead dated and appends the earlier page", async () => {
    session.request.mockResolvedValueOnce({ ...page, next: "cursor" }).mockResolvedValueOnce({
      ...page,
      stories: [{ ...first, key: "second", headline: "Another headline.", day: "2027-03-09" }],
    });
    const { container } = mount();
    await screen.findByText(first.headline);
    expect(screen.getByRole("article")).toHaveTextContent("Mar 10");
    fireEvent.click(screen.getByRole("button", { name: "Show earlier" }));
    await screen.findByText("That’s the week.");
    expect(screen.getAllByText(first.headline)).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Mar 9" })).toBeVisible();
    expect(session.request.mock.calls[1]?.[0]).toEqual({ action: "list", cursor: "cursor" });
    expect(container.querySelector("img")).toBeNull();
  });

  it("distinguishes a quiet week from a failed read", async () => {
    session.request
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce({ ...page, stories: [] });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByText("Quiet week");
    expect(screen.getByRole("link", { name: "Back to my Vault" })).toHaveAttribute(
      "href",
      "/players",
    );
  });

  it("sends one versioned choice, keeps a checked tap inert and removes explicitly", async () => {
    let current = first;
    const writes: CommunityInput[] = [];
    session.request.mockImplementation((input: CommunityInput) => {
      if (input.action !== "react") return Promise.resolve({ ...page, stories: [current] });
      writes.push(input);
      current = {
        ...first,
        reaction: {
          choice: input.choice,
          frame: input.choice === "frame" ? 1 : 0,
          sign: 0,
          cheer: 0,
          version: writes.length,
        },
      };
      return Promise.resolve(current);
    });
    const { history } = mount();
    fireEvent.click(await screen.findByRole("button", { name: /^React/u }));
    const picker = within(await dialog());
    expect(JSON.stringify(history.location)).not.toContain(first.key);
    const frame = picker.getByRole("button", { name: /Frame it/u });
    fireEvent.pointerEnter(frame);
    expect(document.querySelector("img")).toHaveAttribute("src", "/brand/poses/camera.webp");
    fireEvent.click(frame);
    fireEvent.click(frame);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writes).toEqual([{ action: "react", key: first.key, version: 0, choice: "frame" }]);
    fireEvent.click(await screen.findByRole("button", { name: /^Frame it/u }));
    const saved = within(await dialog());
    fireEvent.click(saved.getByRole("button", { name: /Frame it/u, pressed: true }));
    expect(writes).toHaveLength(1);
    fireEvent.click(saved.getByRole("button", { name: "Remove reaction" }));
    await screen.findByRole("button", { name: /^React/u });
    expect(writes[1]).toEqual({ action: "react", key: first.key, version: 1, choice: null });
  });

  it("keeps a failed change retryable and reconciles a stale version", async () => {
    session.request
      .mockResolvedValueOnce(page)
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce(page)
      .mockImplementation((input: CommunityInput) => {
        const changed = {
          ...first,
          reaction: { ...first.reaction, choice: "sign", sign: 1, version: 2 },
        };
        return Promise.resolve(input.action === "list" ? { ...page, stories: [changed] } : changed);
      });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /^React/u }));
    const picker = within(await dialog());
    fireEvent.click(picker.getByRole("button", { name: /^Cheer/u }));
    await picker.findByText(/Couldn’t confirm your reaction/u);
    fireEvent.click(picker.getByRole("button", { name: /^Cheer/u }));
    await picker.findByText(/changed elsewhere/u);
    await picker.findByRole("button", { name: /Sign it/u, pressed: true });
  });

  it("leaves reading and withdrawal available without reactions", async () => {
    session.request.mockResolvedValueOnce({
      ...page,
      stories: [
        { ...first, reaction: null },
        { ...first, key: "other", mine: true, reaction: null },
      ],
    });
    mount();
    await screen.findByRole("button", { name: /^Remove/u });
    expect(screen.queryByRole("button", { name: /^React/u })).toBeNull();
    expect(screen.queryByText(/reactions/u)).toBeNull();
  });

  it("drops a withdrawn story while its picker is open", async () => {
    session.request
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ ...page, stories: [] });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /^React/u }));
    fireEvent.click(within(await dialog()).getByRole("button", { name: /^Cheer/u }));
    await screen.findByText(/no longer available/u);
    await screen.findByText("Quiet week");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(first.headline)).toBeNull();
  });

  it("hides self-reactions and confirms withdrawal", async () => {
    session.request
      .mockResolvedValueOnce({
        ...page,
        stories: [{ ...first, mine: true, reaction: { ...first.reaction, sign: 1 } }],
      })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValue({ ...page, stories: [] });
    mount();
    await screen.findByText("1 Sign it");
    expect(screen.queryByRole("button", { name: /^React/u })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Remove/u }));
    fireEvent.click(within(await dialog()).getByRole("button", { name: "Remove highlight" }));
    await screen.findByText("Quiet week");
    expect(session.request.mock.calls[1]?.[0]).toEqual({ action: "remove", key: first.key });
  });
});

describe("deliberate publication", () => {
  it("unwinds the drawer step if the preview expires while open", async () => {
    function Recap() {
      const [ready, setReady] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setReady(false)}>
            Expire recap
          </button>
          {ready && (
            <CommunityPreview
              preview={{ token: "today", headline: first.headline, kind: first.kind, posted: null }}
              onPosted={vi.fn()}
            />
          )}
        </>
      );
    }
    const { history } = mount(Recap);
    const expire = await screen.findByText("Expire recap");
    fireEvent.click(screen.getByRole("button", { name: /Post highlight/u }));
    await dialog();
    expect(history.location.state.communitySheet).toBe(true);
    fireEvent.click(expire);
    await waitFor(() => expect(history.location.state.communitySheet).not.toBe(true));
    expect(session.request).not.toHaveBeenCalled();
  });

  it("requests one Back if another owner mounts before the browser finishes leaving", async () => {
    function Recap() {
      const [visit, setVisit] = useState(1);
      return (
        <>
          <button type="button" onClick={() => setVisit(2)}>
            Replace owner
          </button>
          <CommunityPreview
            key={visit}
            preview={{ token: "today", headline: first.headline, kind: first.kind, posted: null }}
            onPosted={vi.fn()}
          />
        </>
      );
    }
    const { history } = mount(Recap);
    const replace = await screen.findByText("Replace owner");
    fireEvent.click(screen.getByRole("button", { name: /Post highlight/u }));
    await dialog();
    const go = vi.spyOn(history, "go").mockImplementation(() => undefined);
    fireEvent.click(replace);
    expect(go).toHaveBeenCalledExactlyOnceWith(-1);
    go.mockRestore();
    act(() => history.go(-1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(session.request).not.toHaveBeenCalled();
  });

  it("never posts on preview, phone Back or Cancel and confirms the original token", async () => {
    const posted = vi.fn();
    const { history } = mount(() => (
      <CommunityPreview
        preview={{ token: "preview-key", headline: first.headline, kind: first.kind, posted: null }}
        onPosted={posted}
      />
    ));
    const open = await screen.findByRole("button", { name: /Post highlight/u });
    fireEvent.click(open);
    await dialog();
    act(() => history.back());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(open);
    fireEvent.click(within(await dialog()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(session.request).not.toHaveBeenCalled();
    session.request.mockResolvedValue(first);
    fireEvent.click(open);
    const confirm = within(await dialog()).getByRole("button", { name: "Post highlight" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(posted).toHaveBeenCalledWith(first));
    expect(session.request).toHaveBeenCalledTimes(1);
    expect(session.request).toHaveBeenCalledWith({ action: "post", token: "preview-key" });
  });

  it("requires Save for a trade and sends the original generation", async () => {
    const settings = { enabled: true, trades: true, optedIn: false, version: 3, stories: [] };
    session.request.mockImplementation((input: CommunityInput) => {
      if (input.action === "list") return Promise.resolve(page);
      if (input.action === "save") {
        settings.optedIn = input.value;
        settings.version += 1;
      }
      return Promise.resolve({ ...settings });
    });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Community sharing" }));
    const sheet = within(await dialog());
    fireEvent.click(
      await sheet.findByRole("button", { name: /Share completed trades/u, pressed: false }),
    );
    expect(session.request).toHaveBeenCalledTimes(2);
    fireEvent.click(sheet.getByRole("button", { name: "Save" }));
    await sheet.findByText("Saved.");
    expect(session.request.mock.calls[2]?.[0]).toEqual({ action: "save", value: true, version: 3 });
  });

  it("allows bulk removal during a pause without enrollment", async () => {
    session.summary.enabled = false;
    session.summary.privacy = true;
    session.request
      .mockResolvedValueOnce({
        enabled: false,
        trades: false,
        optedIn: false,
        stories: [],
        version: 0,
      })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValue(null);
    const { history } = mount(CommunityPrivacy);
    fireEvent.click(await screen.findByRole("button", { name: "Community sharing" }));
    const sheet = within(await dialog());
    fireEvent.click(await sheet.findByRole("button", { name: "Remove all highlights" }));
    expect(screen.queryByText("Share completed trades")).toBeNull();
    fireEvent.click(within(await dialog()).getByRole("button", { name: "Remove all highlights" }));
    await waitFor(() => expect(session.request.mock.calls[1]?.[0]).toEqual({ action: "withdraw" }));
    await waitFor(() => expect(history.location.state.communitySheet).not.toBe(true));
  });
});
