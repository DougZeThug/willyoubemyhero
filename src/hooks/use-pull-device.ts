import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useMemberQuery } from "./use-member-query";
import { useIsOnline } from "./use-online";
import { pullDevice } from "@/lib/push.functions";
import {
  onLocal,
  onOtherTab,
  readStored,
  writeStrict,
  removeStored,
  storageWorks,
} from "@/lib/device-store";
import { getMemberToken, memberTokenParticipant } from "@/lib/member-token";
import { STORAGE_EVENTS, STORAGE_KEYS } from "@/lib/storage-keys";
import { pullDeviceKey } from "@/lib/query-keys";

const key = STORAGE_KEYS.pullDevice;
const noDigest = "0".repeat(64);
type Status =
  | "unavailable"
  | "ios"
  | "off"
  | "pending"
  | "denied"
  | "unbound"
  | "on"
  | "error"
  | "offline"
  | "revokeFailed";
type SDK = { add: (value: { id: string }) => unknown };
const sdk = () => (window as Window & { progressier?: SDK }).progressier;
const owner = () => memberTokenParticipant(getMemberToken());
const granted = () => "Notification" in window && Notification.permission === "granted";
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");

function saved() {
  const record = readStored(key) ?? "";
  const [member, capability] = record.split(":");
  return capability && /^[0-9a-f]{64}$/.test(capability) ? { member, capability, record } : null;
}

// Turn the local record into a revocation-only tombstone synchronously, even
// offline. A later account can flush it, but cannot query or adopt the alias.
async function revoke(expected?: string) {
  const device = saved();
  // A delayed check only has authority over the installation it inspected.
  if (!device || (expected !== undefined && device.record !== expected)) return true;
  const tombstone = `:${device.capability}`;
  try {
    writeStrict(key, tombstone);
    if (!navigator.onLine) return false;
    const response = await fetch("/api/pulls/revoke", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      keepalive: true,
      // A stalled connection must leave revocation retryable, even while online.
      signal: AbortSignal.timeout(4000),
      headers: { "x-pull-revoke": device.capability },
    });
    if (!response.ok) return false;
    if (readStored(key) === tombstone) removeStored(key);
    return true;
  } catch {
    return false;
  }
}

function watchDevice(check: () => void) {
  const detach = [
    onLocal("online", check),
    onLocal("focus", check),
    onLocal("pageshow", check),
    onLocal(STORAGE_EVENTS.memberToken, check),
    onOtherTab([key, STORAGE_KEYS.memberToken], check),
  ];
  let active = true;
  if ("permissions" in navigator) {
    navigator.permissions
      .query({ name: "notifications" })
      .then((permission) => {
        if (!active) return;
        permission.addEventListener("change", check);
        detach.push(() => permission.removeEventListener("change", check));
      })
      .catch(() => undefined);
  }
  return () => {
    active = false;
    detach.forEach((fn) => fn());
  };
}

function cleanupDevice(member: string | null): Promise<boolean> {
  const device = saved();
  if (!device || (device.member && device.member === member && granted()))
    return Promise.resolve(true);
  return revoke(device.record);
}

export function usePullDeviceCleanup() {
  useEffect(() => {
    const check = () => cleanupDevice(owner());
    check();
    return watchDevice(check);
  }, []);
}

export function needsHomeScreen(userAgent: string, touchPoints: number, installed: boolean) {
  return (
    !installed &&
    (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1))
  );
}

async function subscriptionHash() {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg?.active || new URL(reg.active.scriptURL).pathname !== "/progressier.js") return null;
    if (!("pushManager" in reg)) return null;
    const sub = await reg.pushManager.getSubscription();
    if (!sub || (sub.expirationTime !== null && sub.expirationTime <= Date.now())) return null;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sub.endpoint));
    return hex(new Uint8Array(digest));
  } catch {
    // A previously supported browser can lose service worker or push access.
    return null;
  }
}

// The browser can replace an endpoint while the server is checking it.
// Never revoke a newer enrollment that won the race on this handset.
async function checkedBinding(
  record: string,
  subscription: string,
  active: () => boolean,
): Promise<Status> {
  const live = await subscriptionHash();
  if (readStored(key) !== record) return "unbound";
  if (active() && granted() && live === subscription) return "on";
  return (await revoke(record)) ? "unbound" : "revokeFailed";
}

async function statusFor(member: string | null): Promise<Status> {
  if (!member || owner() !== member) return "unavailable";
  if (!(await cleanupDevice(member))) return "revokeFailed";
  if (owner() !== member) return "unavailable";
  const current = saved();
  const sub = current ? await subscriptionHash() : null;
  if (current && !sub && !(await revoke(current.record))) return "revokeFailed";
  const result = await pullDevice({
    data: {
      action: "status",
      installation: current?.capability ?? noDigest,
      subscription: sub ?? noDigest,
    },
  });
  if (owner() !== member || result.status === "unavailable") return "unavailable";
  const help = deviceHelp();
  if (help) return help;
  if (result.status === "on" && current && sub) {
    return checkedBinding(`${member}:${current.capability}`, sub, () => owner() === member);
  }
  if (result.status === "error") return "error";
  return current ? "unbound" : "off";
}

