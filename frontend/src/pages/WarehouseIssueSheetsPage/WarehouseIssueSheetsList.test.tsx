import { activeSheet, permissions } from "./issue-sheet-test-fixture";
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { issueSheetsApi } from "../../shared/api/warehouse-issue-sheets-api";
import { warehousesApi } from "../../shared/api/warehouses-api";
import { WarehouseIssueSheetsPage } from "./WarehouseIssueSheetsPage";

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
        {
          ...activeSheet,
          id: "2",
          name: "ЛС-178",
          collectedQuantity: "0",
          totalQuantity: "4",
          unmappedLineCount: 2,
        },
      ],
      total: 2,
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
    expect(await screen.findAllByText("Склад запчастей")).toHaveLength(2);
    expect(screen.getByText("Конфликт 1С")).toBeInTheDocument();
    const badge = screen.getByText("Сопоставьте товары: 2");
    expect(badge).toHaveClass("receipt-warning-badge");
    expect(badge.closest(".receipt-warning-row")).toBeInTheDocument();
    expect(
      badge
        .closest(".receipt-document-label")
        ?.querySelector(".receipt-conflict-icon"),
    ).toBeInTheDocument();
    expect(screen.getByText("2 из 8")).toBeInTheDocument();
    expect(screen.getAllByRole("progressbar")[0]).toHaveAttribute(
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
