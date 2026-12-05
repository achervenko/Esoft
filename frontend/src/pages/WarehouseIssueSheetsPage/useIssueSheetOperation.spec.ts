import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApiRequestError } from "../../shared/api/api-error";
import { issueSheetsApi } from "../../shared/api/warehouse-issue-sheets-api";
import { useIssueSheetOperation } from "./useIssueSheetOperation";

const pick = {
  kind: "pick",
  lineId: "2",
  input: { itemId: "3", fromLocationId: "4", quantity: "5" },
} as const;

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it("replays the persisted pick after remount and blocks a changed request", async () => {
  const send = vi
    .spyOn(issueSheetsApi, "pick")
    .mockRejectedValueOnce(new TypeError("Network error"))
    .mockResolvedValueOnce({ operationId: "10" });
  const first = renderHook(() => useIssueSheetOperation("1", "actor"));
  await act(async () => {
    await expect(first.result.current.run(pick)).rejects.toThrow(
      "Network error",
    );
  });
  first.unmount();
  const other = renderHook(() => useIssueSheetOperation("1", "another-actor"));
  expect(other.result.current.recovering).toBe(false);
  const restored = renderHook(() => useIssueSheetOperation("1", "actor"));
  expect(restored.result.current.recovering).toBe(true);
  await act(async () => {
    expect(
      await restored.result.current.run({
        ...pick,
        input: { ...pick.input, quantity: "6" },
      }),
    ).toBe(false);
  });
  expect(send).toHaveBeenCalledTimes(1);
  await act(async () => {
    expect(await restored.result.current.run()).toBe(true);
  });
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  expect(restored.result.current.recovering).toBe(false);
  expect(sessionStorage.length).toBe(0);
});

it("replays a return independently of the conflict dialog and clears a definitive refusal", async () => {
  const send = vi
    .spyOn(issueSheetsApi, "returnToShelf")
    .mockRejectedValueOnce(new ApiRequestError("Gateway error", 502))
    .mockRejectedValueOnce(new ApiRequestError("Revision changed", 409));
  const prepare = vi.fn().mockResolvedValue(undefined);
  const { result } = renderHook(() => useIssueSheetOperation("1", "actor"));
  await act(async () => {
    await expect(
      result.current.run(
        {
          kind: "returnToShelf",
          lineId: "2",
          input: {
            toLocationId: "4",
            allocations: [{ allocationId: "8", quantity: "2" }],
            revision: "old",
          },
        },
        prepare,
      ),
    ).rejects.toThrow("Gateway error");
  });
  expect(result.current.recovering).toBe(true);
  await act(async () => {
    await expect(result.current.run()).rejects.toThrow("Revision changed");
  });
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  expect(result.current.recovering).toBe(false);
  expect(sessionStorage.length).toBe(0);
});
