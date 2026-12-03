import { useState } from "react";
import { getApiErrorMessage } from "../../shared/api/api-error";
import {
  issueSheetsApi,
  type IssueSheet,
  type IssueSheetLine,
} from "../../shared/api/warehouse-issue-sheets-api";
import {
  formatStockQuantity,
  quantityMillis,
} from "../../shared/lib/warehouse-quantity";
import { AdminModal } from "../../shared/ui/AdminModal";
import { Notice } from "../../shared/ui/Notice";
import {
  collectedMillis,
  decimalQuantity,
  kitProgress,
} from "./issue-sheet-kits";

export function IssueSheetTotals({
  sheet,
  lines,
  pending,
  onClose,
  onDone,
}: {
  sheet: IssueSheet;
  lines: IssueSheetLine[];
  pending: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const kits = lines.filter((line) => line.sourceAssembly !== null);
  const workable = lines.filter((line) => line.sourceAssembly === null);
  const name = (line: IssueSheetLine) =>
    line.sourceName ?? line.sourceArticle ?? "Номенклатура";
  const canFinalize =
    !pending &&
    !sheet.hasSourceConflict &&
    ["READY", "IN_PROGRESS"].includes(sheet.status);
  return (
    <AdminModal title="Итоги сборки" onClose={onClose} isCloseDisabled={saving}>
      <div className="admin-form">
        {kits.map((kit) => (
          <p key={kit.id}>
            <strong>{name(kit)}</strong> Полных комплектов{" "}
            {kitProgress(
              kit,
              workable.filter((line) => line.kitLineId === kit.id),
            ).toString()}{" "}
            из {formatStockQuantity(kit.requiredQuantity)}
          </p>
        ))}
        <ul className="receipt-placement-locations">
          {workable.map((line) => {
            const collected = collectedMillis(line);
            const required = quantityMillis(line.requiredQuantity) ?? 0n;
            const kit = kits.find(({ id }) => id === line.kitLineId);
            return (
              <li className="receipt-placement-location" key={line.id}>
                <span>
                  {name(line)}{" "}
                  {kit && (
                    <small className="warehouse-item-identity-article">
                      ({name(kit)})
                    </small>
                  )}
                </span>
                <span>
                  Собрано {formatStockQuantity(decimalQuantity(collected))}{" "}
                  {line.unitSnapshot}
                  {required > collected && (
                    <>
                      <br />
                      Недобор{" "}
                      {formatStockQuantity(
                        decimalQuantity(required - collected),
                      )}{" "}
                      {line.unitSnapshot}
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="admin-form-actions">
          <button
            type="button"
            className="admin-secondary-button"
            disabled={saving}
            onClick={onClose}
          >
            Назад
          </button>
          {canFinalize && (
            <button
              type="button"
              className="admin-primary-button"
              disabled={saving}
              onClick={async () => {
                if (saving) return;
                setSaving(true);
                setError(undefined);
                try {
                  await issueSheetsApi.finalize(sheet.id);
                  onDone();
                } catch (cause) {
                  setError(getApiErrorMessage(cause));
                } finally {
                  setSaving(false);
                }
              }}
            >
              Завершить и выдать
            </button>
          )}
        </div>
      </div>
    </AdminModal>
  );
}
