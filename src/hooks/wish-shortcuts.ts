import type { Wishes } from "./use-wishlist";
import type { WishInput, WishOutput } from "@/lib/wishlist";

type Target = Extract<WishInput, { action: "shortcuts" }>["targets"][number];
type Response = WishOutput["shortcuts"][number];
type Entry = {
  target: Target;
  signal: AbortSignal;
  resolve: (result: Response) => void;
  reject: (error: unknown) => void;
};
const pending = new Map<string, Entry[]>();

async function flush(key: string, scope: string, request: Wishes["request"]) {
  const batch = pending.get(key) ?? [];
  pending.delete(key);
  const live = batch.filter((row) => !row.signal.aborted);
  for (const row of batch) if (row.signal.aborted) row.resolve(null);
  for (let i = 0; i < live.length; i += 24) {
    const rows = live.slice(i, i + 24);
    try {
      const answers = await request({
        action: "shortcuts",
        scope,
        targets: rows.map((row) => row.target),
      });
      rows.forEach((row, index) =>
        row.resolve(row.signal.aborted ? null : (answers?.[index] ?? null)),
      );
    } catch (error) {
      rows.forEach((row) => row.reject(error));
    }
  }
}

// Collect controls from the same render and private session. Never cache
// action handles here or allow one unmounted control to cancel its siblings.
export function shortcut(
  wishes: Pick<Wishes, "id" | "request">,
  scope: string,
  target: Target,
  signal: AbortSignal,
) {
  const key = String(wishes.id) + ":" + scope;
  return new Promise<Response>((resolve, reject) => {
    const rows = pending.get(key) ?? [];
    if (!rows.length) {
      pending.set(key, rows);
      setTimeout(() => flush(key, scope, wishes.request), 0);
    }
    rows.push({ target, signal, resolve, reject });
  });
}
