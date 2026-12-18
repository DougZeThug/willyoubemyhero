// Ceremonies for sets closed elsewhere: none for a new device's old sets, one for last night's, and
// none for a set the pack or trade screen already celebrated.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createQueryWrapper } from "@/test/query";
import type { CollectionTrophy } from "@/lib/collection-trophies";

const serverFnMock = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: () => serverFnMock,
}));

const memberSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/member-token", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/member-token")>()),
  useMemberSession: () => memberSession(),
}));

// Mocked so a test can hold the "who is this?" window open on purpose rather than racing a mount
// effect.
const packIdentity = vi.hoisted(() => vi.fn());
vi.mock("@/lib/device-id", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/device-id")>()),
  usePackIdentity: () => packIdentity(),
}));

// jsdom has no websocket and the suite must never reach Supabase. The channel is
// a shell: the watcher's correctness lives in the diff, not in the event.
vi.mock("@/integrations/supabase/client", () => {
  const channel: Record<string, unknown> = {
    on: () => channel,
    subscribe: () => channel,
  };
  return { supabase: { channel: () => channel, removeChannel: () => {} } };
});

import { useCollectionTrophyWatcher } from "./use-collection-trophies";
import {
  carryTrophySeen,
  markTrophiesCelebrated,
  setTrophySeen,
  trophyKey,
} from "@/lib/trophy-seen";

const ME = "p-me";
const THEM = "p-them";

const trophy = (participantId: string, collection: string): CollectionTrophy => ({
  participantId,
  collection,
  label: collection === "pets" ? "Pets" : "WAGs",
  size: 9,
  completedOn: "2026-08-24",
  via: "grant",
});

function watch(trophies: CollectionTrophy[]) {
  serverFnMock.mockResolvedValue({ trophies });
  const { wrapper } = createQueryWrapper();
  return renderHook(() => useCollectionTrophyWatcher(), { wrapper });
}

const seen = () => window.localStorage.getItem("wwbh:trophy-seen");
const primed = () => waitFor(() => expect(seen()).toContain('"primed":true'));

function asMember(participantId: string) {
  memberSession.mockReturnValue({ participantId });
  packIdentity.mockReturnValue(`m:${participantId}`);
}

function asGuest(identity: string | null) {
  memberSession.mockReturnValue(null);
  packIdentity.mockReturnValue(identity);
}

beforeEach(() => {
  serverFnMock.mockReset();
  asMember(ME);
  // Module value first: setTrophySeen writes through, so clearing storage first leaves the reset in
  // it.
  setTrophySeen({ primed: false, ids: [] });
  window.localStorage.clear();
});

