import { beforeEach, describe, it, expect, vi } from "vitest";
import { callServerFn, memberHeaders, guestHeaders } from "@/test/server-fn";
import { createSupabaseMock } from "@/test/supabase-mock";
import { signGuestToken, signMemberToken } from "./session.server";
import { communityRequest, getCommunitySummary } from "./community.functions";
import type { CommunityInput } from "./community";

let db = createSupabaseMock();
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return db.client;
  },
}));
const key = "00000000-0000-4000-8000-000000000001";
const viewer = "00000000-0000-4000-8000-000000000002";
const issued = Date.now();
const headers = memberHeaders(signMemberToken(viewer, issued).token);
const day = "2027-01-01";
const request = (data: unknown, h: Record<string, string> = headers) =>
  callServerFn(communityRequest, { data, headers: h });
const story = {
  key,
  day,
  kind: "mythic",
  headline: "Ryan Pham pulled a Mythic.",
  mine: false,
  reaction: { choice: "sign", cheer: 0, frame: 0, sign: 1, version: 1 },
};
beforeEach(() => {
  db = createSupabaseMock();
});

describe("member-only community", () => {
  const actions: CommunityInput[] = [
    { action: "list" },
    { action: "summary" },
    { action: "preview", day },
    { action: "post", token: key },
    { action: "remove", key },
    { action: "sharing" },
    { action: "withdraw" },
    { action: "save", version: 0, value: true },
    { action: "react", key, version: 0, choice: "sign" },
  ];
  it.each(actions)("verifies the session and origin for $action", async (data) => {
    for (const h of [
      {},
      guestHeaders(signGuestToken(key).token),
      { ...headers, origin: "https://other.example" },
    ]) {
      await expect(request(data, h)).rejects.toThrow();
      if (data.action === "summary")
        await expect(callServerFn(getCommunitySummary, { data, headers: h })).rejects.toThrow();
    }
    expect(db.client.rpc).not.toHaveBeenCalled();
  });
  it("will not dispatch a write or accept an actor through the summary read", async () => {
    for (const data of [{ action: "withdraw" }, { action: "summary", participantId: viewer }]) {
      await expect(callServerFn(getCommunitySummary, { data, headers })).rejects.toThrow(
        "Invalid community request",
      );
    }
    expect(db.client.rpc).not.toHaveBeenCalled();
    db = createSupabaseMock({ "rpc.community_request": { data: null } });
    await expect(
      callServerFn(getCommunitySummary, { data: { action: "summary" }, headers }),
    ).resolves.toBeNull();
    expect(db.rpcCalls("community_request")).toHaveLength(1);
  });
  it("rejects forged evidence, unbounded cursors and unknown choices", async () => {
    for (const data of [
      { action: "list", cursor: "1".repeat(500) },
      { action: "preview", day, card: key },
      { action: "post", token: key, headline: "spoiler" },
      { action: "react", key, choice: "no", version: 0 },
      { action: "save", value: true, version: -1 },
      { action: "summary", participantId: viewer },
    ]) {
      await expect(request(data)).rejects.toThrow("Invalid community request");
    }
    expect(db.client.rpc).not.toHaveBeenCalled();
  });
  it("takes identity and issuance from the signed pass and strips extra nested fields", async () => {
    const input = { action: "react", key, choice: "sign", version: 0 };
    db = createSupabaseMock({
      "rpc.community_request": {
        data: {
          ...story,
          actor: viewer,
          art: "private",
          reaction: { ...story.reaction, reactors: [key] },
        },
      },
    });
    expect(await request(input)).toEqual(story);
    expect(db.rpcCalls("community_request")).toEqual([
      { _me: viewer, _issued: new Date(issued).toISOString(), _account: null, _request: input },
    ]);
  });
  it("cannot turn outages or malformed pages into a quiet week", async () => {
    db = createSupabaseMock({
      "rpc.community_request": [
        { error: new Error("private") },
        { data: { today: day, stories: [story] } },
        { data: null },
      ],
    });
    for (let i = 0; i < 2; i++)
      await expect(request({ action: "list" })).rejects.toThrow(/^Community unavailable$/);
    expect(await request({ action: "list" })).toBeNull();
  });
});
