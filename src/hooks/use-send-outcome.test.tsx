import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useSendOutcome } from "./use-send-outcome";

it("keeps an unanswered key on a Trade revisit but never across a replacement session", () => {
  const session = { participantId: "synthetic", expiresAt: 1, token: "local", name: null };
  const receipt = { scope: "audience", key: "send-key" };
  const initial = renderHook(() => useSendOutcome(session));
  act(() => initial.result.current[1](receipt));
  initial.unmount();
  const replacement = renderHook(() => useSendOutcome({ ...session, token: "replacement" }));
  expect(replacement.result.current[0]).toBeFalsy();
  const revisit = renderHook(() => useSendOutcome(session));
  expect(revisit.result.current[0]).toEqual(receipt);
  act(() => revisit.result.current[1](null));
  expect(revisit.result.current[0]).toBeFalsy();
});

it("consumes status once without clearing a newer attempt", () => {
  const session = { participantId: "synthetic", expiresAt: 1, token: "local", name: null };
  const { result } = renderHook(() => useSendOutcome(session));
  const [, remember, resolve] = result.current;
  const original = { scope: "session", key: "first" };
  const retry = { ...original, key: "retry" };
  act(() => {
    remember(original);
    expect(resolve({ ...original, scope: "other" })).toBe(false);
    expect(resolve(original)).toBe(true);
    expect(resolve(original)).toBe(false);
    remember(retry);
    expect(resolve(original)).toBe(false);
  });
  expect(result.current[0]).toEqual(retry);
});
