import { useQuery, type SkipToken } from "@tanstack/react-query";

/**
 * A read behind the member guard.
 *
 * Never retried: a token that expired mid-party should surface the claim prompt
 * (or the local collection) straight away, not retry three times behind a
 * spinner against a handler that will keep refusing. `enabled` is required so
 * a phone changing hands never paints the previous person's answer.
 */
export function useMemberQuery<T>(options: {
  queryKey: readonly unknown[];
  queryFn: (() => Promise<T>) | SkipToken;
  enabled: boolean;
  staleTime: number;
  /** Private short-lived reads can drop their answer when the last observer leaves. */
  gcTime?: number;
  refetchOnWindowFocus?: "always";
  refetchOnReconnect?: "always";
  /** What to make of the answer when it is drawn, which may be a while after it came. */
  select?: (answer: T) => T;
}) {
  return useQuery({ ...options, retry: false });
}
