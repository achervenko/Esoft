import { activeSheet, permissions } from "./issue-sheet-test-fixture";
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { issueSheetsApi } from "../../shared/api/warehouse-issue-sheets-api";
import { warehousesApi } from "../../shared/api/warehouses-api";
import { WarehouseIssueSheetsPage } from "./WarehouseIssueSheetsPage";
import { ApiRequestError } from "../../shared/api/api-error";

it.each(["unmapped", "stored", "live", "unit"] as const)(
  "matches an unavailable position (%s) and returns to the list",
  async (mode) => {
    vi.mocked(issueSheetsApi.get).mockResolvedValue({
      id: "1",
      warehouseId: "2",
      externalId: "1c",
      name: "ЛС-177",
      status: "IN_PROGRESS",
      createdAt: "2026-12-03T10:00:00Z",
      sourceDate: "2026-11-25T14:21:51",
      hasSourceConflict: false,
      sourceWarning: null,
    });
    const line = {
      id: "1",
      itemId: mode === "unmapped" || mode === "unit" ? null : "inactive-card",
      matchingStatus:
        mode === "live" ? ("MATCHED" as const) : ("UNMATCHED" as const),
      itemIssue: mode === "live" ? ("INACTIVE" as const) : null,
      kitLineId: null,
      sourceAssembly: null,
      sourceName: "Подшипник",
      sourceArticle: "6204",
      unitSnapshot: "шт",
      requiredQuantity: "4",
      pickedQuantity: "0",
      issuedQuantity: "0",
      remainingToPick: "2",
      error:
        mode === "live"
          ? null
          : mode === "unit"
            ? "Единица измерения отличается. Выберите карточку с единицей из листа 1С."
            : "Номенклатура отключена. Выберите активную карточку.",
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
    expect(screen.getByText("Дата листа сборки: 25.11.2026")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    expect(
      screen.getByText(
        mode === "unit"
          ? /Единица измерения отличается/
          : /Номенклатура отключена/,
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Сопоставить" }));
    fireEvent.click(screen.getByRole("button", { name: "Выбрать подшипник" }));
    const [unmatched, kit, component] = await issueSheetsApi.lines(
      "1",
      new AbortController().signal,
    );
    vi.mocked(issueSheetsApi.lines).mockResolvedValue([
      {
        ...unmatched,
        itemId: "42",
        matchingStatus: "MATCHED",
        itemIssue: null,
        error: null,
      },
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
    const updatedLines = await issueSheetsApi.lines(
      "1",
      new AbortController().signal,
    );
    vi.mocked(issueSheetsApi.totals)
      .mockResolvedValueOnce({
        sheet: activeSheet,
        lines: updatedLines,
        version: "first",
      })
      .mockResolvedValueOnce({
        sheet: activeSheet,
        lines: updatedLines.map((row) =>
          row.id === component.id ? { ...row, pickedQuantity: "4" } : row,
        ),
        version: "second",
      });
    vi.mocked(issueSheetsApi.finalize)
      .mockRejectedValueOnce(
        new ApiRequestError(
          "Состав выдачи изменился",
          409,
          "WAREHOUSE_ISSUE_SHEET_TOTALS_CHANGED",
        ),
      )
      .mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Итоги →" }));
    expect(
      await screen.findByText(/Полных комплектов 2 из 3/),
    ).toBeInTheDocument();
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
    expect(
      await screen.findByText("Состав выдачи изменился"),
    ).toBeInTheDocument();
    expect(await screen.findByText("Недобор 2 шт")).toBeInTheDocument();
    expect(issueSheetsApi.finalize).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Завершить и выдать" }));
    await waitFor(() => {
      expect(issueSheetsApi.finalize).toHaveBeenNthCalledWith(1, "1", "first");
      expect(issueSheetsApi.finalize).toHaveBeenNthCalledWith(2, "1", "second");
      expect(screen.queryByRole("dialog", { name: "Итоги сборки" })).toBeNull();
    });
    fireEvent.click(screen.getByRole("button", { name: "← Назад" }));
    expect(window.location.hash).toBe("#/warehouse/issue-sheets");
  },
);
