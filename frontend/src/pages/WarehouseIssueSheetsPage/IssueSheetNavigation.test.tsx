import { activeSheet, mountActiveSheet } from "./issue-sheet-test-fixture";
import { act, fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { issueSheetsApi } from "../../shared/api/warehouse-issue-sheets-api";

it("keeps the selected row when reordered and opens the nearest row after removal", async () => {
  const rows = ["Первая", "Вторая", "Третья"].map((sourceName, index) => ({
    id: String(index + 1),
    itemId: null,
    matchingStatus: "UNMATCHED" as const,
    kitLineId: null,
    sourceAssembly: null,
    sourceName,
    sourceArticle: null,
    unitSnapshot: "шт",
    requiredQuantity: "1",
    pickedQuantity: "0",
    issuedQuantity: "0",
    remainingToPick: "1",
    error: null,
    orderError: null,
  }));
  await mountActiveSheet(activeSheet, rows);
  fireEvent.click(screen.getByRole("button", { name: "Далее" }));
  expect(screen.getByText("Вторая")).toBeInTheDocument();
  vi.mocked(issueSheetsApi.get).mockResolvedValue({
    ...activeSheet,
    sourceHash: "first",
  });
  vi.mocked(issueSheetsApi.lines).mockResolvedValue([
    rows[0],
    rows[2],
    rows[1],
  ]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(screen.getByText("Вторая")).toBeInTheDocument();
  expect(screen.getByText("3 / 3")).toBeInTheDocument();
  vi.mocked(issueSheetsApi.get).mockResolvedValue({
    ...activeSheet,
    sourceHash: "second",
  });
  vi.mocked(issueSheetsApi.lines).mockResolvedValue([rows[0], rows[2]]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(screen.getByText("Третья")).toBeInTheDocument();
  expect(screen.getByText("2 / 2")).toBeInTheDocument();
  expect(screen.queryByText("В листе сборки нет позиций.")).toBeNull();
});
