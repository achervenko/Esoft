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
import { StatusBadge } from "../../shared/ui/StatusBadge";
import {
  collectedMillis,
  decimalQuantity,
  kitProgress,
} from "./issue-sheet-kits";
import "./IssueSheetTotals.css";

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
  const kitById = new Map(kits.map((kit) => [kit.id, kit]));
  const positions = workable.map((line) => {
    const collected = collectedMillis(line);
    const required = quantityMillis(line.requiredQuantity) ?? 0n;
    return {
      line,
      collected,
      shortage: required > collected ? required - collected : 0n,
      kit: kitById.get(line.kitLineId ?? ""),
    };
  });
  const shortageCount = positions.filter(
    ({ shortage }) => shortage > 0n,
  ).length;
  const name = (line: IssueSheetLine) =>
    line.sourceName ?? line.sourceArticle ?? "Номенклатура";
  const canFinalize =
    !pending &&
    !sheet.hasSourceConflict &&
    ["READY", "IN_PROGRESS"].includes(sheet.status);
  return (
    <AdminModal title="Итоги сборки" onClose={onClose} isCloseDisabled={saving}>
      <div className="admin-form">
        {positions.length > 0 && (
          <div className="issue-sheet-totals-summary">
            {shortageCount === 0 ? (
              <StatusBadge label="Все позиции собраны" tone="good" />
            ) : (
              <>
                {shortageCount < positions.length && (
                  <span>
                    Полностью собрано{" "}
                    <strong>
                      {positions.length - shortageCount} из {positions.length}
                    </strong>
                  </span>
                )}
                <span>
                  Позиций с недобором <strong>{shortageCount}</strong>
                </span>
              </>
            )}
          </div>
        )}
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
          {positions.map(({ line, collected, shortage, kit }) => {
            const tone =
              shortage === 0n ? "good" : collected > 0n ? "warning" : "danger";
            const amount = (quantity: bigint) =>
              `${formatStockQuantity(decimalQuantity(quantity))} ${line.unitSnapshot}`;
            return (
              <li
                className="receipt-placement-location issue-sheet-total-row"
                key={line.id}
              >
                <div className="issue-sheet-total-name">
                  {name(line)}
                  {kit && (
                    <small className="warehouse-item-identity-article">
                      {name(kit)}
                    </small>
                  )}
                </div>
                <div className="issue-sheet-total-status">
                  <StatusBadge
                    tone={tone}
                    label={
                      shortage > 0n
                        ? `Недобор ${amount(shortage)}`
                        : `Собрано ${amount(collected)}`
                    }
                    info={
                      shortage > 0n
                        ? {
                            label: `Подробнее о недоборе: ${name(line)}`,
                            reasons: [
                              `Требуется ${amount(collected + shortage)}`,
                              ...(collected > 0n
                                ? [`Собрано ${amount(collected)}`]
                                : []),
                            ],
                          }
                        : undefined
                    }
                  />
                </div>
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
