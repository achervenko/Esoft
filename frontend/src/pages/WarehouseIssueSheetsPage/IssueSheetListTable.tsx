import { WarehouseDocumentProgress } from "../../shared/warehouse/WarehouseDocumentProgress";
import { WarehouseUnmappedItemsBadge } from "../../shared/warehouse/WarehouseUnmappedItemsBadge";
import { ChevronRight, TriangleAlert } from "lucide-react";
import { setHashRoute } from "../../lib/hash-router";
import type { IssueSheetSummary } from "../../shared/api/warehouse-issue-sheets-api";
import { getBusinessTodayDateString } from "../../shared/lib/business-date";
import { DataTable, type DataTableColumn } from "../../shared/ui/DataTable";
import { WarehouseDocumentCards } from "../../shared/warehouse/WarehouseDocumentCards";
import {
  WarehouseDocumentLayout,
  WarehouseReceivedTime,
} from "../../shared/warehouse/WarehouseDocumentLayout";

import {
  defaultSort,
  type IssueSheetSort,
  type SortKey,
} from "./issue-sheet-list-model";

export function IssueSheetListTable({
  items,
  warehouses,
  sort,
  onSortChange,
}: {
  items: IssueSheetSummary[];
  warehouses: ReadonlyMap<string, string>;
  sort: IssueSheetSort;
  onSortChange: (value: IssueSheetSort) => void;
}) {
  const today = getBusinessTodayDateString();
  const open = (id: string) => setHashRoute(`#/warehouse/issue-sheets/${id}`);
  const warehouse = (row: IssueSheetSummary) =>
    warehouses.get(row.warehouseId) ?? `Склад №${row.warehouseId}`;
  const progress = (row: IssueSheetSummary) => (
    <WarehouseDocumentProgress
      quantity={row.collectedQuantity}
      total={row.totalQuantity}
      completed={row.status === "PROCESSED"}
      label="Прогресс сборки по количеству"
    />
  );
  const received = (row: IssueSheetSummary) => (
    <WarehouseReceivedTime value={row.createdAt} today={today} />
  );
  const className = (row: IssueSheetSummary) =>
    row.hasSourceConflict
      ? "receipt-conflict-row"
      : row.sourceWarning || row.unmappedLineCount || row.relatedPickedSheet
        ? "receipt-warning-row"
        : undefined;
  const document = (row: IssueSheetSummary) => (
    <div
      className={`receipt-document-label${className(row) ? " receipt-document-conflict" : ""}`}
      title={row.name}
    >
      {className(row) && (
        <TriangleAlert
          className="receipt-conflict-icon"
          size={18}
          aria-hidden="true"
        />
      )}
      <span className="receipt-document-number">{row.name}</span>
      <div className="receipt-document-meta">
        <small className="receipt-hint">
          {row.externalId ? "1С" : "Ручной"}
        </small>
        {row.hasSourceConflict && (
          <span className="receipt-conflict-badge">Конфликт 1С</span>
        )}
        <WarehouseUnmappedItemsBadge count={row.unmappedLineCount ?? 0} />
        {row.relatedPickedSheet && (
          <span className="receipt-warning-badge">
            Уже отобрано в листе №{row.relatedPickedSheet.name}
          </span>
        )}
        {row.sourceWarning && (
          <span className="receipt-warning-badge" title={row.sourceWarning}>
            {row.sourceWarning}
          </span>
        )}
      </div>
    </div>
  );
  const columns: DataTableColumn<
    IssueSheetSummary,
    SortKey | "warehouse" | "progress" | "open"
  >[] = [
    {
      key: "name",
      label: "Документ",
      className: "receipt-document-cell",
      sortValue: (row) => row.name,
      render: document,
    },
    {
      key: "warehouse",
      label: "Склад",
      className: "receipt-warehouse-cell",
      isSortable: false,
      render: warehouse,
    },
    {
      key: "progress",
      label: "Собрано",
      className: "receipt-progress-cell",
      isSortable: false,
      render: progress,
    },
    {
      key: "createdAt",
      label: "Получен",
      className: "receipt-created-cell",
      sortValue: (row) => row.createdAt,
      render: received,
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
      table={
        <DataTable
          rows={items}
          columns={columns}
          getRowKey={(row) => row.id}
          getRowClassName={className}
          sort={sort}
          defaultSort={defaultSort}
          serverSorted
          windowed
          onRowClick={(row) => open(row.id)}
          onSortChange={({ key, direction }) => {
            if (key === "name" || key === "createdAt")
              onSortChange({ key, direction });
          }}
        />
      }
      cards={
        <WarehouseDocumentCards
          items={items}
          onOpen={open}
          label="Листы сборки"
          getClassName={className}
          document={document}
          warehouse={warehouse}
          metricLabel="Собрано"
          metric={progress}
          received={received}
        />
      }
    />
  );
}
