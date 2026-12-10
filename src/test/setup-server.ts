// Make `createServerFn` callable under Vitest, which skips the babel transform the runtime needs.
// Ours stays real: the inputValidator runs, and the handler runs against `callServerFn`'s real
// headers.
import { vi } from "vitest";

function testCreateServerFn() {
  let validator: ((data: unknown) => unknown) | undefined;

  const builder = {
    middleware: () => builder,
    validator: (v: (data: unknown) => unknown) => {
      validator = v;
      return builder;
    },
    inputValidator: (v: (data: unknown) => unknown) => {
      validator = v;
      return builder;
    },
    handler:
      (fn: (ctx: { data: unknown; context: Record<string, unknown> }) => unknown) =>
      async (opts?: { data?: unknown; context?: Record<string, unknown> }) => {
        const data = validator ? validator(opts?.data) : opts?.data;
        // No middleware runs here, so tests pass its context via callServerFn's `context`.
        return fn({ data, context: opts?.context ?? {} });
      },
  };

  return builder;
}

vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, createServerFn: testCreateServerFn };
});
