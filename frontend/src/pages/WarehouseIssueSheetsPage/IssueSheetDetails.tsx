import { getApiErrorMessage } from "../../shared/api/api-error";
import { useIssueSheetOperation } from "./useIssueSheetOperation";
import { useEffect, useState } from "react";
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
  actorId,
  canReadWarehouses,
  canReadCatalog,
}: {
  id: string;
  actorId?: string | null;
  canReadWarehouses: boolean;
  canReadCatalog: boolean;
}) {
  const { data, warehouseName, error, reload, refreshing } =
    useIssueSheetDetails(id, canReadWarehouses);
  const operation = useIssueSheetOperation(id, actorId);
  const recovering = operation.recovering;
  const [retryError, setRetryError] = useState<string>();
  async function retryOperation() {
    setRetryError(undefined);
    try {
      if (await operation.run()) reload();
    } catch (cause) {
      setRetryError(getApiErrorMessage(cause));
      reload();
    }
  }
  const [infoOpen, setInfoOpen] = useState(false);
  const [selection, setSelection] = useState({ id: "", index: 0 });
  const [totalsOpen, setTotalsOpen] = useState(false);
  const allLines = data?.lines ?? [];
  const lines = issueSheetPositions(allLines);
  const selectedIndex = lines.findIndex(({ id }) => id === selection.id);
  const index =
    selectedIndex >= 0
      ? selectedIndex
      : Math.max(0, Math.min(selection.index, lines.length - 1));
  const line = lines[index];
  const selectedId = line?.id;
  useEffect(() => {
    if (selectedId)
      setSelection((previous) =>
        previous.id === selectedId && previous.index === index
          ? previous
          : { id: selectedId, index },
      );
  }, [selectedId, index]);
  const selectPosition = (position: number) => {
    if (!operation.busy && lines[position])
      setSelection({ id: lines[position].id, index: position });
  };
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
      {recovering && (
        <Notice>
          Подтвердите результат предыдущей операции.
          <button
            type="button"
            className="admin-secondary-button"
            disabled={operation.busy}
            onClick={() => void retryOperation()}
          >
            Повторить операцию
          </button>
        </Notice>
      )}
      {retryError && <Notice tone="error">{retryError}</Notice>}
      {!recovering && data?.sheet.hasSourceConflict && (
        <IssueSheetConflictDialog
          sheet={data.sheet}
          runOperation={operation.run}
          lines={allLines}
          refreshing={refreshing || operation.busy}
          reload={reload}
        />
      )}
      {data?.sheet.sourceWarning && <Notice>{data.sheet.sourceWarning}</Notice>}
      {data?.sheet.relatedPickedSheet && (
        <Notice>
          По этому заказу товар уже отобран в другом листе сборки.
          <div>
            <a
              href={`#/warehouse/issue-sheets/${data.sheet.relatedPickedSheet.id}`}
            >
              Открыть лист №{data.sheet.relatedPickedSheet.name}
            </a>
          </div>
        </Notice>
      )}
      {data && !line && <Notice>В листе сборки нет позиций.</Notice>}
      {!recovering && totalsOpen && data && (
        <IssueSheetTotals
          sheetId={data.sheet.id}
          pending={refreshing || operation.busy}
          onClose={() => setTotalsOpen(false)}
          onDone={() => {
            setTotalsOpen(false);
            reload();
          }}
        />
      )}
      {!recovering && line && data && (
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
            onSelect={(_, position) => selectPosition(position)}
          />
          <IssueSheetPosition
            key={line.id}
            runOperation={operation.run}
            sheet={data.sheet}
            line={line}
            kit={kit}
            index={index}
            total={lines.length}
            canReadCatalog={canReadCatalog}
            refreshing={refreshing || operation.busy}
            reload={reload}
          />
          <WarehouseDocumentNavigation
            back={{
              label: "Назад",
              disabled: index === 0 || operation.busy,
              onClick: () => selectPosition(index - 1),
            }}
            next={{
              label: index === lines.length - 1 ? "Итоги →" : "Далее",
              disabled: operation.busy,
              onClick: () =>
                index === lines.length - 1
                  ? setTotalsOpen(true)
                  : selectPosition(index + 1),
            }}
          />
        </section>
      )}
    </section>
  );
}
