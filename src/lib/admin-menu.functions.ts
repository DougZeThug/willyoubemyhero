import { createServerFn } from "@tanstack/react-start";
import { canOpenAdmin } from "./admin-menu.server";

export const getAdminMenuAccess = createServerFn({ method: "POST" }).handler(async () =>
  canOpenAdmin(),
);
