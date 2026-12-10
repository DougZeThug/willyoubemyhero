// Make `createServerFn` callable under Vitest, which skips the runtime's babel transform. Ours
// stays real: the validator runs, and the handler sees `callServerFn`'s real headers.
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
        // Awaited as the runtime does, so an async validator behaves the same here.
        const data = validator ? await validator(opts?.data) : opts?.data;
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
