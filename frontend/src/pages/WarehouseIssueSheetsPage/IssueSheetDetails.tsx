import { useState } from "react";
import { setHashRoute } from "../../lib/hash-router";
import { LoadingIndicator } from "../../shared/ui/LoadingIndicator";
import { Notice } from "../../shared/ui/Notice";
import {
  WarehouseDocumentActions,
  WarehouseDocumentHeading,
  WarehouseDocumentSteps,
  WarehouseDocumentNavigation,
} from "../../shared/warehouse/WarehouseDocumentDetails";
import { IssueSheetTotals } from "./IssueSheetTotals";
import { IssueSheetPosition } from "./IssueSheetPosition";
import { IssueSheetConflictDialog } from "./IssueSheetConflictDialog";
import { IssueSheetInfoDialog } from "./IssueSheetInfoDialog";
import { useIssueSheetDetails } from "./useIssueSheetDetails";
import { issueSheetPositions } from "./issue-sheet-kits";
export function IssueSheetDetails({
  id,
  canReadWarehouses,
  canReadCatalog,
}: {
  id: string;
  canReadWarehouses: boolean;
  canReadCatalog: boolean;
}) {
  const { data, warehouseName, error, reload, refreshing } =
    useIssueSheetDetails(id, canReadWarehouses);
  const [infoOpen, setInfoOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [totalsOpen, setTotalsOpen] = useState(false);
  const allLines = data?.lines ?? [];
  const lines = issueSheetPositions(allLines);
  const line = lines[index];
  const kit = line?.kitLineId
    ? allLines.find(({ id }) => id === line.kitLineId)
    : undefined;
  return (
    <section className="admin-page warehouse-receipts-page warehouse-document-details">
      <WarehouseDocumentActions
        onBack={() => setHashRoute("#/warehouse/issue-sheets")}
        info={{
          label: "Информация о листе сборки",
          disabled: !data,
          onClick: () => setInfoOpen(true),
        }}
      />
      <WarehouseDocumentHeading title={data?.sheet.name ?? "Лист сборки"} />
      {infoOpen && data && (
        <IssueSheetInfoDialog
          sheet={data.sheet}
          warehouseName={canReadWarehouses ? warehouseName : undefined}
          onClose={() => setInfoOpen(false)}
        />
      )}
      <LoadingIndicator loading={!data && !error} />
      {error && (
        <Notice tone="error">
          {error}
          <button
            type="button"
            className="admin-secondary-button"
            onClick={reload}
          >
            Повторить
          </button>
        </Notice>
      )}
      {data?.sheet.hasSourceConflict && (
        <IssueSheetConflictDialog
          sheet={data.sheet}
          lines={allLines}
          refreshing={refreshing}
          reload={reload}
        />
      )}
      {data?.sheet.sourceWarning && <Notice>{data.sheet.sourceWarning}</Notice>}
      {data && !line && <Notice>В листе сборки нет позиций.</Notice>}
      {totalsOpen && data && (
        <IssueSheetTotals
          sheet={data.sheet}
          lines={allLines}
          pending={refreshing}
          onClose={() => setTotalsOpen(false)}
          onDone={() => {
            setTotalsOpen(false);
            reload();
          }}
        />
      )}
      {line && data && (
        <section
          className="receipt-placement"
          aria-label="Позиции листа сборки"
        >
          <WarehouseDocumentSteps
            label="Выбор позиции"
            steps={lines.map((entry) => ({
              id: entry.id,
              name: entry.sourceName ?? entry.sourceArticle ?? "Номенклатура",
              complete:
                entry.sourceAssembly === null && entry.remainingToPick === "0",
            }))}
            index={index}
            onSelect={(_, position) => setIndex(position)}
          />
          <IssueSheetPosition
            key={line.id}
            sheet={data.sheet}
            line={line}
            kit={kit}
            index={index}
            total={lines.length}
            canReadCatalog={canReadCatalog}
            refreshing={refreshing}
            reload={reload}
          />
          <WarehouseDocumentNavigation
            back={{
              label: "Назад",
              disabled: index === 0,
              onClick: () => setIndex(index - 1),
            }}
            next={{
              label: index === lines.length - 1 ? "Итоги →" : "Далее",
              onClick: () =>
                index === lines.length - 1
                  ? setTotalsOpen(true)
                  : setIndex(index + 1),
            }}
          />
        </section>
      )}
    </section>
  );
}
