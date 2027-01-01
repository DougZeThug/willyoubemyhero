import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { asRole, closeDb, IDS, seedEvent, sql } from "./helpers";

beforeEach(seedEvent);
afterAll(closeDb);

describe("retired player profiles", () => {
  it.each(["anon", "authenticated"] as const)(
    "hides retired rows from %s and keeps the active roster readable",
    async (role) => {
      await sql("UPDATE public.participants SET active = false WHERE id = $1", [IDS.outsider]);
      const rows = await asRole<{ id: string }>(
        role,
        "SELECT id FROM public.participants ORDER BY id",
      );
      expect(rows.map((r) => r.id)).toEqual([IDS.alice, IDS.bob, IDS.carol]);
      const retired = await asRole(role, "SELECT * FROM public.participants WHERE id = $1", [
        IDS.outsider,
      ]);
      expect(retired).toEqual([]);
    },
  );
  it("keeps protected service reads available for recovery", async () => {
    await sql("UPDATE public.participants SET active = false WHERE id = $1", [IDS.outsider]);
    expect(
      await asRole<{ id: string }>(
        "service_role",
        "SELECT id FROM public.participants WHERE id = $1",
        [IDS.outsider],
      ),
    ).toEqual([{ id: IDS.outsider }]);
  });
});
