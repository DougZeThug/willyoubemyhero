// The same without a router, for screens tested with the router's own pieces stubbed.
//
//   vi.mock("@/hooks/use-back-step", () => import("@/test/back-step"));
//
// The real hook is held to its place in the history by use-back-step.test.tsx.
import { useState } from "react";
import type { useBackStep as real } from "@/hooks/use-back-step";

export function useBackStep(
  _step: Parameters<typeof real>[0],
  onBack: () => void,
): ReturnType<typeof real> {
  const [up, setUp] = useState(false);
  return {
    up,
    take: () => setUp(true),
    back: () => {
      setUp(false);
      onBack();
    },
  };
}
