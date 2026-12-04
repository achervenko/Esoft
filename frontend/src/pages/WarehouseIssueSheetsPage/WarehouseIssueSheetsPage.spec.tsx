import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { issueSheetsApi } from "../../shared/api/warehouse-issue-sheets-api";
import { warehousesApi } from "../../shared/api/warehouses-api";
import { WarehouseIssueSheetsPage } from "./WarehouseIssueSheetsPage";
import { ApiRequestError } from "../../shared/api/api-error";

vi.mock("../../shared/api/warehouse-issue-sheets-api", () => ({
  issueSheetsApi: {
    list: vi.fn(),
    get: vi.fn(),
    lines: vi.fn(),
    matchLine: vi.fn(),
    finalize: vi.fn(),
    openConflict: vi.fn(),
  },
}));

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

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const activeSheet = {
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

async function mountActiveSheet(
  sheet: Awaited<ReturnType<typeof issueSheetsApi.get>>,
) {
  vi.useFakeTimers();
  vi.mocked(issueSheetsApi.get).mockResolvedValue(sheet);
  vi.mocked(issueSheetsApi.lines).mockResolvedValue([]);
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

const permissions = [
  "warehouse.issue-sheets.manage",
  "warehouse.storage-locations.read",
  "warehouse.catalog.manage",
];

it.each([false, true])(
  "opens a sheet from the receipt-style list (mobile: %s)",
  async (mobile) => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation(() => ({
        matches: mobile,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    vi.mocked(issueSheetsApi.list).mockResolvedValue({
      items: [
        {
          id: "1",
          warehouseId: "2",
          externalId: "1c",
          name: "ЛС-177",
          status: "IN_PROGRESS",
          createdAt: "2026-12-03T10:00:00Z",
          hasSourceConflict: true,
          sourceWarning: null,
          collectedQuantity: "2",
          totalQuantity: "8",
        },
      ],
      total: 1,
      page: 1,
      limit: 50,
    });
    vi.mocked(warehousesApi.list).mockResolvedValue({
      items: [{ id: "2", name: "Склад запчастей", isActive: true }],
      total: 1,
      page: 1,
      limit: 100,
    });
    render(
      <ChakraProvider value={defaultSystem}>
        <WarehouseIssueSheetsPage userPermissions={permissions} />
      </ChakraProvider>,
    );
    const document = await screen.findByText("ЛС-177");
    expect(await screen.findByText("Склад запчастей")).toBeInTheDocument();
    expect(screen.getByText("Конфликт 1С")).toBeInTheDocument();
    expect(screen.getByText("2 из 8")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "25",
    );
    fireEvent.click(document);
    expect(window.location.hash).toBe("#/warehouse/issue-sheets/1");
    expect(
      vi.mocked(issueSheetsApi.list).mock.calls[0][0].get("statuses"),
    ).toBe("DRAFT,READY,IN_PROGRESS");
    if (!mobile) {
      fireEvent.click(
        screen.getByRole("button", { name: "Сортировать: Получен" }),
      );
      await waitFor(() =>
        expect(
          vi.mocked(issueSheetsApi.list).mock.lastCall?.[0].get("sortOrder"),
        ).toBe("asc"),
      );
    }
  },
);

it("does not fetch sheets without permission", () => {
  render(<WarehouseIssueSheetsPage userPermissions={[]} />);
  expect(screen.getByText(/Недостаточно прав/)).toBeInTheDocument();
  expect(issueSheetsApi.list).not.toHaveBeenCalled();
});

it.each([null, "inactive-card"])(
  "matches an unavailable position (%s) and returns to the list",
  async (itemId) => {
    vi.mocked(issueSheetsApi.get).mockResolvedValue({
      id: "1",
      warehouseId: "2",
      externalId: "1c",
      name: "ЛС-177",
      status: "IN_PROGRESS",
      createdAt: "2026-12-03T10:00:00Z",
      hasSourceConflict: false,
      sourceWarning: null,
    });
    const line = {
      id: "1",
      itemId,
      matchingStatus: "UNMATCHED" as const,
      kitLineId: null,
      sourceAssembly: null,
      sourceName: "Подшипник",
      sourceArticle: "6204",
      unitSnapshot: "шт",
      requiredQuantity: "4",
      pickedQuantity: "0",
      issuedQuantity: "0",
      remainingToPick: "2",
      error: "Номенклатура отключена. Выберите активную карточку.",
      orderError: null,
    };
    vi.mocked(issueSheetsApi.lines).mockResolvedValue([
      line,
      {
        ...line,
        id: "2",
        sourceName: "Комплект",
        sourceAssembly: {},
        requiredQuantity: "3",
      },
      {
        ...line,
        id: "3",
        sourceName: "Компонент",
        kitLineId: "2",
        requiredQuantity: "6",
        pickedQuantity: "5",
        remainingToPick: "1",
      },
    ]);
    vi.mocked(warehousesApi.list).mockResolvedValue({
      items: [{ id: "2", name: "Склад запчастей", isActive: true }],
      total: 1,
      page: 1,
      limit: 100,
    });
    render(
      <ChakraProvider value={defaultSystem}>
        <WarehouseIssueSheetsPage userPermissions={permissions} sheetId="1" />
      </ChakraProvider>,
    );
    expect(await screen.findByText("Подшипник")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Информация о листе сборки" }),
    );
    expect(await screen.findByText(/Склад запчастей/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    expect(screen.getByText(/Номенклатура отключена/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Сопоставить" }));
    fireEvent.click(screen.getByRole("button", { name: "Выбрать подшипник" }));
    const [unmatched, kit, component] = await issueSheetsApi.lines(
      "1",
      new AbortController().signal,
    );
    vi.mocked(issueSheetsApi.lines).mockResolvedValue([
      { ...unmatched, itemId: "42", matchingStatus: "MATCHED", error: null },
      kit,
      component,
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() =>
      expect(issueSheetsApi.matchLine).toHaveBeenCalledWith("1", line, "42"),
    );
    expect(await screen.findByText("Подшипник")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Сопоставить" })).toBeNull(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Далее" }));
    expect(screen.getByText("Компонент")).toBeInTheDocument();
    expect(
      screen.getByText("Входит в комплект «Комплект»"),
    ).toBeInTheDocument();
    expect(screen.getByText("В одном комплекте")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Итоги →" }));
    expect(screen.getByText(/Полных комплектов 2 из 3/)).toBeInTheDocument();
    const totals = within(screen.getByRole("dialog", { name: "Итоги сборки" }));
    const missing = within(totals.getByText("Подшипник").closest("li")!);
    expect(missing.queryByText("Собрано", { exact: true })).toBeNull();
    expect(missing.getByText("Недобор 4 шт")).toHaveClass(
      "status-badge--danger",
    );
    const partial = within(totals.getByText("Компонент").closest("li")!);
    expect(partial.getByText("Недобор 1 шт")).toHaveClass(
      "status-badge--warning",
    );
    fireEvent.click(
      partial.getByRole("button", { name: "Подробнее о недоборе: Компонент" }),
    );
    expect(await screen.findByText("Собрано 5 шт")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Завершить и выдать" }));
    await waitFor(() => {
      expect(issueSheetsApi.finalize).toHaveBeenCalledWith("1");
      expect(screen.queryByRole("dialog", { name: "Итоги сборки" })).toBeNull();
    });
    fireEvent.click(screen.getByRole("button", { name: "← Назад" }));
    expect(window.location.hash).toBe("#/warehouse/issue-sheets");
  },
);
