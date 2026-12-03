import { useState } from "react";
import { getApiErrorMessage } from "../../shared/api/api-error";
import type { WarehouseItem } from "../../shared/api/warehouse-catalog-api";
import {
  issueSheetsApi,
  type IssueSheetLine,
} from "../../shared/api/warehouse-issue-sheets-api";
import { AdminFormActions } from "../../shared/ui/AdminFormControls";
import { AdminModal } from "../../shared/ui/AdminModal";
import { Notice } from "../../shared/ui/Notice";
import { ReceiptItemPicker } from "../../shared/warehouse/ReceiptItemPicker";

export function IssueSheetMatchDialog({
  sheetId,
  line,
  onClose,
  onSaved,
}: {
  sheetId: string;
  line: IssueSheetLine;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [item, setItem] = useState<WarehouseItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const unitMismatch =
    !!item && !!line.unitSnapshot && item.unit !== line.unitSnapshot;

  return (
    <AdminModal
      title="Сопоставить номенклатуру"
      onClose={onClose}
      isCloseDisabled={saving}
    >
      <form
        className="admin-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!item || unitMismatch || saving) return;
          setSaving(true);
          setError(undefined);
          try {
            await issueSheetsApi.matchLine(sheetId, line, item.id);
            onSaved();
          } catch (cause) {
            setError(getApiErrorMessage(cause));
            setSaving(false);
          }
        }}
      >
        <fieldset className="receipt-fields" disabled={saving}>
          {line.unitSnapshot && (
            <Notice>Единица в листе сборки: {line.unitSnapshot}</Notice>
          )}
          <ReceiptItemPicker value={item} onChange={setItem} />
        </fieldset>
        {unitMismatch && (
          <Notice tone="error">
            Единица измерения выбранного товара отличается.
          </Notice>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        <AdminFormActions
          isSaving={saving}
          onClose={onClose}
          submitDisabled={!item || unitMismatch}
        />
      </form>
    </AdminModal>
  );
}
