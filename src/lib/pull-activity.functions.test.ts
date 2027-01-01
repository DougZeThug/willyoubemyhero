import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminHeaders, callServerFn, guestHeaders, memberHeaders } from "@/test/server-fn";
import { createSupabaseMock } from "@/test/supabase-mock";
import { signAdminToken, signGuestToken, signMemberToken } from "./session.server";
import type { PullHistory } from "./pull-activity";
import {
  acknowledgePulls,
  getPullHistory,
  getPullMoment,
  getPullSubjects,
  getPullSummary,
  savePullPreference,
  savePullSubjects,
  takePullInvitation,
} from "./pull-activity.functions";

let mock = createSupabaseMock();
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const me = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const card = "00000000-0000-4000-8000-000000000003";
const key = "00000000-0000-4000-8000-000000000004";
const day = "2027-01-01";
const headers = memberHeaders(signMemberToken(me).token);
const admin = adminHeaders(signAdminToken(other).token);
const links = { cardId: card, ids: [me, me], expected: [], approved: true };
const page = {
  since: day,
  today: day,
  total: 1,
  collectors: 1,
  holders: 2,
  week: 1,
  next: null,
  best: { id: card, tier: "epic" },
  moments: [
    {
      key,
      day,
      name: null,
      count: 1,
      seen: false,
      cards: [{ kind: "secret", id: card }],
      collectorId: other,
      openedAt: "private",
    },
  ],
};

beforeEach(() => {
  mock = createSupabaseMock({ "events.select": { data: { id: other } } });
});

describe("private pull server functions", () => {
  it.each([
    [getPullHistory, {}],
    [getPullMoment, { key }],
    [getPullSummary, undefined],
    [acknowledgePulls, { keys: [key] }],
    [takePullInvitation, undefined],
    [savePullPreference, { key: "showName", value: true }],
  ] as const)("requires a verified member for %o", async (fn, data) => {
    for (const unauthorised of [{}, admin, guestHeaders(signGuestToken(other).token)]) {
      await expect(callServerFn(fn, { headers: unauthorised, data })).rejects.toThrow();
    }
    expect(mock.client.rpc).not.toHaveBeenCalled();
  });

  it("rejects unbounded receipts, forged subjects and raw card inputs", async () => {
    for (const data of [
      { participantId: other },
      { cursor: "not-a-receipt" },
      { secretId: card },
    ]) {
      await expect(callServerFn(getPullHistory, { headers, data })).rejects.toThrow();
    }
    await expect(
      callServerFn(acknowledgePulls, { headers, data: { keys: Array(31).fill(key) } }),
    ).rejects.toThrow();
    await expect(
      callServerFn(getPullMoment, { headers, data: { key, cardId: card } }),
    ).rejects.toThrow();
    expect(mock.client.rpc).not.toHaveBeenCalled();
  });

  it("rechecks owned cards before disclosing their names, withholding ids, tiers and metadata after a sale", async () => {
    const held = { data: [{ secret_card_id: card }] };
    mock = createSupabaseMock({
      "rpc.pull_history": { data: page },
      "secret_card_pulls.select": [held, held, { data: [] }],
      "secret_cards.select": {
        data: [
          { id: card, name: "Picture day", art_path: "private.webp", collection: "not-disclosed" },
        ],
      },
    });
    const owned = await callServerFn<PullHistory>(getPullHistory, { headers, data: {} });
    expect(owned.highest).toBe("epic");
    expect(owned.moments[0].cards).toEqual([{ kind: "secret", id: card, name: "Picture day" }]);
    expect(JSON.stringify(owned)).not.toMatch(/private|not-disclosed|collectorId|openedAt/);
    const after = await callServerFn(getPullMoment, { headers, data: { key } });
    expect(after).toEqual({ key, name: null, day, count: 1, seen: false, cards: [] });
    expect(mock.rpcCalls("pull_history")).toEqual([
      { _me: me, _one: null, _cursor: null, _head: null },
      { _me: me, _one: key, _cursor: null, _head: null },
    ]);
    expect(mock.callsFor("secret_cards", "select")).toHaveLength(1);
  });

  it("strips the hidden best card and cannot turn a failed check into empty history", async () => {
    mock = createSupabaseMock({
      "rpc.pull_history": { data: page },
      "secret_card_pulls.select": [{ data: [] }, { error: new Error("read failed") }],
    });
    const hidden = await callServerFn<PullHistory>(getPullHistory, { headers, data: {} });
    expect(hidden.highest).toBeNull();
    expect(JSON.stringify(hidden)).not.toContain(card);
    expect(mock.callsFor("secret_cards", "select")).toEqual([]);
    await expect(callServerFn(getPullHistory, { headers, data: {} })).rejects.toThrow();
    expect(mock.rpcCalls("pull_change")).toEqual([]);
  });

  it("keeps a failed summary distinct from disabled tracking", async () => {
    mock = createSupabaseMock({
      "rpc.pull_summary": [{ data: null }, { error: new Error("private") }, { data: {} }],
    });
    expect(await callServerFn(getPullSummary, { headers })).toBeNull();
    await expect(callServerFn(getPullSummary, { headers })).rejects.toThrow("Could not read");
    await expect(callServerFn(getPullSummary, { headers })).rejects.toThrow("Could not read");
  });

  it("guards the report and edits with the current league PIN, requiring affirmative verification", async () => {
    await expect(callServerFn(getPullSubjects, { headers })).rejects.toThrow(/Admin PIN/);
    await expect(callServerFn(savePullSubjects, { headers, data: links })).rejects.toThrow(
      /Admin PIN/,
    );
    await expect(
      callServerFn(savePullSubjects, { headers: admin, data: { ...links, approved: false } }),
    ).rejects.toThrow();
    mock = createSupabaseMock({
      "events.select": { data: { id: other } },
      "rpc.pull_link": { data: true },
    });
    await callServerFn(savePullSubjects, { headers: admin, data: links });
    expect(mock.rpcCalls("pull_link")).toEqual([
      { _card: card, _expected: [], _ids: [me], _approved: true },
    ]);
  });
});
