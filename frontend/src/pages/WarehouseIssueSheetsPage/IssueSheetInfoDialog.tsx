import type { IssueSheet } from "../../shared/api/warehouse-issue-sheets-api";
import { AdminModal } from "../../shared/ui/AdminModal";
import { WarehouseDocumentDate } from "../../shared/warehouse/WarehouseDocumentDate";
import { Warehouse } from "lucide-react";
import { issueSheetStatus } from "./issue-sheet-list-model";
export function IssueSheetInfoDialog({
  sheet,
  warehouseName,
  onClose,
}: {
  sheet: IssueSheet;
  warehouseName?: string;
  onClose: () => void;
}) {
  return (
    <AdminModal title="Информация о листе сборки" onClose={onClose}>
      <div className="admin-form receipt-action-summary">
        <WarehouseDocumentDate
          label="Дата листа сборки"
          date={sheet.sourceDate}
        />
        <p>
          <Warehouse size={18} role="img" aria-label="Склад" />
          {warehouseName || `Склад №${sheet.warehouseId}`}
        </p>
        <p>{issueSheetStatus[sheet.status]}</p>
      </div>
    </AdminModal>
  );
}
