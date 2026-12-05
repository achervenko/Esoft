import type { RunIssueSheetOperation } from "./useIssueSheetOperation";
import { useState } from "react";
import { ApiRequestError } from "../../shared/api/api-error";
import type {
  IssueSheet,
  IssueSheetLine,
} from "../../shared/api/warehouse-issue-sheets-api";
import { Notice } from "../../shared/ui/Notice";
import { WarehouseItemIdentity } from "../../shared/warehouse/WarehouseItemIdentity";
import {
  WarehouseDocumentPosition,
  WarehouseDocumentQuantities,
} from "../../shared/warehouse/WarehouseDocumentDetails";
import { Link2 } from "lucide-react";
import { IssueSheetMatchDialog } from "./IssueSheetMatchDialog";
import { IssueSheetPicking } from "./IssueSheetPicking";
import {
  collectedMillis,
  decimalQuantity,
  kitQuantityPerComponent,
} from "./issue-sheet-kits";
export function IssueSheetPosition({
  sheet,
  runOperation,
  line,
  kit,
  index,
  total,
  canReadCatalog,
  refreshing,
  reload,
}: {
  sheet: IssueSheet;
  runOperation: RunIssueSheetOperation;
  line: IssueSheetLine;
  kit?: IssueSheetLine;
  index: number;
  total: number;
  canReadCatalog: boolean;
  refreshing: boolean;
  reload: () => void;
}) {
  const [matchingLine, setMatchingLine] = useState<IssueSheetLine>();
  const [pickNotice, setPickNotice] = useState<string>();
  const inactiveError = "Номенклатура отключена. Выберите активную карточку.";
  const unitError =
    "Единица измерения отличается. Выберите карточку с единицей из листа 1С.";
  const storedItemProblem =
    line.error === inactiveError || line.error === unitError;
  const itemProblem =
    line.itemIssue === "INACTIVE"
      ? inactiveError
      : line.itemIssue === "UNIT_MISMATCH"
        ? unitError
        : undefined;
  const canReplace =
    line.matchingStatus === "UNMATCHED" &&
    (line.itemId === null || storedItemProblem) &&
    (line.error === null ||
      storedItemProblem ||
      line.error === "Номенклатура 1С не сопоставлена.");
  const canMatch =
    canReadCatalog &&
    !refreshing &&
    !sheet.hasSourceConflict &&
    ["DRAFT", "READY", "IN_PROGRESS"].includes(sheet.status) &&
    line.sourceAssembly === null &&
    (canReplace ||
      (!!itemProblem && line.matchingStatus === "MATCHED" && !line.error)) &&
    line.pickedQuantity === "0" &&
    line.issuedQuantity === "0";
  const displayedError =
    itemProblem || ((!canMatch || storedItemProblem) && line.error);
  return (
    <WarehouseDocumentPosition index={index} total={total}>
      <WarehouseItemIdentity
        name={line.sourceName ?? line.sourceArticle ?? "Номенклатура"}
        article={line.sourceName ? line.sourceArticle : null}
      />
      {kit && (
        <>
          <small className="warehouse-item-identity-article">
            Входит в комплект «
            {kit.sourceName ?? kit.sourceArticle ?? "Комплект"}»
          </small>
          <WarehouseDocumentQuantities
            unit={line.unitSnapshot}
            values={[
              {
                label: "В одном комплекте",
                quantity: decimalQuantity(kitQuantityPerComponent(kit, line)),
              },
              { label: "Всего взять", quantity: line.requiredQuantity },
            ]}
          />
        </>
      )}
      {line.order && (
        <p>
          Заказ 1С: <strong>{line.order.number}</strong>
        </p>
      )}
      <WarehouseDocumentQuantities
        unit={line.unitSnapshot}
        values={[
          {
            label: "Собрано",
            quantity: decimalQuantity(collectedMillis(line)),
          },
          { label: "Осталось", quantity: line.remainingToPick },
        ]}
      />
      {canMatch && (
        <div className="receipt-placement-item-actions">
          <button
            type="button"
            className="admin-secondary-button"
            onClick={() => setMatchingLine(line)}
          >
            <Link2 size={16} aria-hidden="true" />
            Сопоставить
          </button>
        </div>
      )}
      {(displayedError || line.orderError) && (
        <Notice>
          {[displayedError, line.orderError].filter(Boolean).join(" ")}
        </Notice>
      )}
      {pickNotice && <Notice>{pickNotice}</Notice>}
      {!sheet.hasSourceConflict &&
        line.sourceAssembly === null &&
        line.itemId &&
        ((line.matchingStatus === "MATCHED" &&
          !line.error &&
          !line.orderError &&
          !itemProblem) ||
          !!line.allocations?.length) && (
          <IssueSheetPicking
            key={JSON.stringify([line.id, line.itemId])}
            sheet={sheet}
            runOperation={runOperation}
            line={line}
            onSaved={() => {
              setPickNotice(undefined);
              reload();
            }}
            onOperationError={(cause) => {
              if (
                !(cause instanceof ApiRequestError) ||
                cause.code !== "WAREHOUSE_ISSUE_SHEET_ITEM_CHANGED"
              )
                return false;
              setPickNotice(cause.message);
              return true;
            }}
            refreshing={refreshing}
          />
        )}
      {matchingLine && (
        <IssueSheetMatchDialog
          sheetId={sheet.id}
          line={matchingLine}
          onClose={() => setMatchingLine(undefined)}
          onSaved={() => {
            setMatchingLine(undefined);
            reload();
          }}
        />
      )}
    </WarehouseDocumentPosition>
  );
}
