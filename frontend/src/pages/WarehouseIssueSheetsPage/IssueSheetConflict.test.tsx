import {
  activeSheet,
  mountActiveSheet,
  permissions,
} from "./issue-sheet-test-fixture";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ApiRequestError } from "../../shared/api/api-error";
import { issueSheetsApi } from "../../shared/api/warehouse-issue-sheets-api";
import { WarehouseIssueSheetsPage } from "./WarehouseIssueSheetsPage";

it("returns to the list when another storekeeper owns the conflict", async () => {
  vi.mocked(issueSheetsApi.get).mockRejectedValue(
    new ApiRequestError(
      "Лист занят",
      409,
      "WAREHOUSE_ISSUE_SHEET_CONFLICT_BUSY",
    ),
  );
  render(
    <WarehouseIssueSheetsPage userPermissions={permissions} sheetId="1" />,
  );
  await waitFor(() =>
    expect(window.location.hash).toBe(
      "#/warehouse/issue-sheets?conflictBusy=1",
    ),
  );
});

it("leaves an already open sheet when another storekeeper starts resolving it", async () => {
  await mountActiveSheet(activeSheet);
  expect(screen.getByRole("heading", { name: "ЛС-177" })).toBeInTheDocument();
  vi.mocked(issueSheetsApi.get).mockRejectedValue(
    new ApiRequestError(
      "Лист занят",
      409,
      "WAREHOUSE_ISSUE_SHEET_CONFLICT_BUSY",
    ),
  );
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  expect(window.location.hash).toBe("#/warehouse/issue-sheets?conflictBusy=1");
});

it("keeps the conflict dialog for a repeat and closes it for a new revision", async () => {
  const sheet = {
    ...activeSheet,
    hasSourceConflict: true,
    conflictRevision: "first",
  };
  await mountActiveSheet(sheet);
  vi.mocked(issueSheetsApi.openConflict).mockResolvedValue({
    revision: "first",
    document: { status: "POSTED" },
    blockers: [],
    changes: [
      {
        before: {
          name: "Кольцо",
          article: "762925132N",
          quantity: "8",
          unit: "шт",
          orderId: null,
          orderNumber: null,
          kit: null,
        },
        after: {
          name: "Кольцо",
          article: "762925132N",
          quantity: "6",
          unit: "шт",
          orderId: null,
          orderNumber: null,
          kit: null,
        },
      },
    ],
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Разобрать конфликт" }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  expect(
    screen.getByRole("dialog", { name: "Решить конфликт" }),
  ).toBeInTheDocument();
  expect(screen.getByText("8 шт")).toBeInTheDocument();
  expect(screen.getByText("6 шт")).toBeInTheDocument();
  vi.mocked(issueSheetsApi.get).mockResolvedValue({
    ...sheet,
    conflictRevision: "second",
  });
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  expect(screen.queryByRole("dialog", { name: "Решить конфликт" })).toBeNull();
  expect(screen.getByText(/Пришла новая редакция/)).toBeInTheDocument();
});
