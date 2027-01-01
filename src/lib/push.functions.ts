import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { noStore } from "./no-store.server";
import { requireMemberSession } from "./require-auth.server";

const digest = z.string().regex(/^[0-9a-f]{64}$/);

export const pullDevice = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        action: z.enum(["status", "start", "confirm"]),
        installation: digest,
        subscription: digest,
      })
      .strict()
      .parse(data),
  )
  .handler(async ({ data }) => {
    const member = await requireMemberSession();
    noStore();
    const { manageDevice, pullOrigin } = await import("./push.server");
    if (new URL(getRequest().url).origin !== pullOrigin) return { status: "unavailable" as const };
    return manageDevice(member, data);
  });
