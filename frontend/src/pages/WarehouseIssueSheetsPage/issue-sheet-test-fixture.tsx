import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { issueSheetsApi } from "../../shared/api/warehouse-issue-sheets-api";
import { warehousesApi } from "../../shared/api/warehouses-api";
import { WarehouseIssueSheetsPage } from "./WarehouseIssueSheetsPage";

vi.mock("../../shared/api/warehouse-issue-sheets-api", () => ({
  issueSheetsApi: {
    list: vi.fn(),
    get: vi.fn(),
    lines: vi.fn(),
    totals: vi.fn(),
    matchLine: vi.fn(),
    finalize: vi.fn(),
    openConflict: vi.fn(),
  },
}));
vi.mock("../../shared/warehouse/ReceiptItemPicker", () => ({
  ReceiptItemPicker: ({
    onChange,
  }: {
    onChange: (item: { id: string; unit: string }) => void;
  }) => (
    <button type="button" onClick={() => onChange({ id: "42", unit: "шт" })}>
      Выбрать подшипник
    </button>
  ),
}));
vi.mock("../../shared/api/warehouses-api", () => ({
  warehousesApi: { list: vi.fn() },
}));

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

export const activeSheet = {
  id: "1",
  warehouseId: "2",
  externalId: "1c",
  name: "ЛС-177",
  status: "IN_PROGRESS" as const,
  createdAt: "2026-12-03T10:00:00Z",
  hasSourceConflict: false,
  conflictRevision: null,
  sourceWarning: null,
};

export async function mountActiveSheet(
  sheet: Awaited<ReturnType<typeof issueSheetsApi.get>>,
  lines: Awaited<ReturnType<typeof issueSheetsApi.lines>> = [],
) {
  vi.useFakeTimers();
  vi.mocked(issueSheetsApi.get).mockResolvedValue(sheet);
  vi.mocked(issueSheetsApi.lines).mockResolvedValue(lines);
  vi.mocked(warehousesApi.list).mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    limit: 100,
  });
  await act(async () => {
    render(
      <ChakraProvider value={defaultSystem}>
        <WarehouseIssueSheetsPage userPermissions={permissions} sheetId="1" />
      </ChakraProvider>,
    );
  });
}
export const permissions = [
  "warehouse.issue-sheets.manage",
  "warehouse.storage-locations.read",
  "warehouse.catalog.manage",
];
