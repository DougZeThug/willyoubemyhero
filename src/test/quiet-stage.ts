// The quiet stage without a router, for screens tested with the router's own pieces stubbed.
//
//   vi.mock("@/hooks/use-quiet-stage", () => import("@/test/quiet-stage"));
//
// The real hook keeps its place in the history, and use-quiet-stage.test.tsx holds it to that
// with a real router under it. A screen only needs a card to come up and go away.
import { useState } from "react";
import type { useQuietStage as real } from "@/hooks/use-quiet-stage";

export function useQuietStage(): ReturnType<typeof real> {
  const [open, setOpen] = useState<ReturnType<typeof real>["open"]>(null);
  const [details, setDetails] = useState(false);
  const close = () => {
    setDetails(false);
    setOpen(null);
  };
  return {
    open,
    details,
    show: (ids, id, line) => setOpen({ ids, id, showcase: false, line }),
    present: () => setOpen({ ids: [], id: "", showcase: true }),
    lineUp: (ids) => setOpen({ ids, id: ids[0]!, showcase: false, still: true }),
    step: (id) => setOpen((now) => now && { ...now, id }),
    close,
    openDetails: () => setDetails(true),
    closeDetails: () => setDetails(false),
    leave: close,
  };
}
