import { useState } from "react";
import type { RunIssueSheetOperation } from "./useIssueSheetOperation";
import type {
  IssueSheet,
  IssueSheetLine,
} from "../../shared/api/warehouse-issue-sheets-api";
import { useIssueSheetPicking } from "./useIssueSheetPicking";
import { useIssueSheetReturn } from "./useIssueSheetReturn";
import { IssueSheetPickForm } from "./IssueSheetPickForm";
import { IssueSheetAllocations } from "./IssueSheetAllocations";
import { IssueSheetReturnDialog } from "./IssueSheetReturnDialog";
import "./IssueSheetPicking.css";
export function IssueSheetPicking({
  sheet,
  runOperation,
  line,
  onSaved,
  onOperationError,
  conflictRevision,
  refreshing = false,
}: {
  sheet: IssueSheet;
  runOperation: RunIssueSheetOperation;
  line: IssueSheetLine;
  onSaved: () => void;
  onOperationError?: (cause: unknown) => boolean;
  conflictRevision?: string;
  refreshing?: boolean;
}) {
  const [previousAllocations, setPreviousAllocations] = useState<Set<string>>();
  const picking = useIssueSheetPicking({
    sheet,
    runOperation,
    line,
    refreshing,
    onOperationError,
    onSaved: () => {
      setPreviousAllocations(new Set(line.allocations?.map(({ id }) => id)));
      onSaved();
    },
  });
  const returning = useIssueSheetReturn(sheet, line, conflictRevision, picking);
  const unit = line.unitSnapshot ?? "";
  return (
    <>
      {picking.canPick && picking.remaining > 0n && (
        <IssueSheetPickForm
          picking={picking}
          unit={unit}
          returning={!!returning.returning}
        />
      )}
      {!!line.allocations?.length && (
        <IssueSheetAllocations
          allocations={line.allocations}
          previousAllocations={previousAllocations}
          unit={unit}
          disabled={picking.saving || sheet.status !== "IN_PROGRESS"}
          onReturn={returning.open}
        />
      )}
      <IssueSheetReturnDialog
        form={returning}
        unit={unit}
        saving={picking.saving}
        error={picking.error}
      />
    </>
  );
}
