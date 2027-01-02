import { createServerFn } from "@tanstack/react-start";
import { communityInput } from "./community";
import { noStore } from "./no-store.server";
import { requireMemberSession } from "./require-auth.server";
import { runCommunityRequest } from "./community.server";

export const communityRequest = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const parsed = communityInput.safeParse(input);
    // Never echo rejected fields into server-function error logs.
    if (!parsed.success) throw new Error("Invalid community request");
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const session = await requireMemberSession();
    noStore();
    return runCommunityRequest(session, data);
  });

// Keep the frequent entry-point read separate from the command dispatcher.
// A caller cannot submit a mutation through a get* operation.
export const getCommunitySummary = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const parsed = communityInput.safeParse(input);
    if (!parsed.success || parsed.data.action !== "summary")
      throw new Error("Invalid community request");
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const session = await requireMemberSession();
    noStore();
    return runCommunityRequest(session, data);
  });
