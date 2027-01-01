import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import type { ReactElement } from "react";
import { PullEntry, PullSheet } from "./pull-activity";
import { PullPreferences } from "./pull-preferences";
import { PullInvitation } from "./pull-invitation";
import { usePullActivity } from "@/hooks/use-pull-activity";
import type { PullLayers } from "@/hooks/use-pull-layers";
import { setMemberToken, clearMemberToken } from "@/lib/member-token";
import type { PullHistory, PullMoment, PullSummary } from "@/lib/pull-activity";

const server = vi.hoisted(() => ({
  getEventBundle: vi.fn(),
  getPullSummary: vi.fn(),
  getPullHistory: vi.fn(),
  getPullMoment: vi.fn(),
  acknowledgePulls: vi.fn(),
  savePullPreference: vi.fn(),
  takePullInvitation: vi.fn(),
}));
const device = vi.hoisted(() => ({ status: "off", enable: vi.fn(), disable: vi.fn() }));
vi.mock("@/lib/pull-activity.functions", () => server);
vi.mock("@/lib/event.functions", () => ({ getEventBundle: server.getEventBundle }));
vi.mock("@/hooks/use-photo-urls", () => ({
  useEventCardUrls: () => ({ data: undefined }),
  useEventCardBack: () => ({ data: undefined }),
}));
vi.mock("@tanstack/react-start", async (orig) => ({
  ...(await orig<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@/hooks/use-account", () => ({ useAuthUser: () => ({ user: null, loading: false }) }));
vi.mock("@/hooks/use-pull-device", () => ({ usePullDevice: () => device }));

const latest: PullMoment = {
  key: "first",
  name: "Robin",
  count: 1,
  day: "2027-03-15",
  cards: [],
  seen: false,
};
const summary: PullSummary = {
  today: latest.day,
  latest,
  week: 1,
  unread: true,
  eligible: true,
  indicator: true,
  showName: false,
};
const page: PullHistory = {
  today: latest.day,
  since: "2027-01-01",
  total: 1,
  week: 1,
  collectors: 1,
  holders: 1,
  highest: null,
  next: null,
  moments: [latest],
};
const layers: PullLayers = {
  sheet: true,
  settings: false,
  selected: null,
  see: vi.fn(),
  show: vi.fn(),
  settingsFromHere: vi.fn(),
  close: vi.fn(),
};
const shown = new Map<Element, () => void>();
function mount(element: ReactElement) {
  const client = new QueryClient();
  return render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
}
function Preview() {
  const activity = usePullActivity();
  return <PullEntry activity={activity} open={layers.show} />;
}
function history() {
  return mount(<PullSheet member="me" summary={summary} layers={layers} />);
}
beforeEach(() => {
  setMemberToken(`m.me.${Date.now() + 600000}.abc`, "Me");
  device.status = "off";
  server.getPullSummary.mockResolvedValue(summary);
  server.getPullHistory.mockResolvedValue(page);
  server.getPullMoment.mockResolvedValue(null);
  server.acknowledgePulls.mockResolvedValue({ ok: true });
  server.savePullPreference.mockResolvedValue({ ok: true });
  server.takePullInvitation.mockResolvedValue({ show: true });
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private on: (entries: unknown[]) => void) {}
      private target?: Element;
      observe(el: Element) {
        this.target = el;
        shown.set(el, () => this.on([{ isIntersecting: true, intersectionRect: { height: 50 } }]));
      }
      disconnect() {
        if (this.target) shown.delete(this.target);
      }
    },
  );
});
afterEach(() => {
  shown.clear();
  vi.unstubAllGlobals();
});

describe("private pull activity", () => {
  it("never reads as a guest, never acknowledges a preview and drops the name immediately on handoff", async () => {
    clearMemberToken();
    mount(<Preview />);
    expect(server.getPullSummary).not.toHaveBeenCalled();
    act(() => setMemberToken(`m.me.${Date.now() + 600000}.abc`, "Me"));
    await screen.findByText("Robin pulled you today");
    expect(server.acknowledgePulls).not.toHaveBeenCalled();
    server.getPullSummary.mockResolvedValueOnce({ ...summary, indicator: false, week: 1 });
    act(() => setMemberToken(`m.other.${Date.now() + 600000}.abc`, "Other"));
    expect(screen.queryByText(/Robin/)).toBeNull();
    await screen.findByText("1 pull in the last 7 days");
    expect(screen.queryByText("New")).toBeNull();
    act(() => window.dispatchEvent(new Event("offline")));
    act(() => window.dispatchEvent(new Event("online")));
    act(() => clearMemberToken());
    expect(screen.queryByText("Who pulled you")).toBeNull();
  });

  it("acknowledges only a visible moment, paginates without combining anonymous packs, and refuses stale callbacks", async () => {
    const anonymous = { ...latest, key: "anon", day: "2027-03-14", name: null };
    server.getPullHistory
      .mockResolvedValueOnce({ ...page, total: 3, moments: [latest, anonymous], next: "older" })
      .mockResolvedValueOnce({ ...page, moments: [{ ...anonymous, key: "older" }] });
    history();
    await screen.findByText("Robin pulled you");
    expect(server.acknowledgePulls).not.toHaveBeenCalled();
    expect(screen.queryByText("See my card")).toBeNull();
    expect(screen.getByText("Yesterday")).toBeInTheDocument();
    const seen = shown.get(screen.getAllByRole("article")[0]);
    if (!seen) throw new Error("No observer for the latest moment");
    act(seen);
    expect(server.acknowledgePulls).toHaveBeenCalledExactlyOnceWith({ data: { keys: ["first"] } });
    fireEvent.click(screen.getByText("Show more"));
    await waitFor(() => expect(screen.getAllByText("Someone pulled you")).toHaveLength(2));
    expect(server.getPullHistory).toHaveBeenLastCalledWith({ data: { cursor: "older" } });
    expect(screen.queryByText("Show more")).toBeNull();
    act(() => clearMemberToken());
    act(() => shown.forEach((fn) => fn()));
    expect(server.acknowledgePulls).toHaveBeenCalledTimes(1);
  });

  it("keeps background reads anchored but restarts pagination on explicit retry", async () => {
    const client = new QueryClient();
    server.getPullHistory
      .mockResolvedValueOnce({ ...page, next: "older" })
      .mockResolvedValueOnce({ ...page, moments: [{ ...latest, key: "old", name: "Sam" }] })
      .mockRejectedValueOnce(new Error("anchor removed"))
      .mockResolvedValueOnce({
        ...page,
        moments: [{ ...latest, key: "new", name: "June" }],
        next: "next",
      });
    render(
      <QueryClientProvider client={client}>
        <PullSheet member="me" summary={summary} layers={layers} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByText("Show more"));
    await screen.findByText("Sam pulled you");
    await act(async () => {
      await client.invalidateQueries();
    });
    const retry = await screen.findByText("Try again");
    expect(server.getPullHistory).toHaveBeenLastCalledWith({ data: { head: "first" } });
    fireEvent.click(retry);
    await screen.findByText("June pulled you");
    expect(server.getPullHistory).toHaveBeenLastCalledWith({ data: { head: undefined } });
    expect(screen.getByText("Show more")).toBeInTheDocument();
    expect(screen.queryByText("Sam pulled you")).toBeNull();
  });

  it("does not count an error as zero or mark a failed read, and recovers to a kind empty state", async () => {
    server.getPullHistory
      .mockRejectedValueOnce(new Error("failed"))
      .mockResolvedValueOnce({ ...page, total: 0, collectors: 0, week: 0, moments: [] });
    history();
    const retry = await screen.findByText("Try again");
    expect(screen.queryByText("Times pulled")).toBeNull();
    expect(server.acknowledgePulls).not.toHaveBeenCalled();
    fireEvent.click(retry);
    await screen.findByText("Your first appearance will show up here.");
    expect(screen.getByText(/1 other member has/)).toBeInTheDocument();
    expect(screen.queryByText("Times pulled")).toBeNull();
    expect(server.acknowledgePulls).not.toHaveBeenCalled();
  });

  it("gives a multi-slot pack one headline, offering only the approved own copies", async () => {
    const card = { kind: "secret", id: "visible", name: "The Prize" };
    server.getPullHistory.mockResolvedValue({
      ...page,
      highest: "epic",
      moments: [{ ...latest, count: 2, cards: [card] }],
    });
    history();
    await screen.findByText("Robin pulled you twice");
    expect(screen.queryByText("The Prize")).toBeNull();
    fireEvent.click(screen.getByText("Show your card"));
    fireEvent.click(screen.getByText("See my card"));
    expect(layers.see).toHaveBeenCalledWith("first", card);
    expect(screen.getByText(/Highest secret tier pulled · Epic/)).toBeInTheDocument();
  });

  it("offers retry instead of declaring a copy missing when offline", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const selected = {
      owner: "me",
      key: "first",
      card: { kind: "secret" as const, id: "gone", name: "Hidden face" },
    };
    try {
      mount(<PullSheet member="me" summary={summary} layers={{ ...layers, selected }} />);
      await screen.findByText("Try again");
      expect(screen.queryByText(/isn’t available in your Vault/u)).toBeNull();
      expect(screen.queryByTestId("card-viewer")).toBeNull();
      expect(server.getPullMoment).not.toHaveBeenCalled();
    } finally {
      online.mockRestore();
    }
  });
  it("offers retry when the bundle omitted participants after a read failure", async () => {
    const card = {
      kind: "roster" as const,
      id: "ep",
      eventId: "event",
      edition: "gold" as const,
      count: 1,
    };
    const selected = { owner: "me", key: latest.key, card };
    server.getPullMoment.mockResolvedValueOnce({ ...latest, cards: [card] });
    server.getEventBundle
      .mockResolvedValueOnce({ failed: ["event_participants"], participants: [] })
      .mockResolvedValueOnce({ failed: [], participants: [] });
    mount(<PullSheet member="me" summary={summary} layers={{ ...layers, selected }} />);
    const retry = await screen.findByText("Try again");
    expect(screen.queryByText(/isn’t available in your Vault/u)).toBeNull();
    fireEvent.click(retry);
    await screen.findByText(/isn’t available in your Vault/u);
    expect(server.getEventBundle).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("card-viewer")).toBeNull();
  });
  it("never mounts a stale card if entitlement disappears before the tap", async () => {
    const selected = {
      owner: "me",
      key: "first",
      card: { kind: "secret" as const, id: "gone", name: "Hidden face" },
    };
    mount(<PullSheet member="me" summary={summary} layers={{ ...layers, selected }} />);
    await screen.findByText(/isn’t available in your Vault/u);
    expect(server.getPullMoment).toHaveBeenCalledWith({ data: { key: "first" } });
    expect(screen.queryByText("Hidden face")).toBeNull();
    expect(screen.queryByTestId("card-viewer")).toBeNull();
  });
});

