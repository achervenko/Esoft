import type { RunIssueSheetOperation } from "./useIssueSheetOperation";
import { useEffect, useState } from "react";
import {
  ApiRequestError,
  getApiErrorMessage,
} from "../../shared/api/api-error";
import {
  issueSheetsApi,
  type IssueSheet,
  type IssueSheetLine,
} from "../../shared/api/warehouse-issue-sheets-api";
import { Notice } from "../../shared/ui/Notice";
import { WarehouseItemIdentity } from "../../shared/warehouse/WarehouseItemIdentity";
import { AdminModal } from "../../shared/ui/AdminModal";
import { IssueSheetPicking } from "./IssueSheetPicking";
import {
  AdminFormActions,
  AdminTextareaField,
} from "../../shared/ui/AdminFormControls";
import { SelectField } from "../../shared/ui/SelectField";
import { IssueSheetConflictChanges } from "./IssueSheetConflictChanges";
import {
  formatStockQuantity,
  quantityMillis,
} from "../../shared/lib/warehouse-quantity";
import { decimalQuantity } from "./issue-sheet-kits";
export function IssueSheetConflictDialog({
  sheet,
  runOperation,
  lines,
  refreshing,
  reload,
}: {
  sheet: IssueSheet;
  runOperation: RunIssueSheetOperation;
  lines: IssueSheetLine[];
  refreshing: boolean;
  reload: () => void;
}) {
  const [conflict, setConflict] =
    useState<Awaited<ReturnType<typeof issueSheetsApi.openConflict>>>();
  const [decision, setDecision] = useState("KEEP");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [openingConflict, setOpeningConflict] = useState(false);
  const [conflictError, setConflictError] = useState<string>();
  const allocated = lines.filter((entry) => entry.allocations?.length);
  const canceled = conflict?.document.status === "CANCELED";
  const revisionChanged =
    !!conflict &&
    sheet.conflictRevision != null &&
    sheet.conflictRevision !== conflict.revision &&
    !refreshing;
  useEffect(() => {
    if (!revisionChanged) return;
    setConflict(undefined);
    setConflictError(
      "Пришла новая редакция. Откройте конфликт заново, чтобы её посмотреть.",
    );
  }, [revisionChanged]);
  const disabled =
    refreshing ||
    (decision === "KEEP" && !reason.trim()) ||
    (decision === "ACCEPT_CANCEL" && (!confirmed || !!allocated.length));
  const close = () => setConflict(undefined);
  const recoverConflict = (cause: unknown) => {
    if (!(cause instanceof ApiRequestError)) return false;
    const message =
      cause.code === "WAREHOUSE_ISSUE_SHEET_REVISION_CHANGED"
        ? "Пришла новая редакция. Откройте конфликт заново, чтобы её посмотреть."
        : cause.code === "WAREHOUSE_ISSUE_SHEET_CONFLICT_LEASE_EXPIRED"
          ? "Срок разбора истёк. Откройте конфликт заново, чтобы запросить доступ."
          : null;
    if (!message) return false;
    close();
    setDecision("KEEP");
    setReason("");
    setConfirmed(false);
    setError(undefined);
    setConflictError(message);
    reload();
    return true;
  };
  return (
    <>
      <Notice tone="error" className="receipt-conflict-notice">
        <div className="receipt-conflict-message">
          <p>Лист сборки требует разбора конфликта с 1С.</p>
          {conflictError && <p>{conflictError}</p>}
        </div>
        <button
          type="button"
          className="admin-secondary-button"
          disabled={openingConflict || refreshing}
          onClick={async () => {
            setOpeningConflict(true);
            setConflictError(undefined);
            try {
              setConflict(await issueSheetsApi.openConflict(sheet.id));
              setDecision("KEEP");
              setReason("");
              setConfirmed(false);
              setError(undefined);
              reload();
            } catch (cause) {
              setConflictError(getApiErrorMessage(cause));
            } finally {
              setOpeningConflict(false);
            }
          }}
        >
          Разобрать конфликт
        </button>
      </Notice>

      {conflict && !revisionChanged && (
        <AdminModal
          title="Решить конфликт"
          className="issue-sheet-conflict-dialog"
          onClose={close}
          isCloseDisabled={saving}
        >
          <div className="admin-form issue-sheet-conflict-body">
            <IssueSheetConflictChanges
              currentNumber={sheet.name}
              conflict={conflict}
            />
            {conflict.blockers.map((blocker) => {
              const line = lines.find((entry) => entry.id === blocker.lineId);
              const picked = quantityMillis(blocker.picked) ?? 0n;
              const requiredReturn =
                quantityMillis(blocker.returnQuantity) ?? 0n;
              const currentPicked =
                quantityMillis(line?.pickedQuantity ?? "0") ?? 0n;
              const remaining = currentPicked - (picked - requiredReturn);
              if (remaining <= 0n) return null;
              return (
                <p key={blocker.lineId}>
                  {line?.sourceName ?? `Позиция №${blocker.lineId}`}. К возврату{" "}
                  {formatStockQuantity(decimalQuantity(remaining))}{" "}
                  {line?.unitSnapshot}
                </p>
              );
            })}
            {allocated.map((entry) => (
              <section
                className="issue-sheet-conflict-allocation"
                key={entry.id}
              >
                <WarehouseItemIdentity
                  name={
                    entry.sourceName ?? entry.sourceArticle ?? "Номенклатура"
                  }
                />
                <IssueSheetPicking
                  sheet={sheet}
                  runOperation={runOperation}
                  line={entry}
                  conflictRevision={conflict.revision}
                  refreshing={refreshing || saving}
                  onOperationError={recoverConflict}
                  onSaved={reload}
                />
              </section>
            ))}
            <form
              className="issue-sheet-conflict-form"
              onSubmit={async (event) => {
                event.preventDefault();
                if (disabled || saving) return;
                setSaving(true);
                setError(undefined);
                try {
                  await issueSheetsApi.resolveConflict(sheet.id, {
                    revision: conflict.revision,
                    decision,
                    reason: reason.trim() || undefined,
                  });
                  close();
                  reload();
                } catch (cause) {
                  if (!recoverConflict(cause))
                    setError(getApiErrorMessage(cause));
                } finally {
                  setSaving(false);
                }
              }}
            >
              <fieldset
                className="receipt-fields"
                disabled={saving || refreshing}
              >
                <SelectField
                  label="Решение"
                  value={decision}
                  onChange={(value) => {
                    setDecision(value);
                    setConfirmed(false);
                    setError(undefined);
                  }}
                  options={[
                    { value: "KEEP", label: "Сохранить текущий документ" },
                    canceled
                      ? { value: "ACCEPT_CANCEL", label: "Принять отмену 1С" }
                      : { value: "ACCEPT", label: "Принять редакцию 1С" },
                  ]}
                />
                {decision === "KEEP" && (
                  <AdminTextareaField
                    label="Обоснование"
                    required
                    value={reason}
                    onChange={setReason}
                    maxLength={4000}
                  />
                )}
                {decision === "ACCEPT_CANCEL" && (
                  <label className="receipt-cancellation-confirmation">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(event) => setConfirmed(event.target.checked)}
                      required
                    />
                    <span>
                      Подтверждаю отмену листа 1С. Сначала верните собранный
                      товар на полки.
                    </span>
                  </label>
                )}
              </fieldset>
              {error && <Notice tone="error">{error}</Notice>}
              <AdminFormActions
                isSaving={saving}
                onClose={close}
                submitDisabled={disabled}
              />
            </form>
          </div>
        </AdminModal>
      )}
    </>
  );
}
