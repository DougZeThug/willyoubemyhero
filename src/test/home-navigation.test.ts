import { isRedirect } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { Route } from "@/routes/index";

describe("homepage navigation", () => {
  it("redirects to the Vault before rendering instead of waiting for hydration", () => {
    // No context is needed for this unconditional redirect, including on SSR.
    const beforeLoad = Route.options.beforeLoad as () => void;
    expect(beforeLoad).toBeTypeOf("function");
    expect.assertions(5);
    try {
      beforeLoad();
    } catch (result) {
      expect(isRedirect(result)).toBe(true);
      if (!isRedirect(result)) throw result;
      expect(result.status).toBe(307);
      expect(result.options.to).toBe("/players");
      expect(result.options.replace).toBe(true);
    }
  });
});