function deviceHelp(): Status | null {
  const installed =
    window.matchMedia("(display-mode: standalone)").matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  if (needsHomeScreen(navigator.userAgent, navigator.maxTouchPoints, installed)) return "ios";
  if (
    !("Notification" in window) ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !window.isSecureContext ||
    !storageWorks()
  )
    return "unavailable";
  if (Notification.permission === "denied") return "denied";
  return null;
}

async function waitForSubscription() {
  // Permission can resolve before Progressier has finished registering.
  for (let attempt = 0; attempt < 12; attempt++) {
    if (!granted() || !navigator.onLine) return null;
    if (sdk()?.add) {
      const subscription = await subscriptionHash();
      if (subscription) return subscription;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 400));
  }
  return null;
}

async function attach(provider: SDK, id: string) {
  let timer: number | undefined;
  try {
    await Promise.race([
      provider.add({ id }),
      new Promise((_, reject) => {
        timer = window.setTimeout(() => reject(new Error("SDK unavailable")), 5000);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

async function enroll(member: string, active: () => boolean): Promise<Status> {
  // Keep the permission call in the original tap's user activation.
  const consent =
    Notification.permission === "default"
      ? await Notification.requestPermission()
      : Notification.permission;
  if (consent !== "granted") return consent === "denied" ? "denied" : "off";
  const subscription = await waitForSubscription();
  if (!subscription || !active()) return "unbound";
  const previous = saved();
  if (previous && !(await revoke(previous.record))) return "revokeFailed";
  if (saved()) return "unbound";
  if (!active()) return "unbound";
  const installation = hex(crypto.getRandomValues(new Uint8Array(32)));
  const record = `${member}:${installation}`;
  writeStrict(key, record);
  const valid = () => active() && granted() && readStored(key) === record;
  if (!valid()) return "error";
  const started = await pullDevice({ data: { action: "start", installation, subscription } });
  const provider = sdk();
  if (started.status !== "pending" || !valid() || !provider) return "unbound";
  await attach(provider, started.alias);
  if (!valid() || (await subscriptionHash()) !== subscription || !valid()) return "unbound";
  const confirmed = await pullDevice({ data: { action: "confirm", installation, subscription } });
  if (!valid()) return (await revoke(record)) ? "unbound" : "revokeFailed";
  return confirmed.status === "on" ? checkedBinding(record, subscription, active) : "unbound";
}

export function usePullDevice(member: string | null) {
  const online = useIsOnline();
  const qc = useQueryClient();
  const query = useMemberQuery<Status>({
    queryKey: pullDeviceKey(member),
    queryFn: () => statusFor(member),
    enabled: Boolean(member && online),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  const busy = useRef(false);
  const generation = useRef(0);
  useEffect(() => {
    const live = generation.current;
    const stop = watchDevice(async () => {
      if (!busy.current) await qc.invalidateQueries({ queryKey: pullDeviceKey(member) });
    });
    return () => {
      generation.current = live + 1;
      busy.current = false;
      stop();
    };
  }, [member, qc]);
  const status: Status = !online
    ? "offline"
    : query.isError
      ? "error"
      : query.isFetching
        ? "pending"
        : (query.data ?? "pending");
  async function change(enable: boolean) {
    if (!member || !online || !navigator.onLine || busy.current || owner() !== member) return;
    if (enable && ["unavailable", "pending", "ios", "revokeFailed"].includes(status)) return;
    const version = generation.current;
    const active = () => generation.current === version && owner() === member && navigator.onLine;
    const queryKey = pullDeviceKey(member);
    if (
      enable &&
      (query.isError || !("Notification" in window) || Notification.permission === "denied")
    ) {
      await query.refetch();
      return;
    }
    busy.current = true;
    // Begin cancelling the status read now, but preserve the user activation
    // until enroll has requested permission in this same tap.
    const cancellation = qc.cancelQueries({ queryKey });
    qc.setQueryData(queryKey, "pending");
    let answer: Status = "error";
    try {
      const operation = enable
        ? enroll(member, active)
        : revoke().then<Status>((ok) => (ok ? "off" : "revokeFailed"));
      [answer] = await Promise.all([operation, cancellation]);
    } catch {
      answer = enable ? "error" : "revokeFailed";
    } finally {
      if (generation.current === version) {
        busy.current = false;
        if (owner() === member) qc.setQueryData(queryKey, answer);
      }
    }
  }
  return {
    status,
    enable: () => {
      change(true);
    },
    disable: () => {
      change(false);
    },
  };
}
