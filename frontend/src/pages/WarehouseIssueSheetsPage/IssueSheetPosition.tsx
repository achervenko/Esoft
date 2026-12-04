import { useState } from "react";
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
  line,
  kit,
  index,
  total,
  canReadCatalog,
  refreshing,
  reload,
}: {
  sheet: IssueSheet;
  line: IssueSheetLine;
  kit?: IssueSheetLine;
  index: number;
  total: number;
  canReadCatalog: boolean;
  refreshing: boolean;
  reload: () => void;
}) {
  const [matchingLine, setMatchingLine] = useState<IssueSheetLine>();
  const inactiveMatch =
    line.error === "Номенклатура отключена. Выберите активную карточку.";
  const canMatch =
    canReadCatalog &&
    !refreshing &&
    !sheet.hasSourceConflict &&
    ["DRAFT", "READY", "IN_PROGRESS"].includes(sheet.status) &&
    (line.itemId === null || inactiveMatch) &&
    line.sourceAssembly === null &&
    line.matchingStatus === "UNMATCHED" &&
    (line.error === null ||
      inactiveMatch ||
      line.error === "Номенклатура 1С не сопоставлена.") &&
    line.pickedQuantity === "0" &&
    line.issuedQuantity === "0";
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
      {(((!canMatch || inactiveMatch) && line.error) || line.orderError) && (
        <Notice>
          {[(!canMatch || inactiveMatch) && line.error, line.orderError]
            .filter(Boolean)
            .join(" ")}
        </Notice>
      )}
      {!sheet.hasSourceConflict &&
        line.sourceAssembly === null &&
        line.itemId &&
        line.matchingStatus === "MATCHED" &&
        !line.error &&
        !line.orderError && (
          <IssueSheetPicking
            key={line.id}
            sheet={sheet}
            line={line}
            onSaved={reload}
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
