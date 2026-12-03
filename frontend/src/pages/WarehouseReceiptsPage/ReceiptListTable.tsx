import { ChevronRight, TriangleAlert } from "lucide-react";
import type { ReceiptSummary } from "../../shared/api/warehouse-receipts-api";
import { WarehouseDocumentCards } from "../../shared/warehouse/WarehouseDocumentCards";
import {
  WarehouseDocumentLayout,
  WarehouseReceivedTime,
} from "../../shared/warehouse/WarehouseDocumentLayout";
import { DataTable, type DataTableColumn } from "../../shared/ui/DataTable";
import { getBusinessTodayDateString } from "../../shared/lib/business-date";
import { WarehouseDocumentProgress } from "../../shared/warehouse/WarehouseDocumentProgress";

export type ReceiptListSort = {
  key:
    | "createdAt"
    | "receivedAt"
    | "documentNumber"
    | "warehouseNameSnapshot"
    | "status";
  direction: "asc" | "desc";
};

export function ReceiptListTable({
  items,
  onOpen,
  sort = { key: "receivedAt", direction: "desc" },
  onSortChange,
}: {
  items: ReceiptSummary[];
  sort?: ReceiptListSort;
  onSortChange?: (sort: ReceiptListSort) => void;
  onOpen: (id: string) => void;
}) {
  const today = getBusinessTodayDateString();
  const rowClassName = (row: ReceiptSummary) =>
    row.conflict
      ? "receipt-conflict-row"
      : row.warehouseId === null || row.unmappedLineCount
        ? "receipt-warning-row"
        : row.hasReconciliationCandidates
          ? "receipt-info-row"
          : undefined;
  const columns: DataTableColumn<ReceiptSummary, string>[] = [
    {
      key: "documentNumber",
      label: "Документ",
      className: "receipt-document-cell",
      sortValue: (row) => row.documentNumber ?? "",
      render: (row) => (
        <div
          className={`receipt-document-label${row.conflict || row.warehouseId === null || row.unmappedLineCount || row.hasReconciliationCandidates ? " receipt-document-conflict" : ""}`}
          title={row.documentNumber ?? `Приход №${row.id}`}
        >
          {(row.conflict ||
            row.warehouseId === null ||
            !!row.unmappedLineCount ||
            row.hasReconciliationCandidates) && (
            <TriangleAlert
              className="receipt-conflict-icon"
              size={18}
              aria-hidden="true"
            />
          )}
          <span className="receipt-document-number">
            {row.documentNumber ?? `Приход №${row.id}`}
          </span>
          <div className="receipt-document-meta">
            <small className="receipt-hint">
              {row.source === "ONE_C" ? "1С" : "Ручной"}
            </small>
            {row.conflict && (
              <span className="receipt-conflict-badge">Конфликт 1С</span>
            )}
            {row.warehouseId === null && (
              <span className="receipt-warning-badge">
                Склад не сопоставлен
              </span>
            )}
            {!!row.unmappedLineCount && (
              <span className="receipt-warning-badge">
                Сопоставьте товары: {row.unmappedLineCount}
              </span>
            )}
            {row.hasReconciliationCandidates && (
              <span className="receipt-info-badge">
                Возможно, уже принято вручную
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: "warehouseNameSnapshot",
      label: "Склад",
      className: "receipt-warehouse-cell",
      sortValue: (row) => row.warehouseNameSnapshot ?? "",
      render: (row) => row.warehouseNameSnapshot ?? "Не сопоставлен",
    },
    {
      key: "progress",
      label: "Размещено",
      className: "receipt-progress-cell",
      isSortable: false,
      render: (row) => (
        <WarehouseDocumentProgress
          quantity={row.placedQuantity}
          total={row.totalQuantity}
          completed={row.status === "PLACED"}
          label="Прогресс размещения по количеству"
        />
      ),
    },
    {
      key: "receivedAt",
      label: "Получен",
      className: "receipt-created-cell",
      sortValue: (row) => row.receivedAt,
      render: (row) => (
        <WarehouseReceivedTime value={row.receivedAt} today={today} />
      ),
    },
    {
      key: "open",
      label: "",
      className: "receipt-open-cell",
      isSortable: false,
      render: () => (
        <ChevronRight size={20} strokeWidth={1.5} aria-hidden="true" />
      ),
    },
  ];
  return (
    <WarehouseDocumentLayout
      cards={
        <WarehouseDocumentCards
          label="Приходы"
          metricLabel="Размещено"
          warehouse={(row) =>
            row.warehouseNameSnapshot ?? "Склад не сопоставлен"
          }
          items={items}
          onOpen={onOpen}
          getClassName={rowClassName}
          document={columns[0].render}
          metric={columns[2].render}
          received={columns[3].render}
        />
      }
      table={
        <DataTable
          rows={items}
          getRowKey={(row) => row.id}
          getRowClassName={rowClassName}
          defaultSort={{ key: "receivedAt", direction: "desc" }}
          sort={sort}
          onSortChange={(next) => {
            if (
              [
                "createdAt",
                "receivedAt",
                "documentNumber",
                "warehouseNameSnapshot",
                "status",
              ].includes(next.key)
            )
              onSortChange?.(next as ReceiptListSort);
          }}
          serverSorted
          windowed
          onRowClick={(row) => onOpen(row.id)}
          columns={columns}
        />
      }
    />
  );
}