describe("useCollectionTrophyWatcher", () => {
  it("says nothing on a device that has never been here", async () => {
    // The ceremony storm: a new install with four finished sets gets four takeovers.
    const { result } = watch([trophy(ME, "pets"), trophy(ME, "wags")]);
    await waitFor(() => expect(serverFnMock).toHaveBeenCalled());
    await waitFor(() => expect(seen()).not.toBeNull());
    expect(result.current.queue).toEqual([]);
  });

  it("fires for a set that arrived since this device last looked", async () => {
    // The grant case: it ran on the commissioner's phone, so the recipient's screen saw nothing.
    setTrophySeen({ primed: true, ids: [trophyKey(ME, "pets")] });
    const { result } = watch([trophy(ME, "pets"), trophy(ME, "wags")]);
    await waitFor(() => expect(result.current.queue).toHaveLength(1));
    expect(result.current.queue[0]).toMatchObject({ collection: "wags" });
  });

  it("does not replay one the pack screen already celebrated", async () => {
    // Both paths write to the same seen-set, which is what stops the response-
    // driven ceremony and this one landing on top of each other.
    markTrophiesCelebrated([trophyKey(ME, "pets")]);
    const { result } = watch([trophy(ME, "pets")]);
    await waitFor(() => expect(serverFnMock).toHaveBeenCalled());
    expect(result.current.queue).toEqual([]);
  });

  it("leaves somebody else's finished set alone", async () => {
    setTrophySeen({ primed: true, ids: [] });
    const { result } = watch([trophy(THEM, "pets")]);
    await waitFor(() => expect(serverFnMock).toHaveBeenCalled());
    expect(result.current.queue).toEqual([]);
  });

  it("waits for the device to hydrate before deciding anything", async () => {
    // The list lands before the session hydrates; priming then would mark nothing seen and fire
    // everything.
    asGuest(null);
    const { result } = watch([trophy(ME, "pets")]);
    await waitFor(() => expect(serverFnMock).toHaveBeenCalled());
    expect(result.current.queue).toEqual([]);
    expect(seen()).toBeNull();
  });

  it("primes a guest silently, so the set they finish is still celebrated", async () => {
    // Guests never primed, so the claim became the first priming pass and swallowed the ceremony.
    asGuest("d:device-1");
    const guest = watch([]);
    await primed();
    expect(guest.result.current.queue).toEqual([]);
    guest.unmount();

    // They claim: the token lands, and the trophy banked by the claim is new to
    // a device that has already been through its priming pass.
    asMember(ME);
    const member = watch([trophy(ME, "pets")]);
    await waitFor(() => expect(member.result.current.queue).toHaveLength(1));
    expect(member.result.current.queue[0]).toMatchObject({ collection: "pets" });
  });

  it("absorbs the existing shelf on a mid-session claim but celebrates newly banked trophies", async () => {
    asGuest("d:device-1");
    serverFnMock.mockResolvedValue({ trophies: [trophy(ME, "pets")] });
    const { wrapper, client } = createQueryWrapper();
    const { result, rerender } = renderHook(() => useCollectionTrophyWatcher(), { wrapper });
    await primed();

    act(() => {
      asMember(ME);
      client.setQueryData(["collection-trophies"], {
        trophies: [trophy(ME, "pets"), trophy(ME, "wags")],
      });
      rerender();
    });
    await waitFor(() => expect(result.current.queue.map((t) => t.collection)).toEqual(["wags"]));
    expect(seen()).not.toBeNull();
    expect(JSON.parse(seen() ?? "{}").ids).toEqual(
      expect.arrayContaining([trophyKey(ME, "pets"), trophyKey(ME, "wags")]),
    );
  });

  it("still celebrates a claim-banked trophy whose refetch lands before the token does", async () => {
    // The claim's INSERT nudges a refetch while becomeMember is still awaiting
    // local work, so the new row settles under the guest. It is not history.
    asGuest("d:device-1");
    serverFnMock.mockResolvedValue({ trophies: [trophy(ME, "pets")] });
    const { wrapper, client } = createQueryWrapper();
    const { result, rerender } = renderHook(() => useCollectionTrophyWatcher(), { wrapper });
    await primed();

    act(() => {
      client.setQueryData(["collection-trophies"], {
        trophies: [trophy(ME, "pets"), trophy(ME, "wags")],
      });
      rerender();
    });
    act(() => {
      asMember(ME);
      rerender();
    });
    await waitFor(() => expect(result.current.queue.map((t) => t.collection)).toEqual(["wags"]));
  });

  it("absorbs another member's existing shelf when the participant changes", async () => {
    setTrophySeen({ primed: true, ids: [trophyKey(ME, "pets")] });
    const { result, rerender } = watch([trophy(ME, "pets"), trophy(THEM, "wags")]);
    await waitFor(() => expect(serverFnMock).toHaveBeenCalled());
    await waitFor(() => expect(result.current.queue).toEqual([]));
    act(() => {
      asMember(THEM);
      rerender();
    });
    await waitFor(() => expect(seen()).toContain(trophyKey(THEM, "wags")));
    expect(result.current.queue).toEqual([]);
  });

  it("does not replay a set the guest already celebrated before claiming", async () => {
    // carryTrophySeen moves the guest's seen key at claim. `wags` must arrive, proving the watcher
    // saw the data; a broken carry would show `pets` too.
    const DEVICE = "d:device-1";
    asGuest(DEVICE);
    const guest = watch([]);
    await primed();
    // The pack screen's own ceremony, keyed on the guest's pack identity.
    markTrophiesCelebrated([trophyKey(DEVICE, "pets")]);
    guest.unmount();

    // They claim. Both trophies land under the participant; only one of them has
    // already had its ceremony.
    carryTrophySeen(DEVICE, ME);
    asMember(ME);
    const member = watch([trophy(ME, "pets"), trophy(ME, "wags")]);
    await waitFor(() => expect(member.result.current.queue).toHaveLength(1));
    expect(member.result.current.queue[0]).toMatchObject({ collection: "wags" });
  });

  it("queues both sets a single trade can close, then drops the one on screen and moves on", async () => {
    setTrophySeen({ primed: true, ids: [] });
    const { result } = watch([trophy(ME, "pets"), trophy(ME, "wags")]);
    await waitFor(() => expect(result.current.queue).toHaveLength(2));
    result.current.shift();
    await waitFor(() => expect(result.current.queue).toHaveLength(1));
    expect(result.current.queue[0]).toMatchObject({ collection: "wags" });
  });

  it("marks a trophy celebrated before it is dismissed, not after", async () => {
    // A navigation mid-ceremony unmounts the host. Claimed on the way out, the
    // trophy would come back on every refetch for the rest of the season.
    setTrophySeen({ primed: true, ids: [] });
    const { result } = watch([trophy(ME, "pets")]);
    await waitFor(() => expect(result.current.queue).toHaveLength(1));
    expect(JSON.parse(seen() ?? "{}").ids).toEqual([trophyKey(ME, "pets")]);
  });
});
