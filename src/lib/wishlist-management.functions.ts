import { createServerFn } from "@tanstack/react-start";
import { runManagement } from "./wishlist-management.server";
import { managementCommand, managementState, managementResult } from "./wishlist-management";

export const getWishlistManagement = createServerFn({ method: "POST" }).handler(async () => {
  const result = await runManagement({ action: "read" });
  if (result === null) return null;
  const settings = managementState.safeParse(result);
  if (!settings.success) throw new Error("Could not read feature settings");
  return settings.data;
});

export const updateWishlistManagement = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const command = managementCommand.safeParse(input);
    if (!command.success) throw new Error("Invalid settings change");
    return command.data;
  })
  .handler(async ({ data }) => {
    const result = managementResult.safeParse(await runManagement(data));
    if (!result.success) throw new Error("Could not confirm settings");
    return result.data;
  });