describe("pull consent", () => {
  it("opens an explanation from the completed pack without opting in or prompting", async () => {
    mount(<PullInvitation />);
    fireEvent.click(await screen.findByText("Let people know it was you"));
    expect(await screen.findByRole("button", { name: /Show my name/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.queryByText("New pull indicator")).toBeNull();
    expect(server.savePullPreference).not.toHaveBeenCalled();
    expect(device.enable).not.toHaveBeenCalled();
    expect(server.takePullInvitation).toHaveBeenCalledTimes(1);
  });
  it("retries a failed invitation on reconnect and keeps a dismissed suggestion closed", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    function reconnect() {
      online.mockReturnValue(false);
      act(() => window.dispatchEvent(new Event("offline")));
      online.mockReturnValue(true);
      act(() => window.dispatchEvent(new Event("online")));
    }
    try {
      server.takePullInvitation.mockRejectedValueOnce(new Error("lost connection"));
      mount(<PullInvitation />);
      await waitFor(() => expect(server.takePullInvitation).toHaveBeenCalledTimes(1));
      expect(screen.queryByText("Let people know it was you")).toBeNull();
      reconnect();
      fireEvent.click(await screen.findByRole("button", { name: "Dismiss suggestion" }));
      expect(server.takePullInvitation).toHaveBeenCalledTimes(2);
      reconnect();
      await waitFor(() => expect(server.getPullSummary).toHaveBeenCalledTimes(3));
      expect(screen.queryByText("Let people know it was you")).toBeNull();
      expect(server.takePullInvitation).toHaveBeenCalledTimes(2);
      expect(server.savePullPreference).not.toHaveBeenCalled();
    } finally {
      online.mockRestore();
    }
  });
  it("lets a collector without a card share a name only", async () => {
    mount(
      <PullPreferences member="me" summary={{ ...summary, eligible: false }} close={vi.fn()} />,
    );
    expect(screen.queryByText("This device")).toBeNull();
    expect(screen.queryByText("New pull indicator")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Show my name/ }));
    await screen.findByText("Saved.");
    expect(server.savePullPreference).toHaveBeenCalledExactlyOnceWith({
      data: { key: "showName", value: true },
    });
    expect(device.enable).not.toHaveBeenCalled();
  });
  it.each([
    ["unavailable", /aren’t available/u],
    ["denied", /Notifications are blocked/],
    ["ios", /Add to Home Screen/],
    ["unbound", /still needs to be linked/],
    ["pending", /Checking this device/],
    ["error", /Couldn’t confirm/u],
  ] as const)("shows %s without a false enrollment", (status, copy) => {
    device.status = status;
    mount(<PullPreferences member="me" summary={summary} close={vi.fn()} />);
    expect(screen.getByText(copy)).toBeInTheDocument();
    expect(screen.queryByText("On for this device.")).toBeNull();
    expect(device.enable).not.toHaveBeenCalled();
  });
  it("does not offer changes to a device while offline", () => {
    device.status = "offline";
    mount(<PullPreferences member="me" summary={summary} close={vi.fn()} />);
    expect(screen.getByText(/Reconnect to change alerts/)).toBeInTheDocument();
    expect(screen.queryByText("Turn off on this device")).toBeNull();
    expect(screen.queryByText("Turn on push alerts")).toBeNull();
  });
  it("keeps the alert prompt behind an explicit tap and the indicator independent", async () => {
    const close = vi.fn();
    mount(<PullPreferences member="me" summary={summary} close={close} />);
    fireEvent.click(screen.getByText("Not now"));
    expect(close).toHaveBeenCalledTimes(1);
    expect(device.enable).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("New pull indicator"));
    await screen.findByText("Saved.");
    expect(server.savePullPreference).toHaveBeenCalledExactlyOnceWith({
      data: { key: "indicator", value: false },
    });
    fireEvent.click(screen.getByText("Turn on push alerts"));
    expect(device.enable).toHaveBeenCalledTimes(1);
  });
});
