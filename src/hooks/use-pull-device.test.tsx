import { webcrypto } from "node:crypto";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor, render, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMemberToken, setMemberToken } from "@/lib/member-token";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { needsHomeScreen, usePullDevice, usePullDeviceCleanup } from "./use-pull-device";
import { PullPreferences } from "@/components/pull-preferences";
vi.mock("@/lib/pull-activity.functions", () => ({ savePullPreference: vi.fn() }));
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) => fn,
}));
const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/push.functions", () => ({ pullDevice: api }));

const phone = "phone";
const permission = vi.fn();
const add = vi.fn();
const revoke = vi.fn();
const key = STORAGE_KEYS.pullDevice;
const alias = `pull_${"a".repeat(64)}`;
let grant: NotificationPermission = "default";
let online = true;
let endpoint: string;
function member(name: string) {
  setMemberToken(`m.${name}.${Date.now() + 60000}.test`, name);
}
function settings() {
  const client = new QueryClient();
  return renderHook(() => usePullDevice(phone), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}
beforeEach(() => {
  member(phone);
  grant = "default";
  online = true;
  endpoint = "https://push.invalid/test";
  permission.mockResolvedValue("default");
  api.mockImplementation(({ data }) =>
    Promise.resolve(
      data.action === "start"
        ? { status: "pending", alias }
        : { status: data.action === "confirm" ? "on" : "off" },
    ),
  );
  revoke.mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", revoke);
  vi.stubGlobal("Notification", {
    get permission() {
      return grant;
    },
    requestPermission: permission,
  });
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("PushManager", vi.fn());
  vi.stubGlobal("progressier", { add });
  vi.stubGlobal("crypto", webcrypto);
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: vi.fn().mockResolvedValue({
        active: { scriptURL: "https://app.invalid/progressier.js" },
        pushManager: {
          getSubscription: vi.fn(() => Promise.resolve({ endpoint, expirationTime: null })),
        },
      }),
    },
  });
});
afterEach(() => {
  Reflect.deleteProperty(navigator, "serviceWorker");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe("device enrollment", () => {
  it("requires installation on iPhone and desktop-mode iPad", () => {
    expect(needsHomeScreen("iPhone", 1, false)).toBe(true);
    expect(needsHomeScreen("Macintosh", 5, false)).toBe(true);
    expect(needsHomeScreen("Macintosh", 0, false)).toBe(false);
    expect(needsHomeScreen("iPad", 5, true)).toBe(false);
  });
  it("never prompts on mount or after dismissal, unavailable provider or denial", async () => {
    const { result, unmount } = settings();
    await waitFor(() => expect(result.current.status).toBe("off"));
    expect(permission).not.toHaveBeenCalled();
    act(() => result.current.enable());
    await waitFor(() => expect(permission).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.status).toBe("off"));
    unmount();
    // A dismissal leaves permission at "default" across visits.
    const dismissed = settings();
    await waitFor(() => expect(dismissed.result.current.status).toBe("off"));
    expect(permission).toHaveBeenCalledTimes(1);
    dismissed.unmount();
    grant = "denied";
    const denied = settings();
    await waitFor(() => expect(denied.result.current.status).toBe("denied"));
    act(() => denied.result.current.enable());
    denied.unmount();
    api.mockResolvedValue({ status: "unavailable" });
    const unavailable = settings();
    await waitFor(() => expect(unavailable.result.current.status).toBe("unavailable"));
    act(() => unavailable.result.current.enable());
    expect(permission).toHaveBeenCalledTimes(1);
    expect(add).not.toHaveBeenCalled();
  });
  it("revokes a saved installation when this browser no longer supports push", async () => {
    grant = "granted";
    localStorage.setItem(key, `${phone}:${"a".repeat(64)}`);
    Reflect.deleteProperty(window, "PushManager");
    const { result } = settings();
    await waitFor(() => expect(result.current.status).toBe("unavailable"));
    expect(revoke).toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBeNull();
    expect(permission).not.toHaveBeenCalled();
  });
  it("does not enroll a granted browser until tapped and shows unbound on failed proof", async () => {
    grant = "granted";
    const { result } = settings();
    await waitFor(() => expect(result.current.status).toBe("off"));
    expect(add).not.toHaveBeenCalled();
    api
      .mockResolvedValueOnce({ status: "pending", alias })
      .mockResolvedValueOnce({ status: "unbound" });
    act(() => result.current.enable());
    await waitFor(() => expect(result.current.status).toBe("unbound"));
    expect(add).toHaveBeenCalledWith({ id: alias });
    expect(permission).not.toHaveBeenCalled();
    act(() => result.current.enable());
    await waitFor(() => expect(result.current.status).toBe("on"));
    act(() => result.current.disable());
    await waitFor(() => expect(result.current.status).toBe("off"));
    expect(localStorage.getItem(key)).toBeNull();
  });
  it.each(["status", "confirm"])(
    "rejects a stale on reply after the subscription changes during %s",
    async (phase) => {
      grant = "granted";
      if (phase === "status") localStorage.setItem(key, `${phone}:${"b".repeat(64)}`);
      api.mockImplementation(({ data }) => {
        if (data.action === phase) {
          endpoint = "https://push.invalid/replacement";
          return Promise.resolve({ status: "on" });
        }
        return Promise.resolve(
          data.action === "start" ? { status: "pending", alias } : { status: "off" },
        );
      });
      const { result } = settings();
      if (phase === "confirm") {
        await waitFor(() => expect(result.current.status).toBe("off"));
        act(() => result.current.enable());
      }
      await waitFor(() => expect(result.current.status).toBe("unbound"));
      expect(api.mock.calls.map(([request]) => request.data.action)).toContain(phase);
      expect(revoke).toHaveBeenCalledOnce();
      expect(localStorage.getItem(key)).toBeNull();
    },
  );

  it.each(["changed", "missing"])(
    "keeps a failed cleanup retryable after a %s subscription",
    async (change) => {
      grant = "granted";
      const capability = "b".repeat(64);
      localStorage.setItem(key, `${phone}:${capability}`);
      if (change === "missing") Reflect.deleteProperty(window, "PushManager");
      else
        api.mockImplementationOnce(() => {
          endpoint = "https://push.invalid/replacement";
          return Promise.resolve({ status: "on" });
        });
      revoke.mockResolvedValueOnce({ ok: false, status: 503 });
      const { result } = settings();
      await waitFor(() => expect(result.current.status).toBe("revokeFailed"));
      expect(localStorage.getItem(key)).toBe(`:${capability}`);
      act(() => result.current.disable());
      await waitFor(() => expect(result.current.status).toBe("off"));
      expect(revoke).toHaveBeenCalledTimes(2);
      expect(add).not.toHaveBeenCalled();
      expect(localStorage.getItem(key)).toBeNull();
    },
  );

  it("leaves another tab's replacement intact during a stale binding cleanup", async () => {
    grant = "granted";
    localStorage.setItem(key, `${phone}:${"b".repeat(64)}`);
    const replacement = `${phone}:${"c".repeat(64)}`;
    api.mockImplementationOnce(() => {
      endpoint = "https://push.invalid/replacement";
      // Simulate a second tab writing between the last binding check and cleanup.
      vi.spyOn(window.Notification, "permission", "get")
        .mockReturnValueOnce("granted")
        .mockImplementation(() => {
          localStorage.setItem(key, replacement);
          return "granted";
        });
      return Promise.resolve({ status: "on" });
    });
    const { result } = settings();
    await waitFor(() => expect(result.current.status).toBe("unbound"));
    expect(revoke).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBe(replacement);
  });

  it("retries a failed turn-off without starting another enrollment", async () => {
    grant = "granted";
    revoke.mockResolvedValueOnce({ ok: false, status: 503 });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PullPreferences
          member={phone}
          close={vi.fn()}
          summary={{
            eligible: true,
            showName: false,
            indicator: true,
            unread: false,
            today: "2027-01-01",
            latest: null,
            week: 0,
          }}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByText("Turn on push alerts"));
    fireEvent.click(await screen.findByText("Turn off on this device"));
    fireEvent.click(await screen.findByText("Try again"));
    await screen.findByText("Turn on push alerts");
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(add).toHaveBeenCalledOnce();
    expect(api.mock.calls.map(([request]) => request.data.action)).toEqual([
      "status",
      "start",
      "confirm",
    ]);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it.each(["permission", "account"])(
    "ignores slow SDK completion after %s changes",
    async (change) => {
      grant = "granted";
      renderHook(usePullDeviceCleanup);
      const { result } = settings();
      await waitFor(() => expect(result.current.status).toBe("off"));
      let release: () => void;
      add.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          release = resolve;
        }),
      );
      act(() => result.current.enable());
      await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
      act(() => {
        if (change === "permission") {
          grant = "denied";
          window.dispatchEvent(new Event("focus"));
        } else member("other");
        release();
      });
      await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
      expect(revoke).toHaveBeenCalled();
      expect(api.mock.calls.map(([request]) => request.data.action)).not.toContain("confirm");
      expect(result.current.status).not.toBe("on");
    },
  );
  it("keeps a timed-out revocation retryable and clears it only on success", async () => {
    grant = "granted";
    const { result } = settings();
    await waitFor(() => expect(result.current.status).toBe("off"));
    act(() => result.current.enable());
    await waitFor(() => expect(result.current.status).toBe("on"));
    const capability = localStorage.getItem(key)?.split(":")[1];
    expect(capability).toMatch(/^[0-9a-f]{64}$/);

    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(controller.signal);
    revoke.mockImplementationOnce(
      (_url: string, { signal }: { signal: AbortSignal }) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
    );
    act(() => result.current.disable());
    await waitFor(() => expect(result.current.status).toBe("pending"));
    expect(timeout).toHaveBeenCalledWith(4000);
    expect(revoke).toHaveBeenCalledWith(
      "/api/pulls/revoke",
      expect.objectContaining({ signal: controller.signal }),
    );
    act(() => controller.abort(new DOMException("Request timed out", "TimeoutError")));
    await waitFor(() => expect(result.current.status).toBe("revokeFailed"));
    expect(localStorage.getItem(key)).toBe(`:${capability}`);

    act(() => result.current.disable());
    await waitFor(() => expect(result.current.status).toBe("off"));
    expect(revoke).toHaveBeenLastCalledWith(
      "/api/pulls/revoke",
      expect.objectContaining({ headers: { "x-pull-revoke": capability } }),
    );
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("removes ownership synchronously on offline logout and retries revocation after a switch", async () => {
    grant = "granted";
    const token = "b".repeat(64);
    localStorage.setItem(key, `${phone}:${token}`);
    renderHook(usePullDeviceCleanup);
    online = false;
    act(() => clearMemberToken());
    expect(localStorage.getItem(key)).toBe(`:${token}`);
    act(() => member("other"));
    expect(revoke).not.toHaveBeenCalled();
    online = true;
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
    expect(revoke).toHaveBeenCalledWith(
      "/api/pulls/revoke",
      expect.objectContaining({ headers: { "x-pull-revoke": token } }),
    );
    expect(add).not.toHaveBeenCalled();
  });
});
